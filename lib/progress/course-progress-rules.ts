/**
 * Pure rules for automatic course progress tracking -- shared by the
 * progress API routes (deciding when a course is complete) and the admin
 * report (showing "Slide x / N" and the score). No I/O, client-safe.
 *
 * Rules agreed with the training team:
 * - A course is complete when every scene (slide, game, quiz...) has been
 *   viewed AND every quiz scene has been submitted at least once.
 * - The score only counts each quiz's FIRST submission; retries never change it.
 * - Duration is active time only, reported by the browser in small heartbeats
 *   that the server caps, so a stuck tab can't add hours.
 */

export interface ProgressScene {
  id: string;
  /** Scene type from the stored scene JSON: 'slide' | 'quiz' | 'interactive' | ... */
  type: string | null;
}

export interface QuizScore {
  earned: number;
  total: number;
  /** ISO timestamp of the first submission. */
  submittedAt: string;
}

/** Longest active-time slice the server accepts from one heartbeat. */
export const MAX_ACTIVE_SECONDS_PER_REPORT = 120;

/** Clamp a client-reported active-time slice to a sane whole number of seconds. */
export function clampActiveSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.round(value), MAX_ACTIVE_SECONDS_PER_REPORT);
}

export function isQuizScene(scene: ProgressScene): boolean {
  return scene.type === 'quiz';
}

/** Every scene viewed and every quiz submitted. A course with no scenes never completes. */
export function isCourseComplete(
  scenes: ProgressScene[],
  viewedSceneIds: readonly string[],
  quizScores: Record<string, QuizScore>,
): boolean {
  if (scenes.length === 0) return false;
  const viewed = new Set(viewedSceneIds);
  return scenes.every(
    (scene) => viewed.has(scene.id) && (!isQuizScene(scene) || scene.id in quizScores),
  );
}

/** 1-based position of the furthest scene the learner has opened; 0 when none. */
export function furthestSlide(scenes: ProgressScene[], viewedSceneIds: readonly string[]): number {
  const viewed = new Set(viewedSceneIds);
  let furthest = 0;
  scenes.forEach((scene, index) => {
    if (viewed.has(scene.id)) furthest = index + 1;
  });
  return furthest;
}

/** What a learner sees on a course card in their own library. */
export type LearnerCourseState = 'not_started' | 'in_progress' | 'completed';

export interface LearnerCourseStatus {
  state: LearnerCourseState;
  /** 1-based furthest slide reached (0 when none of the current slides were opened). */
  slide: number;
  totalSlides: number;
  /** Quizzes the learner has already passed by without submitting. */
  quizzesToSubmit: number;
  /** 1, or 2+ when a trainer restarted the course. */
  attempt: number;
}

/**
 * A learner's own status for one course, from the same data as Reports:
 * completed (automatically or by an admin), in progress, or not started.
 */
export function learnerCourseStatus(
  scenes: ProgressScene[],
  progress: {
    viewedSceneIds: readonly string[];
    quizScores: Record<string, QuizScore>;
    completed: boolean;
    attempt?: number;
  } | null,
): LearnerCourseStatus {
  const totalSlides = scenes.length;
  const attempt = progress?.attempt ?? 1;
  if (progress?.completed) {
    return { state: 'completed', slide: totalSlides, totalSlides, quizzesToSubmit: 0, attempt };
  }
  if (!progress) {
    return { state: 'not_started', slide: 0, totalSlides, quizzesToSubmit: 0, attempt };
  }
  const slide = furthestSlide(scenes, progress.viewedSceneIds);
  const quizzesToSubmit = scenes
    .slice(0, slide)
    .filter((scene) => isQuizScene(scene) && !(scene.id in progress.quizScores)).length;
  return { state: 'in_progress', slide, totalSlides, quizzesToSubmit, attempt };
}

/**
 * First-attempt score as a 0-100 percentage: points earned across every
 * submitted quiz divided by those quizzes' total points. null when no quiz
 * has been submitted (or the quizzes carry no points).
 */
export function scorePercent(quizScores: Record<string, QuizScore>): number | null {
  let earned = 0;
  let total = 0;
  for (const score of Object.values(quizScores)) {
    earned += score.earned;
    total += score.total;
  }
  if (total <= 0) return null;
  return Math.round((earned / total) * 100);
}

/** Validate a quiz result posted by the browser. */
export function parseQuizScore(
  earned: unknown,
  total: unknown,
): { earned: number; total: number } | null {
  if (typeof earned !== 'number' || typeof total !== 'number') return null;
  if (!Number.isFinite(earned) || !Number.isFinite(total)) return null;
  if (total <= 0 || total > 10_000 || earned < 0 || earned > total) return null;
  return { earned, total };
}
