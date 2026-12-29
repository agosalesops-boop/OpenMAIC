/**
 * POST /api/stages/[id]/progress -- automatic progress heartbeat from the
 * classroom viewer for the calling account.
 *
 * Body: { sceneId?: string | null, activeSeconds?: number }
 * - sceneId: the scene currently on screen (marked as viewed if it belongs
 *   to this course).
 * - activeSeconds: active time since the last report; the server caps it.
 *
 * Responds with { completed, completedAt }. When the last missing scene or
 * quiz arrives, the course is marked complete automatically.
 *
 * GET /api/stages/[id]/progress -- { submittedQuizIds, viewedSceneIds, completed } for the
 * calling account, used to lock navigation past quizzes not yet submitted
 * (no lock once the course is completed, automatically or by an admin).
 */
import type { NextRequest } from 'next/server';

import { apiError, apiSuccess } from '@/lib/server/api-response';
import {
  getCourseProgress,
  listStageScenes,
  recordActivity,
  syncProgressWithScenes,
} from '@/lib/persistence/course-progress';
import { getCompletion } from '@/lib/persistence/completions';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { clampActiveSeconds } from '@/lib/progress/course-progress-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const accountId = req.headers.get('x-account-id');
  if (!accountId) return apiError('FORBIDDEN', 403, 'Sign-in required');

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const body = (await req.json().catch(() => null)) as {
    sceneId?: unknown;
    activeSeconds?: unknown;
  } | null;
  if (!body || typeof body !== 'object') {
    return apiError('INVALID_REQUEST', 400, 'Invalid body');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);

  let sceneId =
    typeof body.sceneId === 'string' && body.sceneId.length > 0 && body.sceneId.length <= 200
      ? body.sceneId
      : null;
  const activeSeconds = clampActiveSeconds(body.activeSeconds);

  // Only look up the course's scenes when a new scene shows up -- plain
  // heartbeats just add time and stay cheap.
  const before = await getCourseProgress(pool, accountId, id);
  let scenes = null;
  if (sceneId && !before?.viewedSceneIds.includes(sceneId)) {
    scenes = await listStageScenes(pool, id);
    if (!scenes.some((scene) => scene.id === sceneId)) sceneId = null;
  }

  if (!sceneId && activeSeconds === 0 && before) {
    return apiSuccess({
      completed: before.completedAt !== null,
      completedAt: before.completedAt?.toISOString() ?? null,
    });
  }

  let progress = await recordActivity(pool, accountId, id, { sceneId, activeSeconds });
  if (scenes && sceneId) {
    progress = await syncProgressWithScenes(pool, progress, scenes);
  }

  return apiSuccess({
    completed: progress.completedAt !== null,
    completedAt: progress.completedAt?.toISOString() ?? null,
  });
}

export async function GET(req: NextRequest, { params }: Params) {
  const accountId = req.headers.get('x-account-id');
  if (!accountId) return apiError('FORBIDDEN', 403, 'Sign-in required');

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  const progress = await getCourseProgress(pool, accountId, id);
  // After a trainer restart (attempt 2+), only the current attempt counts:
  // the course is locked again until the learner finishes it this time.
  const completed =
    progress?.completedAt != null ||
    ((progress?.attempt ?? 1) === 1 && (await getCompletion(pool, accountId, id)) !== null);
  return apiSuccess({
    submittedQuizIds: progress ? Object.keys(progress.quizScores) : [],
    viewedSceneIds: progress?.viewedSceneIds ?? [],
    completed,
  });
}
