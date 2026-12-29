'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useStageStore } from '@/lib/store/stage';
import { QUIZ_LOCKED_EVENT, SCENE_LOCKED_EVENT, useQuizGateStore } from '@/lib/store/quiz-gate';
import { useAccessRoleStore } from '@/lib/store/access-role';
import { useSettingsStore } from '@/lib/store/settings';
import { useI18n } from '@/lib/hooks/use-i18n';
import { createLogger } from '@/lib/logger';

const log = createLogger('CourseProgress');

/** Fired on `window` when the server reports the course as completed. */
export const COURSE_COMPLETED_EVENT = 'openmaic:course-completed';

export interface CourseCompletedDetail {
  stageId: string;
}

/** Send active time to the server at least this often. */
const HEARTBEAT_MS = 30_000;
/** Check visibility / idleness this often while counting active time. */
const TICK_MS = 5_000;
/** No mouse, keyboard, touch or scroll for this long = idle; time stops counting. */
const IDLE_AFTER_MS = 5 * 60_000;

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];

function notifyCompleted(stageId: string) {
  // A completed course has no quiz lock (learner can jump to any slide).
  useQuizGateStore.getState().markCompleted(stageId);
  window.dispatchEvent(
    new CustomEvent<CourseCompletedDetail>(COURSE_COMPLETED_EVENT, { detail: { stageId } }),
  );
}

/**
 * Has the signed-in account submitted this quiz? null when unknown (no
 * account, network error) -- callers should then leave the quiz as it is.
 */
export async function hasSubmittedQuiz(stageId: string, sceneId: string): Promise<boolean | null> {
  try {
    const res = await fetch(
      `/api/stages/${encodeURIComponent(stageId)}/progress/quiz?sceneId=${encodeURIComponent(sceneId)}`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { submitted?: boolean };
    return typeof data.submitted === 'boolean' ? data.submitted : null;
  } catch {
    return null;
  }
}

/** POST a quiz's result for the signed-in account (first attempt is kept server-side). */
export async function reportQuizResult(
  stageId: string,
  sceneId: string,
  earned: number,
  total: number,
): Promise<void> {
  // Unlock navigation straight away: the learner has submitted this quiz.
  useQuizGateStore.getState().markSubmitted(stageId, sceneId);
  try {
    const res = await fetch(`/api/stages/${encodeURIComponent(stageId)}/progress/quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sceneId, earned, total }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { completed?: boolean };
    if (data.completed) notifyCompleted(stageId);
  } catch (error) {
    log.warn('Failed to report quiz result', error);
  }
}

/**
 * Invisible helper mounted in the classroom page. Tracks, for the signed-in
 * account:
 * - which scene is on screen (each new scene is reported straight away);
 * - active time: counted only while the tab is visible and the learner has
 *   interacted in the last 5 minutes, sent every 30 seconds and when the
 *   tab is hidden or closed.
 * The server decides when the course is complete and answers with
 * `completed`, which this component re-broadcasts as COURSE_COMPLETED_EVENT.
 */
interface TrackerState {
  pendingMs: number;
  lastActivity: number;
  lastTick: number;
  disabled: boolean;
}

/** Send the scene on screen (if any) plus active time collected so far. */
function sendProgress(
  stageId: string,
  state: TrackerState,
  sceneId: string | null,
  keepalive = false,
): void {
  if (state.disabled) return;
  const activeSeconds = Math.floor(state.pendingMs / 1000);
  if (!sceneId && activeSeconds <= 0) return;
  state.pendingMs -= activeSeconds * 1000;
  fetch(`/api/stages/${encodeURIComponent(stageId)}/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sceneId, activeSeconds }),
    keepalive,
  })
    .then(async (res) => {
      // 403 = no signed-in account (auth disabled): stop tracking quietly.
      if (res.status === 403) {
        state.disabled = true;
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { completed?: boolean };
      if (data.completed) notifyCompleted(stageId);
    })
    .catch((error: unknown) => log.warn('Failed to report progress', error));
}

/** Add the time since the last tick, if the learner counts as active. */
function tick(state: TrackerState): void {
  const now = Date.now();
  const active = document.visibilityState === 'visible' && now - state.lastActivity < IDLE_AFTER_MS;
  if (active) state.pendingMs += now - state.lastTick;
  state.lastTick = now;
}

/**
 * Invisible helper mounted in the classroom page. Tracks, for the signed-in
 * account:
 * - which scene is on screen (each new scene is reported straight away);
 * - active time: counted only while the tab is visible and the learner has
 *   interacted (or the course moved to a new scene) in the last 5 minutes,
 *   sent every 30 seconds and when the tab is hidden or closed.
 * The server decides when the course is complete and answers with
 * `completed`, which this component re-broadcasts as COURSE_COMPLETED_EVENT.
 */
export function CourseProgressTracker({ stageId }: { stageId: string }) {
  const { t } = useI18n();
  const currentSceneId = useStageStore((s) => s.currentSceneId);

  // Compulsory quizzes: load which quizzes this learner already submitted.
  // Until this resolves the gate stays open (never traps a learner).
  useEffect(() => {
    let cancelled = false;
    useQuizGateStore.getState().reset();
    fetch(`/api/stages/${encodeURIComponent(stageId)}/progress`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            submittedQuizIds?: string[];
            viewedSceneIds?: string[];
            completed?: boolean;
          } | null,
        ) => {
          if (!cancelled && data && Array.isArray(data.submittedQuizIds)) {
            const viewed = Array.isArray(data.viewedSceneIds) ? [...data.viewedSceneIds] : [];
            const stage = useStageStore.getState();
            const firstScene = stage.scenes[0]?.id ?? null;
            if (
              useAccessRoleStore.getState().role === 'learner' &&
              viewed.length === 0 &&
              data.completed !== true &&
              firstScene &&
              stage.currentSceneId !== firstScene
            ) {
              // Nothing reached yet (a new start, or a trainer restart): begin at
              // slide 1 rather than wherever the course was last left open.
              stage.setCurrentSceneId(firstScene);
            } else if (stage.currentSceneId) {
              // The scene already on screen counts as reached.
              viewed.push(stage.currentSceneId);
            }
            useQuizGateStore
              .getState()
              .setSubmitted(stageId, data.submittedQuizIds, data.completed === true, viewed);
          }
        },
      )
      .catch((error: unknown) => log.warn('Failed to load submitted quizzes', error));
    return () => {
      cancelled = true;
      useQuizGateStore.getState().reset();
    };
  }, [stageId]);

  // Tell the learner why the slide did not change.
  useEffect(() => {
    const onLocked = () => {
      toast.info(t('classroom.quizGate.locked'), { id: 'quiz-locked' });
    };
    const onSceneLocked = () => {
      toast.info(t('classroom.quizGate.notReached'), { id: 'quiz-locked' });
    };
    window.addEventListener(QUIZ_LOCKED_EVENT, onLocked);
    window.addEventListener(SCENE_LOCKED_EVENT, onSceneLocked);
    return () => {
      window.removeEventListener(QUIZ_LOCKED_EVENT, onLocked);
      window.removeEventListener(SCENE_LOCKED_EVENT, onSceneLocked);
    };
  }, [t]);

  // Learners and admins see the slide list open when they enter a course, so
  // they can jump between slides (learners also see their progress). They
  // can still collapse it.
  const signedIn = useAccessRoleStore((s) => s.role !== null);
  useEffect(() => {
    if (signedIn) useSettingsStore.getState().setSidebarCollapsed(false);
  }, [signedIn, stageId]);
  const stateRef = useRef<TrackerState>({
    pendingMs: 0,
    lastActivity: 0,
    lastTick: 0,
    disabled: false,
  });

  // Count active time; report on a heartbeat and when the tab goes away.
  useEffect(() => {
    const state = stateRef.current;
    state.lastTick = Date.now();
    state.lastActivity = Date.now();

    const onActivity = () => {
      state.lastActivity = Date.now();
    };
    const onVisibility = () => {
      tick(state);
      if (document.visibilityState === 'hidden') sendProgress(stageId, state, null, true);
      else state.lastActivity = Date.now();
    };
    const onPageHide = () => {
      tick(state);
      sendProgress(stageId, state, null, true);
    };

    const tickTimer = window.setInterval(() => tick(state), TICK_MS);
    const heartbeatTimer = window.setInterval(() => {
      tick(state);
      sendProgress(stageId, state, null);
    }, HEARTBEAT_MS);
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true, capture: true });
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.clearInterval(tickTimer);
      window.clearInterval(heartbeatTimer);
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity, { capture: true });
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      tick(state);
      sendProgress(stageId, state, null, true);
    };
  }, [stageId]);

  // Report each scene as soon as it is on screen.
  useEffect(() => {
    if (!currentSceneId) return;
    useQuizGateStore.getState().markViewed(stageId, currentSceneId);
    const state = stateRef.current;
    tick(state);
    state.lastActivity = Date.now();
    sendProgress(stageId, state, currentSceneId);
  }, [currentSceneId, stageId]);

  return null;
}
