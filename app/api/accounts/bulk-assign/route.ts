/**
 * POST /api/accounts/bulk-assign { accountIds: string[], stageIds: string[] }
 * -- add the given courses to every listed learner, keeping the courses they
 * already have. Admin-only. Unknown account ids are reported back, not
 * written (the assignments table references accounts).
 */
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireAdminRole } from '@/lib/server/require-admin';
import { getAccountById } from '@/lib/persistence/accounts';
import { addAssignedStageIds } from '@/lib/persistence/course-assignments';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

const MAX_ITEMS = 500;

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_ITEMS &&
    value.every((v) => typeof v === 'string' && v.length > 0)
  );
}

export async function POST(request: Request) {
  const guard = requireAdminRole(request);
  if (!('accountId' in guard)) return guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, 'invalid JSON body');
  }
  const { accountIds, stageIds } = (body ?? {}) as { accountIds?: unknown; stageIds?: unknown };
  if (!isStringArray(accountIds) || accountIds.length === 0) {
    return apiError('INVALID_REQUEST', 400, 'accountIds must be a non-empty array of strings');
  }
  if (!isStringArray(stageIds) || stageIds.length === 0) {
    return apiError('INVALID_REQUEST', 400, 'stageIds must be a non-empty array of strings');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }
  const { pool } = await getServerPersistenceProvider(connectionString);

  const found: string[] = [];
  const missing: string[] = [];
  for (const id of new Set(accountIds)) {
    if (await getAccountById(pool, id)) found.push(id);
    else missing.push(id);
  }
  if (found.length > 0) await addAssignedStageIds(pool, found, stageIds);

  return apiSuccess({
    assignedAccounts: found.length,
    courses: new Set(stageIds).size,
    missingAccountIds: missing,
  });
}
