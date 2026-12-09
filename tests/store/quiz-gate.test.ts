import { afterEach, describe, expect, it } from 'vitest';

import { useAccessRoleStore } from '@/lib/store/access-role';
import { findBlockingQuiz, gateSceneChange, useQuizGateStore } from '@/lib/store/quiz-gate';

const scenes = [
  { id: 's1', type: 'slide' },
  { id: 'q1', type: 'quiz' },
  { id: 's2', type: 'interactive' },
  { id: 'q2', type: 'quiz' },
  { id: 's3', type: 'slide' },
];

describe('findBlockingQuiz', () => {
  it('blocks moving forward past an unsubmitted quiz', () => {
    expect(findBlockingQuiz(scenes, 'q1', 's2', new Set())).toBe('q1');
    expect(findBlockingQuiz(scenes, 's1', 's3', new Set())).toBe('q1'); // jump via slide list
    expect(findBlockingQuiz(scenes, 's2', 's3', new Set(['q1']))).toBe('q2');
  });

  it('allows reaching a quiz, going back, and moving on once submitted', () => {
    expect(findBlockingQuiz(scenes, 's1', 'q1', new Set())).toBeNull(); // onto the quiz itself
    expect(findBlockingQuiz(scenes, 'q2', 's1', new Set())).toBeNull(); // backwards
    expect(findBlockingQuiz(scenes, 'q1', 's3', new Set(['q1', 'q2']))).toBeNull();
  });

  it('treats a target outside the scene list as the end of the course', () => {
    expect(findBlockingQuiz(scenes, 's3', '__pending__', new Set(['q1']))).toBe('q2');
  });

  it('never blocks interactive (game) slides', () => {
    expect(findBlockingQuiz(scenes, 's2', 'q2', new Set(['q1']))).toBeNull();
  });
});

describe('gateSceneChange', () => {
  afterEach(() => {
    useAccessRoleStore.getState().setSession({ role: null });
    useQuizGateStore.getState().reset();
  });

  it('redirects learners to the blocking quiz', () => {
    useAccessRoleStore.getState().setSession({ role: 'learner' });
    useQuizGateStore.getState().setSubmitted('c1', []);
    expect(gateSceneChange('c1', scenes, 'q1', 's2')).toBe('q1');
    useQuizGateStore.getState().markSubmitted('c1', 'q1');
    expect(gateSceneChange('c1', scenes, 'q1', 's2')).toBe('s2');
  });

  it('never gates admins, or learners before their submitted list has loaded', () => {
    useAccessRoleStore.getState().setSession({ role: 'admin' });
    useQuizGateStore.getState().setSubmitted('c1', []);
    expect(gateSceneChange('c1', scenes, 'q1', 's3')).toBe('s3');

    useAccessRoleStore.getState().setSession({ role: 'learner' });
    useQuizGateStore.getState().reset();
    expect(gateSceneChange('c1', scenes, 'q1', 's3')).toBe('s3');
  });
});

describe('completed course', () => {
  afterEach(() => {
    useQuizGateStore.getState().reset();
    useAccessRoleStore.getState().setSession({ role: null });
  });

  it('lets a learner jump anywhere once the course is completed', () => {
    useAccessRoleStore.getState().setSession({ role: 'learner' });
    useQuizGateStore.getState().setSubmitted('stage-1', [], true);
    expect(gateSceneChange('stage-1', scenes, 's1', 's3')).toBe('s3');
  });

  it('unlocks as soon as the course is marked completed', () => {
    useAccessRoleStore.getState().setSession({ role: 'learner' });
    useQuizGateStore.getState().setSubmitted('stage-1', []);
    expect(gateSceneChange('stage-1', scenes, 's1', 's3')).toBe('q1');
    useQuizGateStore.getState().markCompleted('stage-1');
    expect(gateSceneChange('stage-1', scenes, 's1', 's3')).toBe('s3');
  });
});
