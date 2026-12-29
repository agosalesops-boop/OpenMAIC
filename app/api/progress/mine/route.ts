/**
 * GET /api/progress/mine -- the calling account's own course status, for the
 * progress labels on the learner's course cards.
 *
 * Responds with { courses: { [stageId]: LearnerCourseStatus } }. Courses the
 * learner has never opened are left out; the card shows them as "Not started".
 */
import type { NextRequest } from 'next/server';

import { apiError, apiSuccess } from '@/lib/server/api-response';
import { listCompletionsForAccount } from '@/lib/persistence/completions';
import { listProgressForAccount, listScenesForStages } from '@/lib/persistence/course-progress';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import {
  learnerCourseStatus,
  type LearnerCourseStatus,
} from '@/lib/progress/course-progress-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const accountId = req.headers.get('x-account-id');
  if (!accountId) return apiError('FORBIDDEN', 403, 'Sign-in required');

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { pool } = await getServerPersistenceProvider(connectionString);
  const [progressList, completions] = await Promise.all([
    listProgressForAccount(pool, accountId),
    listCompletionsForAccount(pool, accountId),
  ]);

  // Completed automatically (progress) or marked complete by an admin (manual).
  const completedIds = new Set(completions.map((c) => c.stageId));
  for (const progress of progressList) {
    if (progress.completedAt) completedIds.add(progress.stageId);
    // Restarted by a trainer: the attempt in progress decides.
    else if (progress.attempt > 1) completedIds.delete(progress.stageId);
  }
  const progressById = new Map(progressList.map((p) => [p.stageId, p]));
  const stageIds = Array.from(new Set([...progressById.keys(), ...completedIds]));
  const scenesByStage = await listScenesForStages(pool, stageIds);

  const courses: Record<string, LearnerCourseStatus> = {};
  for (const stageId of stageIds) {
    const progress = progressById.get(stageId);
    courses[stageId] = learnerCourseStatus(scenesByStage.get(stageId) ?? [], {
      viewedSceneIds: progress?.viewedSceneIds ?? [],
      quizScores: progress?.quizScores ?? {},
      completed: completedIds.has(stageId),
      attempt: progress?.attempt ?? 1,
    });
  }
  return apiSuccess({ courses });
}
