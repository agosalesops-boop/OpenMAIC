/**
 * Admin reporting dashboard (Batch 4) -- pure, client-safe helpers.
 *
 * Shared by the summary API route (building per-learner reports from raw
 * rows), the Reports settings screen (grouping learners into batches) and
 * the CSV export, so all three agree on the numbers.
 *
 * Scope rules, mirroring course-assignments.ts:
 * - A learner with at least one assignment row is "assigned": progress is
 *   measured against the assigned courses that still exist in the library
 *   (assignment rows pointing at deleted courses are ignored).
 * - A learner with zero assignment rows is "unrestricted": they can see the
 *   whole library, but nothing was explicitly assigned, so they are labelled
 *   separately and shown progress "of the library" rather than "of assigned".
 *   Unrestricted learners are left out of batch averages, which only cover
 *   explicitly assigned work.
 */

export type LearnerScope = 'assigned' | 'unrestricted';

export interface ReportCourse {
  id: string;
  name: string;
  /** The library folder the course sits in (e.g. "Day 2"); null/absent = none. */
  folderName?: string | null;
}

export type CourseStatus = 'not_started' | 'in_progress' | 'completed';

/** Automatic progress for one learner on one course (from course_progress). */
export interface CourseProgressSummary {
  /** When the learner first opened the course. */
  startedAt?: Date;
  activeSeconds: number;
  /** 1-based furthest scene opened. */
  slideReached: number;
  totalSlides: number;
  /** First-attempt quiz score, 0-100; null when no quiz submitted. */
  scorePercent: number | null;
  completedAt: Date | null;
  /** Scene ids opened so far (to work out what is still missing). */
  viewedSceneIds?: string[];
  /** Quiz scene ids this learner has submitted. */
  submittedQuizIds?: string[];
  /** First-attempt points earned / available across the submitted quizzes. */
  quizEarned?: number;
  quizTotal?: number;
  /** Attempt this progress belongs to: 1, or 2+ after a trainer restart. */
  attempt?: number;
}

/** An earlier, finished attempt of a restarted course (from course_attempts). */
export interface PastAttemptSummary {
  attempt: number;
  startedAt: Date;
  completedAt: Date | null;
  activeSeconds: number;
  /** Points earned / available across that attempt's quizzes. */
  quizEarned: number;
  quizTotal: number;
}

/** One attempt of a course, as Reports show it under the course. */
export interface CourseAttemptRow {
  attempt: number;
  /** ISO timestamps. */
  startedAt: string | null;
  completedAt: string | null;
  status: 'completed' | 'in_progress';
  activeSeconds: number;
  scorePercent: number | null;
  slideReached: number | null;
  totalSlides: number | null;
}

/** A course's current scene, as needed to work out what a learner still lacks. */
export interface ReportScene {
  id: string;
  type: string | null;
  /** Quiz scenes only: total points available (null/absent when unknown). */
  points?: number | null;
}

/**
 * Score rule (agreed with the training team): scores are points-based at
 * every level -- (total points earned / total points available) x 100. A quiz
 * worth more points counts for more. While a course is in progress the score
 * covers the quizzes submitted so far; once the learner has reached the last
 * slide, a quiz still not submitted adds its points with 0 earned (a safety
 * net -- quizzes are compulsory, so this only affects older progress).
 *
 * Returns the course's points, or null when there is nothing to score. When
 * per-quiz points are unknown (older data), the course % is used as
 * earned / 100 so it can still be totalled.
 */
export function courseScorePoints(
  tracked: Pick<
    CourseProgressSummary,
    'scorePercent' | 'quizEarned' | 'quizTotal' | 'submittedQuizIds'
  >,
  scenes: ReportScene[] | undefined,
  includeMissing: boolean,
): { earned: number; total: number } | null {
  if (tracked.quizEarned === undefined || tracked.quizTotal === undefined) {
    return tracked.scorePercent === null ? null : { earned: tracked.scorePercent, total: 100 };
  }
  let total = tracked.quizTotal;
  if (includeMissing && scenes) {
    const submitted = new Set(tracked.submittedQuizIds ?? []);
    total += scenes
      .filter((sc) => sc.type === 'quiz' && !submitted.has(sc.id))
      .reduce((sum, sc) => sum + (sc.points && sc.points > 0 ? sc.points : 0), 0);
  }
  return total > 0 ? { earned: tracked.quizEarned, total } : null;
}

/** Rounded percentage of a points pair; null when there is nothing to score. */
export function pointsPercent(points: { earned: number; total: number } | null): number | null {
  return points && points.total > 0 ? Math.round((points.earned / points.total) * 100) : null;
}

export interface LearnerCourseStatus {
  stageId: string;
  name: string;
  /** Library folder (e.g. "Day 2"); null when the course is in no folder. */
  folderName: string | null;
  /** ISO timestamp of when the learner first opened the course; null when never. */
  startedAt: string | null;
  completed: boolean;
  /** ISO timestamp, null when not completed. */
  completedAt: string | null;
  /** Not started = never opened; in progress = opened, not finished. */
  status: CourseStatus;
  /** Completed by hand (admin button, or before automatic tracking existed). */
  manual: boolean;
  /** "Slide x / N" while in progress; null when unknown. */
  slideReached: number | null;
  totalSlides: number | null;
  /** Active time in seconds; null when not tracked (e.g. manual completion). */
  activeSeconds: number | null;
  /** First-attempt score 0-100; null when not tracked or no quiz submitted. */
  scorePercent: number | null;
  /** Points behind scorePercent (earned / available); null when not scored. */
  scoreEarned: number | null;
  scoreTotal: number | null;
  /** In progress only: slides not opened yet; null when unknown. */
  missingSlides: number | null;
  /** In progress only: quiz slides not submitted yet; null when unknown. */
  missingQuizzes: number | null;
  /** Attempts so far (1 = never restarted). */
  attemptCount: number;
  /** Every tracked attempt, oldest first (empty when not tracked). */
  attempts: CourseAttemptRow[];
  /** The trainer may restart it: current attempt finished, tracked automatically. */
  canRestart: boolean;
}

export interface LearnerReport {
  id: string;
  name: string;
  batchLabel: string | null;
  revoked: boolean;
  /** ISO timestamp of account creation. */
  createdAt: string;
  scope: LearnerScope;
  /** Assigned-course count, or the whole library's size when unrestricted. */
  courseCount: number;
  completedCount: number;
  /** 0-100, rounded; null when there is nothing to measure against. */
  completionPercent: number | null;
  /** Active time summed over every in-scope course; null when nothing was tracked. */
  totalActiveSeconds: number | null;
  /** By total: points earned across all scored courses / points available, as a %. */
  averageScorePercent: number | null;
  courses: LearnerCourseStatus[];
}

export interface DashboardSummary {
  generatedAt: string;
  totalCourses: number;
  courses: ReportCourse[];
  learners: LearnerReport[];
}

export interface BatchGroup {
  /** null = the "Ungrouped" bucket. */
  label: string | null;
  learners: LearnerReport[];
  memberCount: number;
  assignedCount: number;
  unrestrictedCount: number;
  /** Mean completion % across assigned-scope learners only; null if none. */
  averageCompletionPercent: number | null;
  /** Mean of the learners' total active time (learners with tracked time only). */
  averageTotalSeconds: number | null;
  /** Mean of the learners' average score %. */
  averageScorePercent: number | null;
}

export interface LearnerInput {
  id: string;
  name: string;
  batchLabel: string | null;
  createdAt: Date;
  revokedAt: Date | null;
}

export interface BuildSummaryInput {
  courses: ReportCourse[];
  learners: LearnerInput[];
  /** accountId -> assigned stage ids (absent/empty = unrestricted). */
  assignments: Map<string, string[]>;
  /** accountId -> (stageId -> completedAt). */
  completions: Map<string, Map<string, Date>>;
  /** accountId -> (stageId -> automatic progress). */
  progress?: Map<string, Map<string, CourseProgressSummary>>;
  /** accountId -> stage ids whose completion was recorded by hand. */
  manualCompletions?: Map<string, Set<string>>;
  /** stageId -> the course's current scenes (id + type), in play order. */
  courseScenes?: Map<string, ReportScene[]>;
  /** accountId -> (stageId -> earlier finished attempts, oldest first). */
  pastAttempts?: Map<string, Map<string, PastAttemptSummary[]>>;
  now?: Date;
}

/** Rounded mean of the non-null values; null when there are none. */
export function meanOf(values: (number | null)[]): number | null {
  const present = values.filter((v): v is number => v !== null);
  if (present.length === 0) return null;
  return Math.round(present.reduce((sum, v) => sum + v, 0) / present.length);
}

function percent(done: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((done / total) * 100);
}

export function buildLearnerReport(
  learner: LearnerInput,
  courses: ReportCourse[],
  assignedIds: string[] | undefined,
  completedAt: Map<string, Date> | undefined,
  progress?: Map<string, CourseProgressSummary>,
  manualIds?: Set<string>,
  courseScenes?: Map<string, ReportScene[]>,
  pastAttempts?: Map<string, PastAttemptSummary[]>,
): LearnerReport {
  const unrestricted = !assignedIds || assignedIds.length === 0;
  const assignedSet = new Set(assignedIds ?? []);
  const inScope = unrestricted ? courses : courses.filter((c) => assignedSet.has(c.id));

  const statuses: LearnerCourseStatus[] = inScope.map((course) => {
    const at = completedAt?.get(course.id) ?? null;
    const tracked = progress?.get(course.id);
    const past = pastAttempts?.get(course.id) ?? [];
    const restarted = past.length > 0 && !!tracked && (tracked.attempt ?? 1) > 1;
    // A manual completion with no automatic finish has no duration/score to show.
    const manual =
      at !== null && (manualIds?.has(course.id) ?? false) && !tracked?.completedAt && !restarted;
    // After a restart the course still counts as completed (it was finished
    // once), but its status follows the attempt in progress.
    const status: CourseStatus = restarted
      ? tracked?.completedAt
        ? 'completed'
        : 'in_progress'
      : at !== null
        ? 'completed'
        : tracked
          ? 'in_progress'
          : 'not_started';
    const scenes = courseScenes?.get(course.id);
    const currentPoints =
      tracked && !manual
        ? courseScorePoints(
            tracked,
            scenes,
            status === 'in_progress' &&
              reachedLastSlide({
                slideReached: tracked.slideReached,
                totalSlides: scenes?.length ?? tracked.totalSlides,
              }),
          )
        : null;
    // The course score (and the averages built on it) is the FIRST attempt's.
    const first: PastAttemptSummary | undefined = past[0];
    const points = restarted
      ? first && first.quizTotal > 0
        ? { earned: first.quizEarned, total: first.quizTotal }
        : null
      : currentPoints;
    const attempts: CourseAttemptRow[] = [];
    if (tracked && !manual) {
      if (restarted) {
        for (const a of past) {
          attempts.push({
            attempt: a.attempt,
            startedAt: a.startedAt.toISOString(),
            completedAt: a.completedAt ? a.completedAt.toISOString() : null,
            status: 'completed',
            activeSeconds: a.activeSeconds,
            scorePercent: pointsPercent(
              a.quizTotal > 0 ? { earned: a.quizEarned, total: a.quizTotal } : null,
            ),
            slideReached: null,
            totalSlides: null,
          });
        }
      }
      attempts.push({
        attempt: restarted ? (tracked.attempt ?? 1) : 1,
        startedAt: tracked.startedAt ? tracked.startedAt.toISOString() : null,
        completedAt: tracked.completedAt ? tracked.completedAt.toISOString() : null,
        status: tracked.completedAt ? 'completed' : 'in_progress',
        activeSeconds: tracked.activeSeconds,
        scorePercent: pointsPercent(currentPoints),
        slideReached: tracked.slideReached,
        totalSlides: scenes?.length ?? tracked.totalSlides,
      });
    }
    const latestCompletion = restarted
      ? (tracked?.completedAt ?? past[past.length - 1]?.completedAt ?? at)
      : at;
    let missingSlides: number | null = null;
    let missingQuizzes: number | null = null;
    if (status === 'in_progress' && tracked && scenes && tracked.viewedSceneIds) {
      const viewed = new Set(tracked.viewedSceneIds);
      const submitted = new Set(tracked.submittedQuizIds ?? []);
      missingSlides = scenes.filter((sc) => !viewed.has(sc.id)).length;
      missingQuizzes = scenes.filter((sc) => sc.type === 'quiz' && !submitted.has(sc.id)).length;
    }
    return {
      stageId: course.id,
      name: course.name,
      folderName: course.folderName ?? null,
      // The course row shows when the learner first started it.
      startedAt:
        restarted && first
          ? first.startedAt.toISOString()
          : tracked?.startedAt
            ? tracked.startedAt.toISOString()
            : null,
      completed: at !== null || restarted,
      completedAt: latestCompletion ? latestCompletion.toISOString() : null,
      status,
      manual,
      slideReached: tracked && !manual ? tracked.slideReached : null,
      totalSlides: tracked && !manual ? (scenes?.length ?? tracked.totalSlides) : null,
      // Time from all attempts adds up.
      activeSeconds:
        tracked && !manual
          ? tracked.activeSeconds +
            (restarted ? past.reduce((sum, a) => sum + a.activeSeconds, 0) : 0)
          : null,
      scorePercent: pointsPercent(points),
      scoreEarned: points?.earned ?? null,
      scoreTotal: points?.total ?? null,
      missingSlides,
      missingQuizzes,
      attemptCount: attempts.length > 0 ? attempts[attempts.length - 1].attempt : 1,
      attempts,
      // Any completed course (as shown) can be restarted, except a redo still in progress.
      canRestart: restarted ? !!tracked?.completedAt : at !== null || !!tracked?.completedAt,
    };
  });
  const completedCount = statuses.filter((s) => s.completed).length;
  const tracked = statuses.filter((s) => s.activeSeconds !== null);

  return {
    id: learner.id,
    name: learner.name,
    batchLabel: learner.batchLabel,
    revoked: learner.revokedAt !== null,
    createdAt: learner.createdAt.toISOString(),
    scope: unrestricted ? 'unrestricted' : 'assigned',
    courseCount: statuses.length,
    completedCount,
    completionPercent: percent(completedCount, statuses.length),
    totalActiveSeconds:
      tracked.length === 0 ? null : tracked.reduce((sum, s) => sum + (s.activeSeconds ?? 0), 0),
    // By total: all points earned across the learner's courses / all points available.
    averageScorePercent: pointsPercent(
      statuses.reduce<{ earned: number; total: number } | null>(
        (acc, s) =>
          s.scoreTotal
            ? {
                earned: (acc?.earned ?? 0) + (s.scoreEarned ?? 0),
                total: (acc?.total ?? 0) + s.scoreTotal,
              }
            : acc,
        null,
      ),
    ),
    courses: statuses,
  };
}

const byText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Report order: by folder name with numbers in order ("Day 1", "Day 2" ...
 * "Day 10"), courses in no folder last; inside a folder, by course name.
 */
export function compareReportCourses(
  a: Pick<ReportCourse, 'name' | 'folderName'>,
  b: Pick<ReportCourse, 'name' | 'folderName'>,
): number {
  const fa = a.folderName ?? null;
  const fb = b.folderName ?? null;
  if (fa !== fb) {
    if (fa === null) return 1;
    if (fb === null) return -1;
    const diff = byText(fa, fb);
    if (diff !== 0) return diff;
  }
  return byText(a.name, b.name);
}

export interface FolderSection {
  /** null = courses in no folder ("Other"). */
  folderName: string | null;
  courses: LearnerCourseStatus[];
  courseCount: number;
  completedCount: number;
  /** By total, same rule as the course score: points earned / available; null when unscored. */
  scorePercent: number | null;
}

/** A learner's courses split into folder sections, in report order. */
export function groupCoursesByFolder(courses: LearnerCourseStatus[]): FolderSection[] {
  const sections: FolderSection[] = [];
  for (const course of [...courses].sort(compareReportCourses)) {
    let section = sections[sections.length - 1];
    if (!section || section.folderName !== course.folderName) {
      section = {
        folderName: course.folderName,
        courses: [],
        courseCount: 0,
        completedCount: 0,
        scorePercent: null,
      };
      sections.push(section);
    }
    section.courses.push(course);
  }
  for (const section of sections) {
    section.courseCount = section.courses.length;
    section.completedCount = section.courses.filter((c) => c.completed).length;
    let earned = 0;
    let total = 0;
    for (const c of section.courses) {
      if (c.scoreTotal) {
        earned += c.scoreEarned ?? 0;
        total += c.scoreTotal;
      }
    }
    section.scorePercent = pointsPercent(total > 0 ? { earned, total } : null);
  }
  return sections;
}

/** "21 Dec 2026, 13:05" in GMT+8 (the team's time zone); null stays null. */
export function formatDateTimeGmt8(iso: string | null): string | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  const d = new Date(time + 8 * 3600 * 1000);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "2026-12-21 13:05" in GMT+8, for the CSV (sorts and reads well in Excel). */
export function csvDateTimeGmt8(iso: string | null): string | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  return new Date(time + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

export function buildDashboardSummary(input: BuildSummaryInput): DashboardSummary {
  const courses = [...input.courses].sort(compareReportCourses);
  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    totalCourses: courses.length,
    courses,
    learners: input.learners.map((learner) =>
      buildLearnerReport(
        learner,
        courses,
        input.assignments.get(learner.id),
        input.completions.get(learner.id),
        input.progress?.get(learner.id),
        input.manualCompletions?.get(learner.id),
        input.courseScenes,
        input.pastAttempts?.get(learner.id),
      ),
    ),
  };
}

const byName = (a: LearnerReport, b: LearnerReport) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Keep only the selected learners (by id), dropping batches left empty.
 * Batch-level averages are recomputed for what remains. An empty selection
 * means "everything".
 */
export function filterGroupsBySelection(
  groups: BatchGroup[],
  selectedIds: ReadonlySet<string>,
): BatchGroup[] {
  if (selectedIds.size === 0) return groups;
  const kept = groups.flatMap((g) => g.learners.filter((l) => selectedIds.has(l.id)));
  return groupLearnersByBatch(kept);
}

/**
 * Group learners into batches. Labelled batches come first, newest cohort
 * first (by the most recently created member), then "Ungrouped" last.
 * Labels are matched exactly -- they are free text, so "Sept A" and
 * "sept a" are two different batches (fixable via the Accounts screen).
 */
export function groupLearnersByBatch(learners: LearnerReport[]): BatchGroup[] {
  const groups = new Map<string | null, LearnerReport[]>();
  for (const learner of learners) {
    const key = learner.batchLabel ?? null;
    const list = groups.get(key) ?? [];
    list.push(learner);
    groups.set(key, list);
  }

  const result: BatchGroup[] = [];
  for (const [label, members] of groups) {
    const assigned = members.filter((m) => m.scope === 'assigned');
    const measurable = assigned.filter((m) => m.completionPercent !== null);
    result.push({
      label,
      learners: [...members].sort(byName),
      memberCount: members.length,
      assignedCount: assigned.length,
      unrestrictedCount: members.length - assigned.length,
      averageCompletionPercent:
        measurable.length === 0
          ? null
          : Math.round(
              measurable.reduce((sum, m) => sum + (m.completionPercent ?? 0), 0) /
                measurable.length,
            ),
      averageTotalSeconds: meanOf(members.map((m) => m.totalActiveSeconds)),
      averageScorePercent: meanOf(members.map((m) => m.averageScorePercent)),
    });
  }

  const newest = (g: BatchGroup) =>
    g.learners.reduce((max, m) => (m.createdAt > max ? m.createdAt : max), '');
  return result.sort((a, b) => {
    if (a.label === null) return 1;
    if (b.label === null) return -1;
    const diff = newest(b).localeCompare(newest(a));
    return diff !== 0 ? diff : a.label.localeCompare(b.label);
  });
}

/** Front-page admin strip: the three at-a-glance numbers. */
export interface StripStats {
  activeLearners: number;
  totalCourses: number;
  /** Mean completion % across active learners with assigned courses; null if none. */
  averageCompletion: number | null;
}

export function summarizeForStrip(summary: DashboardSummary): StripStats {
  const active = summary.learners.filter((l) => !l.revoked);
  const measurable = active.filter((l) => l.scope === 'assigned' && l.completionPercent !== null);
  return {
    activeLearners: active.length,
    totalCourses: summary.totalCourses,
    averageCompletion:
      measurable.length === 0
        ? null
        : Math.round(
            measurable.reduce((sum, l) => sum + (l.completionPercent ?? 0), 0) / measurable.length,
          ),
  };
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

/**
 * Quote a CSV cell (RFC 4180) and neutralize spreadsheet formula injection:
 * a free-text value starting with = + - @ (or tab/CR) would otherwise be
 * executed as a formula when the file is opened in Excel/Sheets.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** "1 h 05 min", "42 min", "< 1 min"; null stays null. */
export function formatDuration(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return '< 1 min';
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return `${hours} h ${String(minutes).padStart(2, '0')} min`;
}

export interface CsvLabels {
  ungrouped: string;
  active: string;
  revoked: string;
  assigned: string;
  unrestricted: string;
  notStarted: string;
  /** Used when the furthest slide is unknown. */
  inProgress: string;
  completed: string;
  /** Appended to "Completed" for manual completions, e.g. "(manual)". */
  manual: string;
  /** Word before "x / N", e.g. "Slide". */
  slide: string;
  /** "{n}" is replaced with the count. */
  missingQuizzes: string;
  /** "{n}" is replaced with the count. */
  missingSlides: string;
  /** Day (folder) column for courses in no folder. */
  noFolder: string;
  /** "{n}" is the attempt number, e.g. "In progress (attempt {n})". */
  inProgressAttempt: string;
}

export const DEFAULT_CSV_LABELS: CsvLabels = {
  ungrouped: 'Ungrouped',
  active: 'Active',
  revoked: 'Revoked',
  assigned: 'Assigned',
  unrestricted: 'Unrestricted (whole library)',
  notStarted: 'Not started',
  inProgress: 'In progress',
  completed: 'Completed',
  manual: '(manual)',
  slide: 'Slide',
  missingQuizzes: '{n} quiz(zes) not submitted',
  missingSlides: '{n} slide(s) not viewed',
  noFolder: 'Other',
  inProgressAttempt: 'In progress (attempt {n})',
};

/** True when the learner's furthest slide is the course's last slide. */
export function reachedLastSlide(
  course: Pick<LearnerCourseStatus, 'slideReached' | 'totalSlides'>,
): boolean {
  return !!course.slideReached && !!course.totalSlides && course.slideReached >= course.totalSlides;
}

/** What an in-progress course still lacks, e.g. "1 quiz(zes) not submitted"; '' when nothing/unknown. */
export function missingText(
  course: Pick<LearnerCourseStatus, 'missingSlides' | 'missingQuizzes'>,
  labels: Pick<CsvLabels, 'missingQuizzes' | 'missingSlides'>,
): string {
  const parts: string[] = [];
  if (course.missingQuizzes) {
    parts.push(labels.missingQuizzes.replace('{n}', String(course.missingQuizzes)));
  }
  if (course.missingSlides) {
    parts.push(labels.missingSlides.replace('{n}', String(course.missingSlides)));
  }
  return parts.join(', ');
}

/** Status text shared by the CSV and (via its labels) the on-screen report. */
export function courseStatusText(
  course: LearnerCourseStatus,
  labels: Pick<
    CsvLabels,
    | 'notStarted'
    | 'inProgress'
    | 'completed'
    | 'manual'
    | 'slide'
    | 'missingQuizzes'
    | 'missingSlides'
    | 'inProgressAttempt'
  >,
): string {
  if (course.status === 'completed') {
    return course.manual ? `${labels.completed} ${labels.manual}` : labels.completed;
  }
  if (course.status === 'not_started') return labels.notStarted;
  const slideText =
    course.slideReached && course.totalSlides
      ? `${labels.slide} ${course.slideReached} / ${course.totalSlides}`
      : labels.inProgress;
  const base =
    course.attemptCount > 1
      ? `${labels.inProgressAttempt.replace('{n}', String(course.attemptCount))} · ${slideText}`
      : slideText;
  // Only explain what is missing once the learner has reached the last slide --
  // before that, "Slide x / N" already says the course is unfinished.
  const missing = reachedLastSlide(course) ? missingText(course, labels) : '';
  return missing ? `${base} · ${missing}` : base;
}

export const CSV_HEADER = [
  'Batch',
  'Learner',
  'Account status',
  'Scope',
  'Learner courses',
  'Learner completed',
  'Learner completion %',
  'Learner total time',
  'Learner avg score %',
  'Day (folder)',
  'Course',
  'Attempt',
  'Started (GMT+8)',
  'Status',
  'Duration',
  'Score %',
  'Completed on',
];

/**
 * One row per learner x in-scope course (a learner with no courses in scope
 * still gets one row with the course columns blank), grouped the same way
 * as the on-screen report. Starts with a UTF-8 BOM so Excel reads non-ASCII
 * names correctly.
 */
export function buildDashboardCsv(
  groups: BatchGroup[],
  labels: CsvLabels = DEFAULT_CSV_LABELS,
): string {
  const lines: string[] = [CSV_HEADER.map(csvCell).join(',')];
  for (const group of groups) {
    for (const learner of group.learners) {
      const base = [
        group.label ?? labels.ungrouped,
        learner.name,
        learner.revoked ? labels.revoked : labels.active,
        learner.scope === 'assigned' ? labels.assigned : labels.unrestricted,
        learner.courseCount,
        learner.completedCount,
        learner.completionPercent,
        formatDuration(learner.totalActiveSeconds),
        learner.averageScorePercent,
      ];
      if (learner.courses.length === 0) {
        lines.push(
          [...base, null, null, null, null, null, null, null, null].map(csvCell).join(','),
        );
        continue;
      }
      for (const course of [...learner.courses].sort(compareReportCourses)) {
        if (course.attemptCount <= 1) {
          lines.push(
            [
              ...base,
              course.folderName ?? labels.noFolder,
              course.name,
              1,
              csvDateTimeGmt8(course.startedAt),
              courseStatusText(course, labels),
              formatDuration(course.activeSeconds),
              course.scorePercent,
              course.completedAt ? course.completedAt.slice(0, 10) : null,
            ]
              .map(csvCell)
              .join(','),
          );
          continue;
        }
        // Restarted course: one row per attempt, each with its own numbers.
        for (const attempt of course.attempts) {
          const status =
            attempt.status === 'completed'
              ? labels.completed
              : attempt.slideReached && attempt.totalSlides
                ? `${labels.slide} ${attempt.slideReached} / ${attempt.totalSlides}`
                : labels.inProgress;
          lines.push(
            [
              ...base,
              course.folderName ?? labels.noFolder,
              course.name,
              attempt.attempt,
              csvDateTimeGmt8(attempt.startedAt),
              status,
              formatDuration(attempt.activeSeconds),
              attempt.scorePercent,
              attempt.completedAt ? attempt.completedAt.slice(0, 10) : null,
            ]
              .map(csvCell)
              .join(','),
          );
        }
      }
    }
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
