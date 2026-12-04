/**
 * POST /api/stages/[id]/progress/quiz -- record a quiz result for the
 * calling account. Only the FIRST submission of each quiz is kept (that is
 * what the report's Score % uses); later retries are accepted but ignored.
 *
 * Body: { sceneId: string, earned: number, total: number }
 * Responds with { completed, completedAt }.
 *
 * GET /api/stages/[id]/progress/quiz?sceneId=... -- has the calling account
 * submitted this quiz? Responds with { submitted }. The quiz screen uses it
 * to start a fresh attempt when the shared quiz record shows someone else's
 * answers.
 */
import type { NextRequest } from 'next/server';

import { apiError, apiSuccess } from '@/lib/server/api-response';
import {
  getCourseProgress,
  listStageScenes,
  recordQuizScore,
  syncProgressWithScenes,
} from '@/lib/persistence/course-progress';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { isQuizScene, parseQuizScore } from '@/lib/progress/course-progress-rules';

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
    earned?: unknown;
    total?: unknown;
  } | null;
  const sceneId = typeof body?.sceneId === 'string' ? body.sceneId : null;
  const score = parseQuizScore(body?.earned, body?.total);
  if (!sceneId || !score) return apiError('INVALID_REQUEST', 400, 'Invalid quiz result');

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);

  const scenes = await listStageScenes(pool, id);
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene || !isQuizScene(scene)) {
    return apiError('INVALID_REQUEST', 400, 'Not a quiz in this course');
  }

  let progress = await recordQuizScore(pool, accountId, id, { sceneId, ...score });
  progress = await syncProgressWithScenes(pool, progress, scenes);

  return apiSuccess({
    completed: progress.completedAt !== null,
    completedAt: progress.completedAt?.toISOString() ?? null,
  });
}

export async function GET(req: NextRequest, { params }: Params) {
  const accountId = req.headers.get('x-account-id');
  if (!accountId) return apiError('FORBIDDEN', 403, 'Sign-in required');

  const sceneId = req.nextUrl.searchParams.get('sceneId');
  if (!sceneId) return apiError('INVALID_REQUEST', 400, 'sceneId is required');

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  const progress = await getCourseProgress(pool, accountId, id);
  return apiSuccess({ submitted: progress ? sceneId in progress.quizScores : false });
}
