/**
 * POST /api/accounts/[id]/reactivate -- undo a revoke so the account can log
 * in again with its existing code. Admin-only.
 */
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireAdminRole } from '@/lib/server/require-admin';
import { reactivateAccount, serializeAccount } from '@/lib/persistence/accounts';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = requireAdminRole(request);
  if (!('accountId' in guard)) return guard;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  const { id } = await params;
  const { pool } = await getServerPersistenceProvider(connectionString);
  const account = await reactivateAccount(pool, id);
  if (!account) return apiError('NOT_FOUND', 404, 'Account not found');
  return apiSuccess({ account: serializeAccount(account) });
}
