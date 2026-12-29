import { describe, expect, it } from 'vitest';

import {
  buildDashboardCsv,
  compareReportCourses,
  csvDateTimeGmt8,
  formatDateTimeGmt8,
  groupCoursesByFolder,
  buildDashboardSummary,
  courseStatusText,
  csvCell,
  DEFAULT_CSV_LABELS,
  filterGroupsBySelection,
  formatDuration,
  groupLearnersByBatch,
  summarizeForStrip,
  type LearnerInput,
} from '@/lib/reporting/dashboard';

const courses = [
  { id: 'c2', name: 'Pricing 101' },
  { id: 'c1', name: 'Company Intro' },
  { id: 'c3', name: 'CRM Basics' },
];

function learner(
  id: string,
  batchLabel: string | null,
  createdAt = '2026-09-01T00:00:00Z',
  revoked = false,
): LearnerInput {
  return {
    id,
    name: id.toUpperCase(),
    batchLabel,
    createdAt: new Date(createdAt),
    revokedAt: revoked ? new Date('2026-09-20T00:00:00Z') : null,
  };
}

const done = (entries: Record<string, string>) =>
  new Map(Object.entries(entries).map(([k, v]) => [k, new Date(v)]));

describe('buildDashboardSummary', () => {
  const summary = buildDashboardSummary({
    courses,
    learners: [learner('ann', 'Sept A'), learner('bob', null), learner('cat', 'Sept A')],
    assignments: new Map([
      ['ann', ['c1', 'c2', 'deleted-course']],
      ['cat', ['deleted-course']],
    ]),
    completions: new Map([
      ['ann', done({ c1: '2026-09-10T08:00:00Z', 'deleted-course': '2026-09-05T00:00:00Z' })],
      ['bob', done({ c3: '2026-09-11T00:00:00Z' })],
    ]),
    now: new Date('2026-09-23T00:00:00Z'),
  });
  const byId = Object.fromEntries(summary.learners.map((l) => [l.id, l]));

  it('counts the whole library and sorts courses by name', () => {
    expect(summary.totalCourses).toBe(3);
    expect(summary.courses.map((c) => c.id)).toEqual(['c1', 'c3', 'c2']);
    expect(summary.generatedAt).toBe('2026-09-23T00:00:00.000Z');
  });

  it('measures assigned learners against existing assigned courses only', () => {
    expect(byId.ann.scope).toBe('assigned');
    expect(byId.ann.courseCount).toBe(2); // deleted course ignored
    expect(byId.ann.completedCount).toBe(1); // completion of deleted course ignored
    expect(byId.ann.completionPercent).toBe(50);
    expect(byId.ann.courses.find((c) => c.stageId === 'c1')?.completedAt).toBe(
      '2026-09-10T08:00:00.000Z',
    );
    expect(byId.ann.courses.find((c) => c.stageId === 'c2')?.completed).toBe(false);
  });

  it('labels learners with no assignments as unrestricted, against the library', () => {
    expect(byId.bob.scope).toBe('unrestricted');
    expect(byId.bob.courseCount).toBe(3);
    expect(byId.bob.completedCount).toBe(1);
    expect(byId.bob.completionPercent).toBe(33);
  });

  it('keeps an assigned learner whose only course was deleted as assigned with nothing to measure', () => {
    expect(byId.cat.scope).toBe('assigned');
    expect(byId.cat.courseCount).toBe(0);
    expect(byId.cat.completionPercent).toBeNull();
  });
});

describe('groupLearnersByBatch', () => {
  const summary = buildDashboardSummary({
    courses,
    learners: [
      learner('old1', 'Aug B', '2026-08-01T00:00:00Z'),
      learner('new1', 'Sept A', '2026-09-15T00:00:00Z'),
      learner('new2', 'Sept A', '2026-09-15T00:00:00Z'),
      learner('free', 'Sept A', '2026-09-15T00:00:00Z'),
      learner('legacy', null, '2026-09-20T00:00:00Z'),
    ],
    assignments: new Map([
      ['old1', ['c1']],
      ['new1', ['c1', 'c2']],
      ['new2', ['c1', 'c2']],
    ]),
    completions: new Map([
      ['new1', done({ c1: '2026-09-16T00:00:00Z', c2: '2026-09-17T00:00:00Z' })],
      [
        'free',
        done({
          c1: '2026-09-16T00:00:00Z',
          c2: '2026-09-16T00:00:00Z',
          c3: '2026-09-16T00:00:00Z',
        }),
      ],
    ]),
  });
  const groups = groupLearnersByBatch(summary.learners);

  it('orders newest cohort first and Ungrouped last', () => {
    expect(groups.map((g) => g.label)).toEqual(['Sept A', 'Aug B', null]);
  });

  it('averages only assigned learners, counting unrestricted ones separately', () => {
    const sept = groups[0];
    expect(sept.memberCount).toBe(3);
    expect(sept.assignedCount).toBe(2);
    expect(sept.unrestrictedCount).toBe(1);
    expect(sept.averageCompletionPercent).toBe(50); // (100 + 0) / 2; 'free' excluded
    expect(sept.learners.map((l) => l.id)).toEqual(['free', 'new1', 'new2']); // by name
  });

  it('reports no average when a batch has no assigned learners', () => {
    expect(groups[2].averageCompletionPercent).toBeNull();
  });

  it('treats labels as exact free text', () => {
    const split = groupLearnersByBatch(
      buildDashboardSummary({
        courses,
        learners: [learner('x', 'Sept A'), learner('y', 'sept a')],
        assignments: new Map(),
        completions: new Map(),
      }).learners,
    );
    expect(split).toHaveLength(2);
  });
});

describe('CSV export', () => {
  it('escapes quotes/commas/newlines and neutralizes formula injection', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
  });

  it('writes one row per learner x course, with a BOM and a header', () => {
    const summary = buildDashboardSummary({
      courses: [
        { id: 'c1', name: 'Intro' },
        { id: 'c2', name: 'Pricing, advanced' },
      ],
      learners: [learner('ann', 'Sept A'), learner('zed', null)],
      assignments: new Map([['ann', ['c1']]]),
      completions: new Map([['ann', done({ c1: '2026-09-10T08:00:00Z' })]]),
    });
    const csv = buildDashboardCsv(groupLearnersByBatch(summary.learners));
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'Batch,Learner,Account status,Scope,Learner courses,Learner completed,Learner completion %,Learner total time,Learner avg score %,Day (folder),Course,Attempt,Started (GMT+8),Status,Duration,Score %,Completed on',
    );
    expect(lines[1]).toBe(
      'Sept A,ANN,Active,Assigned,1,1,100,,,Other,Intro,1,,Completed,,,2026-09-10',
    );
    expect(lines[2]).toBe(
      'Ungrouped,ZED,Active,Unrestricted (whole library),2,0,0,,,Other,Intro,1,,Not started,,,',
    );
    expect(lines[3]).toBe(
      'Ungrouped,ZED,Active,Unrestricted (whole library),2,0,0,,,Other,"Pricing, advanced",1,,Not started,,,',
    );
    expect(lines).toHaveLength(4);
  });

  it('still emits a row for a learner with nothing in scope', () => {
    const summary = buildDashboardSummary({
      courses: [],
      learners: [learner('solo', null)],
      assignments: new Map(),
      completions: new Map(),
    });
    const lines = buildDashboardCsv(groupLearnersByBatch(summary.learners))
      .slice(1)
      .trimEnd()
      .split('\r\n');
    expect(lines[1]).toBe('Ungrouped,SOLO,Active,Unrestricted (whole library),0,0,,,,,,,,,,,');
  });
});

describe('automatic progress in the report', () => {
  const summary = buildDashboardSummary({
    courses: [
      { id: 'c1', name: 'Keno' },
      { id: 'c2', name: 'Pricing' },
      { id: 'c3', name: 'Soccer' },
      { id: 'c4', name: 'Old course' },
    ],
    learners: [learner('ann', 'Nov A')],
    assignments: new Map([['ann', ['c1', 'c2', 'c3', 'c4']]]),
    completions: new Map([
      ['ann', done({ c1: '2026-11-20T08:00:00Z', c4: '2026-11-01T00:00:00Z' })],
    ]),
    manualCompletions: new Map([['ann', new Set(['c4'])]]),
    progress: new Map([
      [
        'ann',
        new Map([
          [
            'c1',
            {
              activeSeconds: 2520,
              slideReached: 12,
              totalSlides: 12,
              scorePercent: 75,
              completedAt: new Date('2026-11-20T08:00:00Z'),
            },
          ],
          [
            'c2',
            {
              activeSeconds: 300,
              slideReached: 3,
              totalSlides: 8,
              scorePercent: null,
              completedAt: null,
            },
          ],
        ]),
      ],
    ]),
  });
  const byId = Object.fromEntries(summary.learners[0].courses.map((c) => [c.stageId, c]));

  it('derives not started / in progress / completed', () => {
    expect(byId.c1.status).toBe('completed');
    expect(byId.c2.status).toBe('in_progress');
    expect(byId.c3.status).toBe('not_started');
    expect(byId.c2.slideReached).toBe(3);
    expect(byId.c2.totalSlides).toBe(8);
  });

  it('carries duration and first-attempt score for auto completions', () => {
    expect(byId.c1.manual).toBe(false);
    expect(byId.c1.activeSeconds).toBe(2520);
    expect(byId.c1.scorePercent).toBe(75);
  });

  it('shows manual completions without duration or score', () => {
    expect(byId.c4.status).toBe('completed');
    expect(byId.c4.manual).toBe(true);
    expect(byId.c4.activeSeconds).toBeNull();
    expect(byId.c4.scorePercent).toBeNull();
  });

  it('writes status, duration and score to the CSV', () => {
    const lines = buildDashboardCsv(groupLearnersByBatch(summary.learners))
      .slice(1)
      .trimEnd()
      .split('\r\n');
    expect(lines[1]).toBe(
      'Nov A,ANN,Active,Assigned,4,2,50,47 min,75,Other,Keno,1,,Completed,42 min,75,2026-11-20',
    );
    expect(lines[2]).toBe(
      'Nov A,ANN,Active,Assigned,4,2,50,47 min,75,Other,Old course,1,,Completed (manual),,,2026-11-01',
    );
    expect(lines[3]).toBe(
      'Nov A,ANN,Active,Assigned,4,2,50,47 min,75,Other,Pricing,1,,Slide 3 / 8,5 min,,',
    );
    expect(lines[4]).toBe(
      'Nov A,ANN,Active,Assigned,4,2,50,47 min,75,Other,Soccer,1,,Not started,,,',
    );
  });
});

describe('learner and batch averages', () => {
  const summary = buildDashboardSummary({
    courses: [
      { id: 'c1', name: 'Keno' },
      { id: 'c2', name: 'Pricing' },
      { id: 'c3', name: 'Soccer' },
    ],
    learners: [learner('ann', 'Dec A'), learner('bob', 'Dec A'), learner('cat', 'Dec A')],
    assignments: new Map([
      ['ann', ['c1', 'c2', 'c3']],
      ['bob', ['c1', 'c2']],
      ['cat', ['c1']],
    ]),
    completions: new Map([
      ['ann', done({ c1: '2026-12-01T00:00:00Z', c2: '2026-12-02T00:00:00Z' })],
      ['bob', done({ c1: '2026-12-01T00:00:00Z' })],
    ]),
    progress: new Map([
      [
        'ann',
        new Map([
          [
            'c1',
            {
              activeSeconds: 1200,
              slideReached: 9,
              totalSlides: 9,
              scorePercent: 80,
              completedAt: new Date('2026-12-01T00:00:00Z'),
            },
          ],
          [
            'c2',
            {
              activeSeconds: 600,
              slideReached: 6,
              totalSlides: 6,
              scorePercent: 60,
              completedAt: new Date('2026-12-02T00:00:00Z'),
            },
          ],
          [
            'c3',
            {
              activeSeconds: 300,
              slideReached: 2,
              totalSlides: 8,
              scorePercent: null,
              completedAt: null,
            },
          ],
        ]),
      ],
      [
        'bob',
        new Map([
          [
            'c1',
            {
              activeSeconds: 1800,
              slideReached: 9,
              totalSlides: 9,
              scorePercent: 100,
              completedAt: new Date('2026-12-01T00:00:00Z'),
            },
          ],
        ]),
      ],
    ]),
  });
  const byId = Object.fromEntries(summary.learners.map((l) => [l.id, l]));

  it('sums total time and averages score per learner', () => {
    expect(byId.ann.totalActiveSeconds).toBe(2100); // includes the in-progress course
    expect(byId.ann.averageScorePercent).toBe(70); // (80 + 60) / 2
    expect(byId.cat.totalActiveSeconds).toBeNull(); // nothing tracked
    expect(byId.cat.averageScorePercent).toBeNull();
  });

  it('averages learners per batch, skipping learners with nothing tracked', () => {
    const [batch] = groupLearnersByBatch(summary.learners);
    expect(batch.averageTotalSeconds).toBe(1950); // (2100 + 1800) / 2
    expect(batch.averageScorePercent).toBe(85); // (70 + 100) / 2
  });

  it('exports only the selected learners, recomputing batch averages', () => {
    const groups = groupLearnersByBatch(summary.learners);
    const selected = filterGroupsBySelection(groups, new Set(['bob']));
    expect(selected).toHaveLength(1);
    expect(selected[0].learners.map((l) => l.id)).toEqual(['bob']);
    expect(selected[0].averageScorePercent).toBe(100);
    expect(filterGroupsBySelection(groups, new Set())).toBe(groups); // empty = everything
  });
});

describe('what an unfinished course is missing', () => {
  const scenes = [
    { id: 's1', type: 'slide' },
    { id: 'q1', type: 'quiz' },
    { id: 's2', type: 'slide' },
    { id: 'q2', type: 'quiz' },
  ];
  const build = (viewed: string[], submitted: string[], slideReached: number) =>
    buildDashboardSummary({
      courses: [{ id: 'c1', name: 'Baccarat' }],
      learners: [learner('emma', 'QA')],
      assignments: new Map([['emma', ['c1']]]),
      completions: new Map(),
      courseScenes: new Map([['c1', scenes]]),
      progress: new Map([
        [
          'emma',
          new Map([
            [
              'c1',
              {
                activeSeconds: 600,
                slideReached,
                totalSlides: 4,
                scorePercent: 98,
                completedAt: null,
                viewedSceneIds: viewed,
                submittedQuizIds: submitted,
              },
            ],
          ]),
        ],
      ]),
    }).learners[0].courses[0];

  it('counts quizzes not submitted and slides not viewed', () => {
    const course = build(['s1', 'q1', 's2', 'q2'], ['q1'], 4);
    expect(course.missingQuizzes).toBe(1);
    expect(course.missingSlides).toBe(0);
  });

  it('explains the gap once the last slide is reached', () => {
    const course = build(['s1', 'q1', 's2', 'q2'], ['q1'], 4);
    expect(courseStatusText(course, DEFAULT_CSV_LABELS)).toBe(
      'Slide 4 / 4 · 1 quiz(zes) not submitted',
    );
  });

  it('counts an unsubmitted quiz as 0 once the last slide is reached', () => {
    const summary = buildDashboardSummary({
      courses: [{ id: 'c1', name: 'Baccarat' }],
      learners: [learner('emma', 'QA')],
      assignments: new Map([['emma', ['c1']]]),
      completions: new Map(),
      courseScenes: new Map([
        [
          'c1',
          [
            { id: 's1', type: 'slide' },
            { id: 'q1', type: 'quiz', points: 10 },
            { id: 's2', type: 'slide' },
            { id: 'q2', type: 'quiz', points: 10 },
          ],
        ],
      ]),
      progress: new Map([
        [
          'emma',
          new Map([
            [
              'c1',
              {
                activeSeconds: 600,
                slideReached: 4,
                totalSlides: 4,
                scorePercent: 90,
                completedAt: null,
                viewedSceneIds: ['s1', 'q1', 's2', 'q2'],
                submittedQuizIds: ['q1'],
                quizEarned: 9,
                quizTotal: 10,
              },
            ],
          ]),
        ],
      ]),
    });
    expect(summary.learners[0].courses[0].scorePercent).toBe(45); // 9 / (10 + 10)
  });

  it('keeps the submitted-only score mid-course', () => {
    const course = build(['s1', 'q1'], ['q1'], 2);
    expect(course.scorePercent).toBe(98);
  });

  it('keeps the plain slide position mid-course', () => {
    const course = build(['s1', 'q1'], ['q1'], 2);
    expect(courseStatusText(course, DEFAULT_CSV_LABELS)).toBe('Slide 2 / 4');
  });
});

describe('points-based scores (total earned / total available)', () => {
  const tracked = (earned: number, total: number, percent: number) => ({
    activeSeconds: 600,
    slideReached: 9,
    totalSlides: 9,
    scorePercent: percent,
    completedAt: new Date('2026-12-01T00:00:00Z'),
    quizEarned: earned,
    quizTotal: total,
  });
  const summary = buildDashboardSummary({
    courses: [
      { id: 'esports', name: 'Esports' },
      { id: 'keno', name: 'Keno' },
    ],
    learners: [learner('ann', 'Dec A'), learner('bob', 'Dec A')],
    assignments: new Map([
      ['ann', ['esports', 'keno']],
      ['bob', ['keno']],
    ]),
    completions: new Map([
      ['ann', done({ esports: '2026-12-01T00:00:00Z', keno: '2026-12-01T00:00:00Z' })],
      ['bob', done({ keno: '2026-12-01T00:00:00Z' })],
    ]),
    progress: new Map([
      [
        'ann',
        new Map([
          // Quizzes 9/10 + 15/20 + 20/30 = 44/60.
          ['esports', tracked(44, 60, 73)],
          ['keno', tracked(18, 20, 90)],
        ]),
      ],
      ['bob', new Map([['keno', tracked(10, 20, 50)]])],
    ]),
  });
  const ann = summary.learners.find((l) => l.id === 'ann')!;

  it('scores a course by its total points', () => {
    expect(ann.courses.find((c) => c.stageId === 'esports')?.scorePercent).toBe(73); // 44 / 60
  });

  it('averages a learner by total points across courses', () => {
    expect(ann.averageScorePercent).toBe(78); // (44 + 18) / (60 + 20) = 62 / 80
  });

  it('averages a batch as the mean of its learners', () => {
    const [batch] = groupLearnersByBatch(summary.learners);
    expect(batch.averageScorePercent).toBe(64); // (78 + 50) / 2
  });
});

describe('formatDuration', () => {
  it('formats active seconds for the report', () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(20)).toBe('< 1 min');
    expect(formatDuration(2520)).toBe('42 min');
    expect(formatDuration(3900)).toBe('1 h 05 min');
  });
});

describe('summarizeForStrip', () => {
  it('counts active learners and averages only active, assigned learners', () => {
    const summary = buildDashboardSummary({
      courses,
      learners: [
        learner('done', 'A'),
        learner('half', 'A'),
        learner('free', 'A'),
        learner('gone', 'A', '2026-09-01T00:00:00Z', true),
      ],
      assignments: new Map([
        ['done', ['c1']],
        ['half', ['c1', 'c2']],
        ['gone', ['c1']],
      ]),
      completions: new Map([
        ['done', done({ c1: '2026-09-10T00:00:00Z' })],
        ['half', done({ c1: '2026-09-10T00:00:00Z' })],
        ['free', done({ c1: '2026-09-10T00:00:00Z' })],
      ]),
    });
    // 'gone' is revoked (excluded); 'free' is unrestricted (not averaged).
    expect(summarizeForStrip(summary)).toEqual({
      activeLearners: 3,
      totalCourses: 3,
      averageCompletion: 75, // (100 + 50) / 2
    });
  });

  it('reports no average when nobody has assigned courses', () => {
    const summary = buildDashboardSummary({
      courses,
      learners: [learner('free', null)],
      assignments: new Map(),
      completions: new Map(),
    });
    expect(summarizeForStrip(summary).averageCompletion).toBeNull();
  });
});

describe('courses grouped by folder (Day)', () => {
  const summary = buildDashboardSummary({
    courses: [
      { id: 'a', name: 'Keno', folderName: 'Day 3' },
      { id: 'b', name: 'Sportsbook 10', folderName: 'Day 2' },
      { id: 'c', name: 'Sportsbook 2', folderName: 'Day 2' },
      { id: 'd', name: 'Gaming Agent' },
      { id: 'e', name: 'Promo', folderName: 'Day 10' },
    ],
    learners: [learner('ann', 'Dec')],
    assignments: new Map(),
    completions: new Map([['ann', done({ c: '2026-12-22T05:00:00Z' })]]),
    progress: new Map([
      [
        'ann',
        new Map([
          [
            'c',
            {
              startedAt: new Date('2026-12-22T04:35:00Z'),
              activeSeconds: 600,
              slideReached: 5,
              totalSlides: 5,
              scorePercent: 80,
              completedAt: new Date('2026-12-22T05:00:00Z'),
              quizEarned: 8,
              quizTotal: 10,
              submittedQuizIds: ['q'],
            },
          ],
        ]),
      ],
    ]),
  });

  it('orders by folder (numbers in order), no folder last, then by name', () => {
    expect(summary.courses.map((c) => c.name)).toEqual([
      'Sportsbook 2',
      'Sportsbook 10',
      'Keno',
      'Promo',
      'Gaming Agent',
    ]);
    expect(
      compareReportCourses({ name: 'A', folderName: null }, { name: 'B', folderName: 'Day 1' }),
    ).toBe(1);
  });

  it('summarises each folder: completed x of y and score by total', () => {
    const sections = groupCoursesByFolder(summary.learners[0].courses);
    expect(
      sections.map((s) => [s.folderName, s.courseCount, s.completedCount, s.scorePercent]),
    ).toEqual([
      ['Day 2', 2, 1, 80],
      ['Day 3', 1, 0, null],
      ['Day 10', 1, 0, null],
      [null, 1, 0, null],
    ]);
  });

  it('carries the start time and shows it in GMT+8', () => {
    const course = summary.learners[0].courses.find((c) => c.stageId === 'c');
    expect(course?.startedAt).toBe('2026-12-22T04:35:00.000Z');
    expect(formatDateTimeGmt8('2026-12-22T04:35:00Z')).toBe('22 Dec 2026, 12:35');
    expect(formatDateTimeGmt8('2026-12-31T20:10:00Z')).toBe('1 Jan 2027, 04:10');
    expect(csvDateTimeGmt8('2026-12-22T04:35:00Z')).toBe('2026-12-22 12:35');
    expect(formatDateTimeGmt8(null)).toBeNull();
  });
});

describe('restarted courses (attempts)', () => {
  const summary = buildDashboardSummary({
    courses: [{ id: 'k', name: 'Keno', folderName: 'Day 3' }],
    learners: [learner('ann', 'Dec')],
    assignments: new Map([['ann', ['k']]]),
    completions: new Map([['ann', done({ k: '2026-12-22T05:00:00Z' })]]),
    progress: new Map([
      [
        'ann',
        new Map([
          [
            'k',
            {
              attempt: 2,
              startedAt: new Date('2026-12-28T02:00:00Z'),
              activeSeconds: 300,
              slideReached: 4,
              totalSlides: 9,
              scorePercent: 50,
              completedAt: null,
              quizEarned: 1,
              quizTotal: 2,
              submittedQuizIds: ['q1'],
              viewedSceneIds: ['s1', 's2', 's3', 's4'],
            },
          ],
        ]),
      ],
    ]),
    pastAttempts: new Map([
      [
        'ann',
        new Map([
          [
            'k',
            [
              {
                attempt: 1,
                startedAt: new Date('2026-12-22T04:00:00Z'),
                completedAt: new Date('2026-12-22T05:00:00Z'),
                activeSeconds: 1200,
                quizEarned: 6,
                quizTotal: 10,
              },
            ],
          ],
        ]),
      ],
    ]),
    courseScenes: new Map([
      ['k', [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ({ id: `s${i}`, type: 'slide' }))],
    ]),
  });
  const course = summary.learners[0].courses[0];

  it('still counts as completed while attempt 2 is in progress', () => {
    expect(course.completed).toBe(true);
    expect(course.status).toBe('in_progress');
    expect(summary.learners[0].completedCount).toBe(1);
    expect(course.attemptCount).toBe(2);
    expect(course.canRestart).toBe(false);
  });

  it('keeps the first attempt score, adds up time, starts at attempt 1', () => {
    expect(course.scorePercent).toBe(60);
    expect(summary.learners[0].averageScorePercent).toBe(60);
    expect(course.activeSeconds).toBe(1500);
    expect(course.startedAt).toBe('2026-12-22T04:00:00.000Z');
  });

  it('lists every attempt with its own numbers', () => {
    expect(
      course.attempts.map((a) => [a.attempt, a.status, a.activeSeconds, a.scorePercent]),
    ).toEqual([
      [1, 'completed', 1200, 60],
      [2, 'in_progress', 300, 50],
    ]);
  });

  it('shows the attempt in the status and writes one CSV row per attempt', () => {
    expect(courseStatusText(course, DEFAULT_CSV_LABELS)).toBe(
      'In progress (attempt 2) · Slide 4 / 9',
    );
    const lines = buildDashboardCsv(groupLearnersByBatch(summary.learners))
      .slice(1)
      .trimEnd()
      .split('\r\n');
    expect(lines[1]).toBe(
      'Dec,ANN,Active,Assigned,1,1,100,25 min,60,Day 3,Keno,1,2026-12-22 12:00,Completed,20 min,60,2026-12-22',
    );
    expect(lines[2]).toBe(
      'Dec,ANN,Active,Assigned,1,1,100,25 min,60,Day 3,Keno,2,2026-12-28 10:00,Slide 4 / 9,5 min,50,',
    );
  });
});
