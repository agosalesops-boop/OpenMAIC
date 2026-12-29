import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAccount, ensureAccountsSchema } from '@/lib/persistence/accounts';
import {
  ensureCompletionsSchema,
  getCompletion,
  recordCompletion,
} from '@/lib/persistence/completions';
import {
  ensureCourseProgressSchema,
  getCourseProgress,
  listAllPastAttempts,
  recordActivity,
  recordQuizScore,
  restartCourse,
  syncProgressWithScenes,
} from '@/lib/persistence/course-progress';
import { listAllProgress, listManualCompletions } from '@/lib/persistence/reporting';
import type { ProgressScene } from '@/lib/progress/course-progress-rules';

class PGlitePool {
  constructor(readonly db: PGlite) {}

  query(text: string, params?: unknown[]) {
    return this.db.query(text, params);
  }

  async end() {
    await this.db.close();
  }
}

const scenes: ProgressScene[] = [
  { id: 's1', type: 'slide' },
  { id: 'q1', type: 'quiz' },
  { id: 's2', type: 'slide' },
];

describe('course progress persistence', () => {
  let pool: PGlitePool;
  let accountId: string;

  beforeEach(async () => {
    const db = new PGlite();
    await db.waitReady;
    pool = new PGlitePool(db);
    await ensureAccountsSchema(pool as never);
    await ensureCompletionsSchema(pool as never);
    await ensureCourseProgressSchema(pool as never);
    accountId = (await createAccount(pool as never, 'Trainee', 'learner')).account.id;
  });

  afterEach(async () => {
    await pool.end();
  });

  it('accumulates active time and viewed scenes without duplicates', async () => {
    await recordActivity(pool as never, accountId, 'c1', { sceneId: 's1', activeSeconds: 30 });
    await recordActivity(pool as never, accountId, 'c1', { sceneId: 's1', activeSeconds: 30 });
    const progress = await recordActivity(pool as never, accountId, 'c1', {
      sceneId: null,
      activeSeconds: 15,
    });
    expect(progress.activeSeconds).toBe(75);
    expect(progress.viewedSceneIds).toEqual(['s1']);
    expect(progress.completedAt).toBeNull();
  });

  it('keeps only the first quiz attempt', async () => {
    await recordQuizScore(pool as never, accountId, 'c1', { sceneId: 'q1', earned: 1, total: 4 });
    const progress = await recordQuizScore(pool as never, accountId, 'c1', {
      sceneId: 'q1',
      earned: 4,
      total: 4,
    });
    expect(progress.quizScores.q1).toMatchObject({ earned: 1, total: 4 });
    expect(progress.viewedSceneIds).toContain('q1');
  });

  it('auto-completes once every scene is viewed and every quiz submitted', async () => {
    let progress = await recordActivity(pool as never, accountId, 'c1', {
      sceneId: 's1',
      activeSeconds: 60,
    });
    progress = await syncProgressWithScenes(pool as never, progress, scenes);
    expect(progress.maxSlide).toBe(1);
    expect(progress.totalSlides).toBe(3);
    expect(progress.completedAt).toBeNull();

    await recordQuizScore(pool as never, accountId, 'c1', { sceneId: 'q1', earned: 3, total: 4 });
    progress = await recordActivity(pool as never, accountId, 'c1', {
      sceneId: 's2',
      activeSeconds: 60,
    });
    progress = await syncProgressWithScenes(pool as never, progress, scenes);
    expect(progress.completedAt).toBeInstanceOf(Date);
    expect(await getCompletion(pool as never, accountId, 'c1')).toBeInstanceOf(Date);
    expect((await listManualCompletions(pool as never)).get(accountId)).toBeUndefined();

    // Time stops counting after completion.
    await recordActivity(pool as never, accountId, 'c1', { sceneId: null, activeSeconds: 60 });
    expect((await getCourseProgress(pool as never, accountId, 'c1'))?.activeSeconds).toBe(120);

    const summary = (await listAllProgress(pool as never)).get(accountId)?.get('c1');
    expect(summary).toMatchObject({
      activeSeconds: 120,
      slideReached: 3,
      totalSlides: 3,
      scorePercent: 75,
    });
  });

  it('marks pre-existing and admin completions as manual', async () => {
    await recordCompletion(pool as never, accountId, 'old');
    expect([...((await listManualCompletions(pool as never)).get(accountId) ?? [])]).toEqual([
      'old',
    ]);
  });

  it('restarts a completed course as the next attempt and keeps the first one', async () => {
    await recordActivity(pool as never, accountId, 'c1', { sceneId: 's1', activeSeconds: 60 });
    await recordQuizScore(pool as never, accountId, 'c1', { sceneId: 'q1', earned: 3, total: 4 });
    let progress = await recordActivity(pool as never, accountId, 'c1', {
      sceneId: 's2',
      activeSeconds: 30,
    });
    progress = await syncProgressWithScenes(pool as never, progress, scenes);
    expect(progress.completedAt).not.toBeNull();

    // Not completed yet -> nothing to restart.
    expect(await restartCourse(pool as never, accountId, 'other', 'admin')).toBeNull();

    const restarted = await restartCourse(pool as never, accountId, 'c1', 'admin');
    expect(restarted).toMatchObject({
      attempt: 2,
      activeSeconds: 0,
      viewedSceneIds: [],
      quizScores: {},
      completedAt: null,
      maxSlide: 0,
    });
    // In progress again -> a second restart is refused until it is finished.
    expect(await restartCourse(pool as never, accountId, 'c1', 'admin')).toBeNull();

    const past = (await listAllPastAttempts(pool as never)).get(accountId)?.get('c1') ?? [];
    expect(past.map((a) => [a.attempt, a.activeSeconds, a.quizScores.q1?.earned])).toEqual([
      [1, 90, 3],
    ]);
    // The course still counts as completed.
    expect(await getCompletion(pool as never, accountId, 'c1')).not.toBeNull();
    // Reports read the attempt number too.
    expect((await listAllProgress(pool as never)).get(accountId)?.get('c1')?.attempt).toBe(2);
  });

  it('restarts a course that shows as completed even when its progress is unfinished', async () => {
    await recordCompletion(pool as never, accountId, 'e', 'auto');
    await recordActivity(pool as never, accountId, 'e', { sceneId: 's1', activeSeconds: 20 });
    expect((await restartCourse(pool as never, accountId, 'e', 'admin'))?.attempt).toBe(2);

    // Completed by hand with no tracked progress: an empty attempt 1, then attempt 2.
    await recordCompletion(pool as never, accountId, 'k', 'manual');
    expect((await restartCourse(pool as never, accountId, 'k', 'admin'))?.attempt).toBe(2);
    const past = (await listAllPastAttempts(pool as never)).get(accountId);
    expect(past?.get('e')?.map((a) => [a.attempt, a.activeSeconds])).toEqual([[1, 20]]);
    expect(past?.get('k')?.map((a) => [a.attempt, a.activeSeconds])).toEqual([[1, 0]]);
  });
});
