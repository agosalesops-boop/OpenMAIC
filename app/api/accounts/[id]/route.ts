import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireAdminRole } from '@/lib/server/require-admin';
import {
  ACCOUNT_NAME_MAX_LENGTH,
  BATCH_LABEL_MAX_LENGTH,
  revokeAccount,
  serializeAccount,
  updateAccountBatchLabel,
  updateAccountName,
} from '@/lib/persistence/accounts';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = requireAdminRole(request);
  if (!('accountId' in guard)) return guard;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  const ok = await revokeAccount(pool, id);
  if (!ok) return apiError('NOT_FOUND', 404, 'Account not found');
  return apiSuccess({ revoked: true });
}

/**
 * PATCH /api/accounts/[id] { name?: string, batchLabel?: string | null } --
 * rename an account and/or set, change or clear (null / empty string) its
 * batch label. At least one of the two is required. Names must be unique
 * (409 when another account already uses it). Admin-only.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = requireAdminRole(request);
  if (!('accountId' in guard)) return guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, 'Invalid JSON body');
  }
  if (typeof body !== 'object' || body === null || (!('batchLabel' in body) && !('name' in body))) {
    return apiError('INVALID_REQUEST', 400, 'name or batchLabel is required');
  }
  const hasBatch = 'batchLabel' in body;
  const batchLabel = hasBatch ? (body as { batchLabel: unknown }).batchLabel : undefined;
  if (
    hasBatch &&
    batchLabel !== null &&
    (typeof batchLabel !== 'string' || batchLabel.trim().length > BATCH_LABEL_MAX_LENGTH)
  ) {
    return apiError(
      'INVALID_REQUEST',
      400,
      `batchLabel must be null or a string of at most ${BATCH_LABEL_MAX_LENGTH} characters`,
    );
  }
  const hasName = 'name' in body;
  const name = hasName ? (body as { name: unknown }).name : undefined;
  if (
    hasName &&
    (typeof name !== 'string' ||
      name.trim().length === 0 ||
      name.trim().length > ACCOUNT_NAME_MAX_LENGTH)
  ) {
    return apiError(
      'INVALID_REQUEST',
      400,
      `name must be a non-empty string of at most ${ACCOUNT_NAME_MAX_LENGTH} characters`,
    );
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  let account = null;
  if (hasName) {
    const renamed = await updateAccountName(pool, id, name as string);
    if (renamed === 'duplicate') {
      return apiError('INVALID_REQUEST', 409, 'Another account already uses this name');
    }
    account = renamed;
    if (!account) return apiError('NOT_FOUND', 404, 'Account not found');
  }
  if (hasBatch) {
    account = await updateAccountBatchLabel(pool, id, batchLabel);
  }
  if (!account) return apiError('NOT_FOUND', 404, 'Account not found');
  return apiSuccess({ account: serializeAccount(account) });
}
