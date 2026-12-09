'use client';

/**
 * Compulsory quizzes: a learner cannot move forward past a quiz slide they
 * have not submitted (any score unlocks it). Going back is always allowed.
 * Once the course is completed (automatically or marked by an admin) there is
 * no lock at all, so a learner re-opening it can jump to any slide.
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

interface QuizGateState {
  stageId: string | null;
  /** null = not loaded yet: do not block. */
  submitted: ReadonlySet<string> | null;
  /** The learner has completed this course: nothing is locked. */
  completed: boolean;
  setSubmitted: (stageId: string, sceneIds: string[], completed?: boolean) => void;
  markSubmitted: (stageId: string, sceneId: string) => void;
  markCompleted: (stageId: string) => void;
  reset: () => void;
}

export const useQuizGateStore = create<QuizGateState>((set, get) => ({
  stageId: null,
  submitted: null,
  completed: false,
  setSubmitted: (stageId, sceneIds, completed = false) =>
    set({ stageId, submitted: new Set(sceneIds), completed }),
  markSubmitted: (stageId, sceneId) => {
    const state = get();
    if (state.stageId !== stageId || state.submitted === null) return;
    const next = new Set(state.submitted);
    next.add(sceneId);
    set({ submitted: next });
  },
  markCompleted: (stageId) => {
    if (get().stageId === stageId) set({ completed: true });
  },
  reset: () => set({ stageId: null, submitted: null, completed: false }),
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
 * Where a scene change should really go for the signed-in user: the target
 * itself, or the quiz that blocks it (learners only). Also announces the
 * block via QUIZ_LOCKED_EVENT so the classroom can show a message.
 */
export function gateSceneChange(
  stageId: string | undefined,
  scenes: readonly { id: string; type: string }[],
  currentId: string | null,
  targetId: string | null,
): string | null {
  if (!targetId || !stageId) return targetId;
  if (useAccessRoleStore.getState().role !== 'learner') return targetId;
  const { stageId: gateStage, submitted, completed } = useQuizGateStore.getState();
  if (gateStage !== stageId || submitted === null || completed) return targetId;
  const blocking = findBlockingQuiz(scenes, currentId, targetId, submitted);
  if (!blocking) return targetId;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(QUIZ_LOCKED_EVENT));
  return blocking;
}
