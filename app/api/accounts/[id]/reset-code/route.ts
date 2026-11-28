/**
 * POST /api/accounts/[id]/reset-code -- give an account a new access code
 * (the old one stops working). Returns the new code once, like account
 * creation; only its hash is stored. Progress and assignments are kept.
 * Admin-only.
 */
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireAdminRole } from '@/lib/server/require-admin';
import { resetAccountCode, serializeAccount } from '@/lib/persistence/accounts';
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
  const result = await resetAccountCode(pool, id);
  if (!result) return apiError('NOT_FOUND', 404, 'Account not found');
  return apiSuccess({ account: serializeAccount(result.account), code: result.code });
}
