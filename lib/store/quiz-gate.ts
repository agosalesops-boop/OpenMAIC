'use client';

/**
 * Compulsory quizzes: a learner cannot move forward past a quiz slide they
 * have not submitted (any score unlocks it). Going back is always allowed.
 * Slides unlock as the learner goes: they can jump to any slide up to the
 * furthest one they have reached, plus the next one (no skipping ahead the
 * first time). Once the course is completed (automatically or marked by an
 * admin) there is no lock at all, so a learner re-opening it can jump to any
 * slide.
 * Admins are never gated. While the learner's submitted list is still
 * loading (or failed to load), nothing is blocked -- the gate fails open so a
 * network hiccup never traps a learner.
 *
 * The rule itself (`findBlockingQuiz`) is pure so it can be unit-tested; the
 * store only remembers which quizzes the signed-in learner has submitted in
 * the course currently open.
 */
import { create } from 'zustand';
import { useAccessRoleStore } from '@/lib/store/access-role';

/** Fired on `window` when a learner tries to move past an unsubmitted quiz. */
export const QUIZ_LOCKED_EVENT = 'openmaic:quiz-locked';
/** Fired on `window` when a learner tries to jump to a slide not reached yet. */
export const SCENE_LOCKED_EVENT = 'openmaic:scene-locked';

interface QuizGateState {
  stageId: string | null;
  /** null = not loaded yet: do not block. */
  submitted: ReadonlySet<string> | null;
  /** The learner has completed this course: nothing is locked. */
  completed: boolean;
  /** Scenes the learner has opened; null = unknown, so only quizzes lock. */
  viewed: ReadonlySet<string> | null;
  setSubmitted: (
    stageId: string,
    sceneIds: string[],
    completed?: boolean,
    viewedSceneIds?: string[],
  ) => void;
  markSubmitted: (stageId: string, sceneId: string) => void;
  markViewed: (stageId: string, sceneId: string) => void;
  markCompleted: (stageId: string) => void;
  reset: () => void;
}

export const useQuizGateStore = create<QuizGateState>((set, get) => ({
  stageId: null,
  submitted: null,
  completed: false,
  viewed: null,
  setSubmitted: (stageId, sceneIds, completed = false, viewedSceneIds) =>
    set({
      stageId,
      submitted: new Set(sceneIds),
      completed,
      viewed: viewedSceneIds ? new Set(viewedSceneIds) : null,
    }),
  markSubmitted: (stageId, sceneId) => {
    const state = get();
    if (state.stageId !== stageId || state.submitted === null) return;
    const next = new Set(state.submitted);
    next.add(sceneId);
    set({ submitted: next });
  },
  markViewed: (stageId, sceneId) => {
    const state = get();
    if (state.stageId !== stageId || state.viewed === null || state.viewed.has(sceneId)) return;
    const next = new Set(state.viewed);
    next.add(sceneId);
    set({ viewed: next });
  },
  markCompleted: (stageId) => {
    if (get().stageId === stageId) set({ completed: true });
  },
  reset: () => set({ stageId: null, submitted: null, completed: false, viewed: null }),
}));

/**
 * The quiz that must be submitted before `targetId` can be shown, or null
 * when the move is allowed. Only moves FORWARD are checked: the first quiz
 * scene before the target that has not been submitted blocks it. A target
 * that is not a scene id (e.g. the end-of-course page) counts as "after the
 * last scene".
 */
export function findBlockingQuiz(
  scenes: readonly { id: string; type: string }[],
  currentId: string | null,
  targetId: string,
  submitted: ReadonlySet<string>,
): string | null {
  const currentIndex = currentId ? scenes.findIndex((s) => s.id === currentId) : -1;
  const found = scenes.findIndex((s) => s.id === targetId);
  const targetIndex = found === -1 ? scenes.length : found;
  if (targetIndex <= currentIndex) return null; // going back or staying
  for (let i = 0; i < targetIndex; i++) {
    const scene = scenes[i];
    if (scene.type === 'quiz' && !submitted.has(scene.id)) return scene.id;
  }
  return null;
}

/**
 * Highest scene index the learner may open: the furthest scene they have
 * viewed (or the one on screen), plus one.
 */
export function reachableIndex(
  scenes: readonly { id: string }[],
  currentId: string | null,
  viewed: ReadonlySet<string>,
): number {
  let furthest = currentId ? scenes.findIndex((s) => s.id === currentId) : -1;
  scenes.forEach((scene, index) => {
    if (viewed.has(scene.id) && index > furthest) furthest = index;
  });
  return furthest + 1;
}

/** Whether `targetId` is within reach (a target outside the list = end of course). */
export function isWithinReach(
  scenes: readonly { id: string }[],
  currentId: string | null,
  targetId: string,
  viewed: ReadonlySet<string>,
): boolean {
  const found = scenes.findIndex((s) => s.id === targetId);
  const targetIndex = found === -1 ? scenes.length : found;
  return targetIndex <= reachableIndex(scenes, currentId, viewed);
}

export type SceneAccess = 'done' | 'open' | 'locked';

/**
 * How each scene shows in a learner's slide list: done (viewed, and for a
 * quiz submitted), open (can be opened now) or locked.
 */
export function sceneAccessList(
  scenes: readonly { id: string; type: string }[],
  currentId: string | null,
  state: {
    submitted: ReadonlySet<string> | null;
    viewed: ReadonlySet<string> | null;
    completed: boolean;
  },
): SceneAccess[] {
  const { submitted, viewed, completed } = state;
  const isDone = (scene: { id: string; type: string }) =>
    !!viewed?.has(scene.id) && (scene.type !== 'quiz' || !!submitted?.has(scene.id));
  if (completed || submitted === null || viewed === null) {
    return scenes.map((scene) => (completed || isDone(scene) ? 'done' : 'open'));
  }
  const reach = reachableIndex(scenes, currentId, viewed);
  let quizBlocked = false;
  return scenes.map((scene, index) => {
    const access: SceneAccess =
      quizBlocked || index > reach ? 'locked' : isDone(scene) ? 'done' : 'open';
    if (scene.type === 'quiz' && !submitted.has(scene.id)) quizBlocked = true;
    return access;
  });
}

/**
 * Where a scene change should really go for the signed-in user (learners
 * only): the target itself, the quiz that blocks it, or -- for a slide not
 * reached yet -- the current scene (no move). Announces the block via
 * QUIZ_LOCKED_EVENT / SCENE_LOCKED_EVENT so the classroom can show a message.
 */
export function gateSceneChange(
  stageId: string | undefined,
  scenes: readonly { id: string; type: string }[],
  currentId: string | null,
  targetId: string | null,
): string | null {
  if (!targetId || !stageId) return targetId;
  if (useAccessRoleStore.getState().role !== 'learner') return targetId;
  const { stageId: gateStage, submitted, completed, viewed } = useQuizGateStore.getState();
  if (gateStage !== stageId || submitted === null || completed) return targetId;
  const blocking = findBlockingQuiz(scenes, currentId, targetId, submitted);
  if (blocking) {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(QUIZ_LOCKED_EVENT));
    return blocking;
  }
  if (viewed !== null && !isWithinReach(scenes, currentId, targetId, viewed)) {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SCENE_LOCKED_EVENT));
    return currentId;
  }
  return targetId;
}
