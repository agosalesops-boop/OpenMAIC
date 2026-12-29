/**
 * Per-learner course progress, recorded automatically while a course plays:
 * which scenes were opened, first-attempt quiz scores and active time.
 * When the rules in lib/progress/course-progress-rules.ts say the course is
 * done, a row is also written to `completions` with source 'auto'.
 *
 * Keyed by account (from the verified `x-account-id` header), never by the
 * shared team owner, so each trainee has their own progress even though the
 * course library is shared.
 *
 * `stage_id` is a soft reference, like completions.ts: a deleted course
 * leaves an orphaned row that report views ignore.
 */
import type { Queryable } from '@openmaic/storage/document/pg';

import { recordCompletion } from '@/lib/persistence/completions';
import {
  furthestSlide,
  isCourseComplete,
  type ProgressScene,
  type QuizScore,
} from '@/lib/progress/course-progress-rules';

export const COURSE_PROGRESS_SCHEMA = `
CREATE TABLE IF NOT EXISTS course_progress (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  stage_id TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  active_seconds INTEGER NOT NULL DEFAULT 0,
  viewed_scene_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  quiz_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  max_slide INTEGER NOT NULL DEFAULT 0,
  total_slides INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (account_id, stage_id)
);

CREATE INDEX IF NOT EXISTS course_progress_account_idx ON course_progress (account_id);

ALTER TABLE course_progress ADD COLUMN IF NOT EXISTS attempt INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS course_attempts (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  stage_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  active_seconds INTEGER NOT NULL DEFAULT 0,
  viewed_scene_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  quiz_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  max_slide INTEGER NOT NULL DEFAULT 0,
  total_slides INTEGER NOT NULL DEFAULT 0,
  restarted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  restarted_by TEXT,
  PRIMARY KEY (account_id, stage_id, attempt)
);

ALTER TABLE course_attempts ENABLE ROW LEVEL SECURITY
`;

export async function ensureCourseProgressSchema(queryable: Queryable): Promise<void> {
  for (const sql of COURSE_PROGRESS_SCHEMA.split(';')) {
    const statement = sql.trim();
    if (statement !== '') await queryable.query(statement);
  }
}

export interface CourseProgress {
  accountId: string;
  stageId: string;
  startedAt: Date;
  lastActiveAt: Date;
  activeSeconds: number;
  viewedSceneIds: string[];
  quizScores: Record<string, QuizScore>;
  maxSlide: number;
  totalSlides: number;
  completedAt: Date | null;
  /** 1 = first time through; 2+ after a trainer restarted the course. */
  attempt: number;
}

export interface CourseProgressRow extends Record<string, unknown> {
  account_id: string;
  stage_id: string;
  started_at: Date | string;
  last_active_at: Date | string;
  active_seconds: number | string;
  viewed_scene_ids: unknown;
  quiz_scores: unknown;
  max_slide: number | string;
  total_slides: number | string;
  completed_at: Date | string | null;
  attempt?: number | string;
}

const PROGRESS_COLUMNS = `account_id, stage_id, started_at, last_active_at, active_seconds,
  viewed_scene_ids, quiz_scores, max_slide, total_slides, completed_at, attempt`;

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function toStringArray(value: unknown): string[] {
  const parsed = parseJson(value);
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
}

function toQuizScores(value: unknown): Record<string, QuizScore> {
  const parsed = parseJson(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const scores: Record<string, QuizScore> = {};
  for (const [sceneId, raw] of Object.entries(parsed as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue;
    const { earned, total, submittedAt } = raw as Record<string, unknown>;
    if (typeof earned !== 'number' || typeof total !== 'number') continue;
    scores[sceneId] = {
      earned,
      total,
      submittedAt: typeof submittedAt === 'string' ? submittedAt : '',
    };
  }
  return scores;
}

export function rowToCourseProgress(row: CourseProgressRow): CourseProgress {
  return {
    accountId: row.account_id,
    stageId: row.stage_id,
    startedAt: toDate(row.started_at),
    lastActiveAt: toDate(row.last_active_at),
    activeSeconds: Number(row.active_seconds) || 0,
    viewedSceneIds: toStringArray(row.viewed_scene_ids),
    quizScores: toQuizScores(row.quiz_scores),
    maxSlide: Number(row.max_slide) || 0,
    totalSlides: Number(row.total_slides) || 0,
    completedAt: row.completed_at === null ? null : toDate(row.completed_at),
    attempt: Number(row.attempt) || 1,
  };
}

export async function getCourseProgress(
  queryable: Queryable,
  accountId: string,
  stageId: string,
): Promise<CourseProgress | null> {
  const result = await queryable.query<CourseProgressRow>(
    `SELECT ${PROGRESS_COLUMNS} FROM course_progress WHERE account_id = $1 AND stage_id = $2`,
    [accountId, stageId],
  );
  const row = result.rows[0];
  return row ? rowToCourseProgress(row) : null;
}

/** Every course this account has progress on. */
export async function listProgressForAccount(
  queryable: Queryable,
  accountId: string,
): Promise<CourseProgress[]> {
  const result = await queryable.query<CourseProgressRow>(
    `SELECT ${PROGRESS_COLUMNS} FROM course_progress WHERE account_id = $1`,
    [accountId],
  );
  return result.rows.map(rowToCourseProgress);
}

/** The course's scenes in play order, with their type. */
export async function listStageScenes(
  queryable: Queryable,
  stageId: string,
): Promise<ProgressScene[]> {
  const result = await queryable.query<
    { id: string; type: string | null } & Record<string, unknown>
  >(
    `SELECT id, data->>'type' AS type FROM document_scenes
     WHERE stage_id = $1 ORDER BY scene_order, id`,
    [stageId],
  );
  return result.rows.map((row) => ({ id: row.id, type: row.type ?? null }));
}

/** Scenes (id + type, in play order) for several courses at once, for reports. */
export async function listScenesForStages(
  queryable: Queryable,
  stageIds: string[],
): Promise<Map<string, (ProgressScene & { points: number | null })[]>> {
  const map = new Map<string, (ProgressScene & { points: number | null })[]>();
  if (stageIds.length === 0) return map;
  // points = total quiz points (each question's `points`, default 1), used to
  // count an unsubmitted quiz as 0 out of its points in Reports.
  const result = await queryable.query<
    { stage_id: string; id: string; type: string | null; points: string | number | null } & Record<
      string,
      unknown
    >
  >(
    `SELECT stage_id, id, data->>'type' AS type,
       CASE WHEN data->>'type' = 'quiz' THEN (
         SELECT coalesce(sum(CASE WHEN jsonb_typeof(q->'points') = 'number'
                                  THEN (q->>'points')::numeric ELSE 1 END), 0)
         FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(data->'content'->'questions') = 'array'
                THEN data->'content'->'questions' ELSE '[]'::jsonb END) AS q
       ) END AS points
     FROM document_scenes
     WHERE stage_id = ANY($1::text[]) ORDER BY stage_id, scene_order, id`,
    [stageIds],
  );
  for (const row of result.rows) {
    const list = map.get(row.stage_id) ?? [];
    list.push({
      id: row.id,
      type: row.type ?? null,
      points: row.points === null ? null : Number(row.points),
    });
    map.set(row.stage_id, list);
  }
  return map;
}

/**
 * Add active time and (optionally) mark a scene as viewed. Active time stops
 * counting once the course is completed, so "Duration" means time to finish.
 */
export async function recordActivity(
  queryable: Queryable,
  accountId: string,
  stageId: string,
  input: { sceneId: string | null; activeSeconds: number },
): Promise<CourseProgress> {
  const result = await queryable.query<CourseProgressRow>(
    `INSERT INTO course_progress (account_id, stage_id, active_seconds, viewed_scene_ids)
     VALUES ($1, $2, $3::int,
       CASE WHEN $4::text IS NULL THEN '[]'::jsonb ELSE jsonb_build_array($4::text) END)
     ON CONFLICT (account_id, stage_id) DO UPDATE SET
       last_active_at = now(),
       active_seconds = CASE WHEN course_progress.completed_at IS NULL
         THEN course_progress.active_seconds + EXCLUDED.active_seconds
         ELSE course_progress.active_seconds END,
       viewed_scene_ids = CASE
         WHEN $4::text IS NULL OR course_progress.viewed_scene_ids @> jsonb_build_array($4::text)
         THEN course_progress.viewed_scene_ids
         ELSE course_progress.viewed_scene_ids || jsonb_build_array($4::text) END
     RETURNING ${PROGRESS_COLUMNS}`,
    [accountId, stageId, input.activeSeconds, input.sceneId],
  );
  return rowToCourseProgress(result.rows[0]);
}

/** Store a quiz result, keeping only the first submission for each quiz scene. */
export async function recordQuizScore(
  queryable: Queryable,
  accountId: string,
  stageId: string,
  input: { sceneId: string; earned: number; total: number },
): Promise<CourseProgress> {
  const result = await queryable.query<CourseProgressRow>(
    `INSERT INTO course_progress (account_id, stage_id, viewed_scene_ids, quiz_scores)
     VALUES ($1, $2, jsonb_build_array($3::text),
       jsonb_build_object($3::text, jsonb_build_object(
         'earned', $4::float8, 'total', $5::float8,
         'submittedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))))
     ON CONFLICT (account_id, stage_id) DO UPDATE SET
       last_active_at = now(),
       viewed_scene_ids = CASE
         WHEN course_progress.viewed_scene_ids @> jsonb_build_array($3::text)
         THEN course_progress.viewed_scene_ids
         ELSE course_progress.viewed_scene_ids || jsonb_build_array($3::text) END,
       quiz_scores = CASE
         WHEN course_progress.quiz_scores ? $3::text THEN course_progress.quiz_scores
         ELSE course_progress.quiz_scores || EXCLUDED.quiz_scores END
     RETURNING ${PROGRESS_COLUMNS}`,
    [accountId, stageId, input.sceneId, input.earned, input.total],
  );
  return rowToCourseProgress(result.rows[0]);
}

/**
 * Refresh the "Slide x / N" numbers against the course's current scenes and,
 * when every scene is viewed and every quiz submitted, mark the course
 * complete (progress row + a `completions` row with source 'auto').
 * Returns the updated progress.
 */
export async function syncProgressWithScenes(
  queryable: Queryable,
  progress: CourseProgress,
  scenes: ProgressScene[],
): Promise<CourseProgress> {
  const maxSlide = furthestSlide(scenes, progress.viewedSceneIds);
  const done =
    progress.completedAt === null &&
    isCourseComplete(scenes, progress.viewedSceneIds, progress.quizScores);

  const result = await queryable.query<CourseProgressRow>(
    `UPDATE course_progress SET
       max_slide = GREATEST(max_slide, $3::int),
       total_slides = $4::int,
       completed_at = CASE WHEN $5::boolean AND completed_at IS NULL THEN now() ELSE completed_at END
     WHERE account_id = $1 AND stage_id = $2
     RETURNING ${PROGRESS_COLUMNS}`,
    [progress.accountId, progress.stageId, maxSlide, scenes.length, done],
  );
  if (done) {
    await recordCompletion(queryable, progress.accountId, progress.stageId, 'auto');
  }
  const row = result.rows[0];
  return row ? rowToCourseProgress(row) : progress;
}

/** A finished earlier attempt, kept when a trainer restarts a course. */
export interface PastAttempt {
  accountId: string;
  stageId: string;
  attempt: number;
  startedAt: Date;
  completedAt: Date | null;
  activeSeconds: number;
  quizScores: Record<string, QuizScore>;
  maxSlide: number;
  totalSlides: number;
}

/**
 * Restart a completed course for a learner (trainer request): the finished
 * attempt is kept in `course_attempts`, and the learner's progress starts
 * over as the next attempt -- slides and quizzes locked again from slide 1,
 * time counted from zero. The course's `completions` row stays, so it still
 * counts as completed.
 *
 * "Completed" is what Reports show: a `completions` row (automatic or marked
 * by an admin) or a finished progress row. A course already restarted and
 * not yet finished again cannot be restarted. A course completed by hand with
 * no tracked progress gets an empty attempt 1 (its completion date only).
 * Returns the new progress, or null when there is nothing to restart.
 */
export async function restartCourse(
  queryable: Queryable,
  accountId: string,
  stageId: string,
  restartedBy: string | null,
): Promise<CourseProgress | null> {
  const current = await getCourseProgress(queryable, accountId, stageId);
  const completion = await queryable.query<
    { completed_at: Date | string } & Record<string, unknown>
  >('SELECT completed_at FROM completions WHERE account_id = $1 AND stage_id = $2', [
    accountId,
    stageId,
  ]);
  const completedAt =
    current?.completedAt ??
    (completion.rows[0] && current?.attempt !== undefined && current.attempt > 1
      ? null
      : completion.rows[0]
        ? toDate(completion.rows[0].completed_at)
        : null);
  if (!completedAt) return null;

  if (!current) {
    // Completed by hand, never tracked: keep an empty attempt 1, start attempt 2.
    await queryable.query(
      `INSERT INTO course_attempts (account_id, stage_id, attempt, started_at, completed_at,
         restarted_by)
       VALUES ($1, $2, 1, $3::timestamptz, $3::timestamptz, $4::text)
       ON CONFLICT (account_id, stage_id, attempt) DO NOTHING`,
      [accountId, stageId, completedAt, restartedBy],
    );
    const inserted = await queryable.query<CourseProgressRow>(
      `INSERT INTO course_progress (account_id, stage_id, attempt) VALUES ($1, $2, 2)
       ON CONFLICT (account_id, stage_id) DO NOTHING
       RETURNING ${PROGRESS_COLUMNS}`,
      [accountId, stageId],
    );
    const row = inserted.rows[0];
    return row ? rowToCourseProgress(row) : null;
  }

  await queryable.query(
    `INSERT INTO course_attempts (account_id, stage_id, attempt, started_at, completed_at,
       active_seconds, viewed_scene_ids, quiz_scores, max_slide, total_slides, restarted_by)
     SELECT account_id, stage_id, attempt, started_at, $3::timestamptz, active_seconds,
       viewed_scene_ids, quiz_scores, max_slide, total_slides, $4::text
     FROM course_progress
     WHERE account_id = $1 AND stage_id = $2 AND attempt = $5::int
     ON CONFLICT (account_id, stage_id, attempt) DO NOTHING`,
    [accountId, stageId, completedAt, restartedBy, current.attempt],
  );
  // Only moves on from the attempt just archived, so a double click restarts once.
  const result = await queryable.query<CourseProgressRow>(
    `UPDATE course_progress SET
       attempt = attempt + 1,
       started_at = now(),
       last_active_at = now(),
       active_seconds = 0,
       viewed_scene_ids = '[]'::jsonb,
       quiz_scores = '{}'::jsonb,
       max_slide = 0,
       completed_at = NULL
     WHERE account_id = $1 AND stage_id = $2 AND attempt = $3::int
     RETURNING ${PROGRESS_COLUMNS}`,
    [accountId, stageId, current.attempt],
  );
  const row = result.rows[0];
  return row ? rowToCourseProgress(row) : null;
}

/** accountId -> (stageId -> earlier attempts, oldest first), for Reports. */
export async function listAllPastAttempts(
  queryable: Queryable,
): Promise<Map<string, Map<string, PastAttempt[]>>> {
  const result = await queryable.query<CourseProgressRow>(
    `SELECT account_id, stage_id, attempt, started_at, started_at AS last_active_at,
       active_seconds, viewed_scene_ids, quiz_scores, max_slide, total_slides, completed_at
     FROM course_attempts ORDER BY account_id, stage_id, attempt`,
  );
  const map = new Map<string, Map<string, PastAttempt[]>>();
  for (const row of result.rows) {
    const p = rowToCourseProgress(row);
    const inner = map.get(p.accountId) ?? new Map<string, PastAttempt[]>();
    const list = inner.get(p.stageId) ?? [];
    list.push({
      accountId: p.accountId,
      stageId: p.stageId,
      attempt: p.attempt,
      startedAt: p.startedAt,
      completedAt: p.completedAt,
      activeSeconds: p.activeSeconds,
      quizScores: p.quizScores,
      maxSlide: p.maxSlide,
      totalSlides: p.totalSlides,
    });
    inner.set(p.stageId, list);
    map.set(p.accountId, inner);
  }
  return map;
}
