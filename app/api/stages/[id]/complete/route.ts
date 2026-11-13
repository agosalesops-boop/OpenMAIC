/**
 * GET  /api/stages/[id]/complete — has the calling account completed this course?
 * POST /api/stages/[id]/complete — manually mark it complete (admins only).
 *
 * Learners no longer self-report: their completion is recorded automatically
 * by the progress routes once every scene is viewed and every quiz submitted.
 * Admins keep a manual "Mark as complete" button; those rows are stored with
 * source 'manual' and shown as "(manual)" in Reports.
 * Identity comes from the verified `x-account-id` / `x-access-role` headers
 * middleware sets.
 */
import type { NextRequest } from 'next/server';

import { apiError, apiSuccess } from '@/lib/server/api-response';
import { getCompletion, recordCompletion } from '@/lib/persistence/completions';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { requireAdminRole } from '@/lib/server/require-admin';

type Params = { params: Promise<{ id: string }> };

function requireAccountId(req: NextRequest): string | null {
  return req.headers.get('x-account-id');
}

export async function GET(req: NextRequest, { params }: Params) {
  const accountId = requireAccountId(req);
  if (!accountId) return apiError('FORBIDDEN', 403, 'Sign-in required');

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  const completedAt = await getCompletion(pool, accountId, id);
  return apiSuccess({
    completed: completedAt !== null,
    completedAt: completedAt?.toISOString() ?? null,
  });
}

export async function POST(req: NextRequest, { params }: Params) {
  const guard = requireAdminRole(req);
  if (!('accountId' in guard)) return guard;
  const { accountId } = guard;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  await recordCompletion(pool, accountId, id, 'manual');
  const completedAt = await getCompletion(pool, accountId, id);
  return apiSuccess({ completed: true, completedAt: completedAt?.toISOString() ?? null });
}
