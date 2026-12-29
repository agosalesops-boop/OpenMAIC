/**
 * GET /api/admin/dashboard/summary -- the admin reporting dashboard's data
 * (Batch 4): total course count, plus one report per learner account (batch
 * label, scope, assigned/completed counts and a per-course checklist).
 *
 * Admin-only via requireAdminRole(). Read-only: nothing here mutates.
 *
 * The course library is read through the same owner-scoped document store
 * that GET /api/stages uses for admins (with SHARED_TEAM_OWNER_ID set, that
 * is the whole shared team library), so the course list here matches the
 * one in the per-learner "Courses" dialog exactly.
 */
import type { NextRequest } from 'next/server';
import type { DocumentFolderStore } from '@openmaic/storage';

import { listAccounts } from '@/lib/persistence/accounts';
import { listAllPastAttempts, listScenesForStages } from '@/lib/persistence/course-progress';
import {
  listAllAssignments,
  listAllCompletions,
  listAllProgress,
  listManualCompletions,
} from '@/lib/persistence/reporting';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { buildDashboardSummary, type PastAttemptSummary } from '@/lib/reporting/dashboard';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { ownerJson } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwnerId } from '@/lib/server/agent-runtime/with-owner';
import { apiError } from '@/lib/server/api-response';
import { requireAdminRole } from '@/lib/server/require-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const guard = requireAdminRole(req);
  if (!('accountId' in guard)) return guard;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return apiError('INTERNAL_ERROR', 503, 'Server persistence not configured');
  }

  return withRequestOwnerId(req, async (ownerId, responseHeaders) => {
    const { pool } = await getServerPersistenceProvider(connectionString);
    const store = await getOwnerScopedDocumentStore(ownerId);

    const [documents, accounts, assignments, completions, progress, manualCompletions, past] =
      await Promise.all([
        store.listDocuments(),
        listAccounts(pool),
        listAllAssignments(pool),
        listAllCompletions(pool),
        listAllProgress(pool),
        listManualCompletions(pool),
        listAllPastAttempts(pool),
      ]);

    // Earlier attempts of restarted courses, as Reports need them.
    const pastAttempts = new Map<string, Map<string, PastAttemptSummary[]>>();
    for (const [accountId, byStage] of past) {
      const inner = new Map<string, PastAttemptSummary[]>();
      for (const [stageId, list] of byStage) {
        inner.set(
          stageId,
          list.map((a) => ({
            attempt: a.attempt,
            startedAt: a.startedAt,
            completedAt: a.completedAt,
            activeSeconds: a.activeSeconds,
            quizEarned: Object.values(a.quizScores).reduce((sum, q) => sum + q.earned, 0),
            quizTotal: Object.values(a.quizScores).reduce((sum, q) => sum + q.total, 0),
          })),
        );
      }
      pastAttempts.set(accountId, inner);
    }

    // Current scenes per course, so Reports can say exactly what is missing
    // ("1 quiz not submitted") and reflect slides added after a learner started.
    // Folder names, so Reports group each learner's courses by folder (e.g.
    // "Day 1", "Day 2"). Folders are a convenience: if they can't be read,
    // every course just shows under "Other".
    const folderNames = new Map<string, string>();
    try {
      const folders = await (store as unknown as DocumentFolderStore).listFolders();
      for (const folder of folders) folderNames.set(folder.id, folder.name);
    } catch {
      // keep going without folders
    }

    const courseScenes = await listScenesForStages(
      pool,
      documents.map((d) => d.id),
    );

    const summary = buildDashboardSummary({
      courses: documents.map((d) => ({
        id: d.id,
        name: d.name,
        folderName: (d.folderId && folderNames.get(d.folderId)) || null,
      })),
      learners: accounts.filter((a) => a.role === 'learner'),
      assignments,
      completions,
      progress,
      manualCompletions,
      courseScenes,
      pastAttempts,
    });

    return ownerJson({ success: true, ...summary }, 200, responseHeaders);
  });
}
