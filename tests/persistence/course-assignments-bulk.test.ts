import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAccount, ensureAccountsSchema } from '@/lib/persistence/accounts';
import {
  addAssignedStageIds,
  ensureCourseAssignmentsSchema,
  listAssignedStageIds,
  setAssignedStageIds,
} from '@/lib/persistence/course-assignments';

class PGlitePool {
  constructor(readonly db: PGlite) {}

  query(text: string, params?: unknown[]) {
    return this.db.query(text, params);
  }

  async end() {
    await this.db.close();
  }
}

describe('bulk course assignment', () => {
  let pool: PGlitePool;

  beforeEach(async () => {
    const db = new PGlite();
    await db.waitReady;
    pool = new PGlitePool(db);
    await ensureAccountsSchema(pool as never);
    await ensureCourseAssignmentsSchema(pool as never);
  });

  afterEach(async () => {
    await pool.end();
  });

  it('adds courses to several learners and keeps what they already had', async () => {
    const { account: a } = await createAccount(pool as never, 'A', 'learner');
    const { account: b } = await createAccount(pool as never, 'B', 'learner');
    await setAssignedStageIds(pool as never, a.id, ['old']);

    await addAssignedStageIds(pool as never, [a.id, b.id], ['s1', 's2', 's1']);

    expect((await listAssignedStageIds(pool as never, a.id)).sort()).toEqual(['old', 's1', 's2']);
    expect((await listAssignedStageIds(pool as never, b.id)).sort()).toEqual(['s1', 's2']);
  });

  it('is idempotent when the same courses are assigned twice', async () => {
    const { account: a } = await createAccount(pool as never, 'A', 'learner');
    await addAssignedStageIds(pool as never, [a.id], ['s1']);
    await addAssignedStageIds(pool as never, [a.id], ['s1']);
    expect(await listAssignedStageIds(pool as never, a.id)).toEqual(['s1']);
  });
});
