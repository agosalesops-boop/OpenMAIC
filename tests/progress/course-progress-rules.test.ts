import { describe, expect, it } from 'vitest';

import {
  MAX_ACTIVE_SECONDS_PER_REPORT,
  clampActiveSeconds,
  furthestSlide,
  isCourseComplete,
  learnerCourseStatus,
  parseQuizScore,
  scorePercent,
  type ProgressScene,
} from '@/lib/progress/course-progress-rules';

const scenes: ProgressScene[] = [
  { id: 's1', type: 'slide' },
  { id: 'g1', type: 'interactive' },
  { id: 'q1', type: 'quiz' },
  { id: 's2', type: 'slide' },
];
const quiz = (earned: number, total: number) => ({ earned, total, submittedAt: '' });

describe('isCourseComplete', () => {
  it('needs every scene viewed and every quiz submitted', () => {
    const all = ['s1', 'g1', 'q1', 's2'];
    expect(isCourseComplete(scenes, all, { q1: quiz(1, 2) })).toBe(true);
    expect(isCourseComplete(scenes, all, {})).toBe(false); // quiz not submitted
    expect(isCourseComplete(scenes, ['s1', 'q1', 's2'], { q1: quiz(1, 2) })).toBe(false); // game not viewed
  });

  it('never completes an empty course', () => {
    expect(isCourseComplete([], [], {})).toBe(false);
  });
});

describe('furthestSlide', () => {
  it('returns the 1-based position of the furthest viewed scene', () => {
    expect(furthestSlide(scenes, [])).toBe(0);
    expect(furthestSlide(scenes, ['s1', 'q1'])).toBe(3);
    expect(furthestSlide(scenes, ['unknown'])).toBe(0);
  });
});

describe('scorePercent', () => {
  it('sums earned over total across submitted quizzes', () => {
    expect(scorePercent({})).toBeNull();
    expect(scorePercent({ q1: quiz(3, 4), q2: quiz(0, 4) })).toBe(38);
  });
});

describe('input validation', () => {
  it('clamps active time', () => {
    expect(clampActiveSeconds(30)).toBe(30);
    expect(clampActiveSeconds(10_000)).toBe(MAX_ACTIVE_SECONDS_PER_REPORT);
    expect(clampActiveSeconds(-5)).toBe(0);
    expect(clampActiveSeconds('30')).toBe(0);
  });

  it('accepts only sane quiz scores', () => {
    expect(parseQuizScore(2, 4)).toEqual({ earned: 2, total: 4 });
    expect(parseQuizScore(5, 4)).toBeNull();
    expect(parseQuizScore(1, 0)).toBeNull();
    expect(parseQuizScore('1', 4)).toBeNull();
  });
});

describe('learnerCourseStatus', () => {
  const course: ProgressScene[] = [
    { id: 's1', type: 'slide' },
    { id: 'q1', type: 'quiz' },
    { id: 's2', type: 'slide' },
    { id: 'q2', type: 'quiz' },
  ];
  const score = { earned: 1, total: 1, submittedAt: '2026-12-08T00:00:00Z' };

  it('is not started without progress', () => {
    expect(learnerCourseStatus(course, null)).toEqual({
      state: 'not_started',
      slide: 0,
      totalSlides: 4,
      quizzesToSubmit: 0,
      attempt: 1,
    });
  });

  it('shows the furthest slide and only quizzes already passed without submitting', () => {
    expect(
      learnerCourseStatus(course, {
        viewedSceneIds: ['s1', 'q1', 's2'],
        quizScores: {},
        completed: false,
      }),
    ).toEqual({ state: 'in_progress', slide: 3, totalSlides: 4, quizzesToSubmit: 1, attempt: 1 });
  });

  it('is completed when the course is marked complete', () => {
    expect(
      learnerCourseStatus(course, {
        viewedSceneIds: [],
        quizScores: { q1: score },
        completed: true,
      }).state,
    ).toBe('completed');
  });
});

describe('learnerCourseStatus after a restart', () => {
  it('reports the attempt so the card can say "attempt 2"', () => {
    const scenes: ProgressScene[] = [
      { id: 's1', type: 'slide' },
      { id: 's2', type: 'slide' },
    ];
    expect(
      learnerCourseStatus(scenes, {
        viewedSceneIds: [],
        quizScores: {},
        completed: false,
        attempt: 2,
      }),
    ).toEqual({ state: 'in_progress', slide: 0, totalSlides: 2, quizzesToSubmit: 0, attempt: 2 });
  });
});
