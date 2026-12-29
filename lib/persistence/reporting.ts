/**
 * Bulk reads for the admin reporting dashboard (Batch 4). One query per
 * table instead of one per learner, so the report stays a handful of
 * queries however many learners there are.
 */
import type { Queryable } from '@openmaic/storage/document/pg';

import { rowToCourseProgress, type CourseProgressRow } from '@/lib/persistence/course-progress';
import { scorePercent } from '@/lib/progress/course-progress-rules';
import type { CourseProgressSummary } from '@/lib/reporting/dashboard';

/** accountId -> assigned stage ids, for every account with assignments. */
export async function listAllAssignments(queryable: Queryable): Promise<Map<string, string[]>> {
  const result = await queryable.query<
    { account_id: string; stage_id: string } & Record<string, unknown>
  >('SELECT account_id, stage_id FROM course_assignments');
  const map = new Map<string, string[]>();
  for (const row of result.rows) {
    const list = map.get(row.account_id) ?? [];
    list.push(row.stage_id);
    map.set(row.account_id, list);
  }
  return map;
}

/** accountId -> (stageId -> completedAt), for every recorded completion. */
export async function listAllCompletions(
  queryable: Queryable,
): Promise<Map<string, Map<string, Date>>> {
  const result = await queryable.query<
    { account_id: string; stage_id: string; completed_at: Date | string } & Record<string, unknown>
  >('SELECT account_id, stage_id, completed_at FROM completions');
  const map = new Map<string, Map<string, Date>>();
  for (const row of result.rows) {
    const inner = map.get(row.account_id) ?? new Map<string, Date>();
    inner.set(
      row.stage_id,
      row.completed_at instanceof Date ? row.completed_at : new Date(row.completed_at),
    );
    map.set(row.account_id, inner);
  }
  return map;
}

/** accountId -> stage ids completed by hand (admin button, or before auto-tracking). */
export async function listManualCompletions(
  queryable: Queryable,
): Promise<Map<string, Set<string>>> {
  const result = await queryable.query<
    { account_id: string; stage_id: string } & Record<string, unknown>
  >("SELECT account_id, stage_id FROM completions WHERE source = 'manual'");
  const map = new Map<string, Set<string>>();
  for (const row of result.rows) {
    const set = map.get(row.account_id) ?? new Set<string>();
    set.add(row.stage_id);
    map.set(row.account_id, set);
  }
  return map;
}

/** accountId -> (stageId -> progress summary), for every learner who opened a course. */
export async function listAllProgress(
  queryable: Queryable,
): Promise<Map<string, Map<string, CourseProgressSummary>>> {
  const result = await queryable.query<CourseProgressRow>(
    `SELECT account_id, stage_id, started_at, last_active_at, active_seconds,
       viewed_scene_ids, quiz_scores, max_slide, total_slides, completed_at, attempt
     FROM course_progress`,
  );
  const map = new Map<string, Map<string, CourseProgressSummary>>();
  for (const row of result.rows) {
    const progress = rowToCourseProgress(row);
    const inner = map.get(progress.accountId) ?? new Map<string, CourseProgressSummary>();
    inner.set(progress.stageId, {
      startedAt: progress.startedAt,
      activeSeconds: progress.activeSeconds,
      slideReached: progress.maxSlide,
      totalSlides: progress.totalSlides,
      scorePercent: scorePercent(progress.quizScores),
      completedAt: progress.completedAt,
      viewedSceneIds: progress.viewedSceneIds,
      quizEarned: Object.values(progress.quizScores).reduce((sum, q) => sum + q.earned, 0),
      quizTotal: Object.values(progress.quizScores).reduce((sum, q) => sum + q.total, 0),
      submittedQuizIds: Object.keys(progress.quizScores),
      attempt: progress.attempt,
    });
    map.set(progress.accountId, inner);
  }
  return map;
}
