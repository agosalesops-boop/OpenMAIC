/**
 * POST /api/accounts/[id]/restart { stageId } -- a trainer asks a learner to
 * redo a completed course. The finished attempt is kept (Reports show it as
 * a line under the course); the learner starts the course again from slide 1
 * as the next attempt, with slides and quizzes locked in order as the first
 * time. Admin-only. 409 when the course is not completed by this learner.
 */
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireAdminRole } from '@/lib/server/require-admin';
import { restartCourse } from '@/lib/persistence/course-progress';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = requireAdminRole(request);
  if (!('accountId' in guard)) return guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, 'Invalid JSON body');
  }
  const stageId = (body as { stageId?: unknown } | null)?.stageId;
  if (typeof stageId !== 'string' || stageId.length === 0 || stageId.length > 200) {
    return apiError('INVALID_REQUEST', 400, 'stageId is required');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  let progress;
  try {
    progress = await restartCourse(pool, id, stageId, guard.accountId);
  } catch (error) {
    // Admin-only route: pass the reason on so the trainer (and support) can see it.
    console.error('[Restart] Failed:', error);
    return apiError(
      'INTERNAL_ERROR',
      500,
      'Restart failed',
      error instanceof Error ? error.message : String(error),
    );
  }
  if (!progress) {
    return apiError('INVALID_REQUEST', 409, 'Only a completed course can be restarted');
  }
  return apiSuccess({ attempt: progress.attempt });
}
