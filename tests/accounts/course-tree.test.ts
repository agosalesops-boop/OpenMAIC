import { describe, expect, it } from 'vitest';

import {
  folderCheckState,
  groupCoursesByFolder,
  setFolderSelected,
} from '@/lib/accounts/course-tree';

const folders = [
  { id: 'f2', name: 'Sportsbook', order: 2 },
  { id: 'f1', name: 'Live Casino', order: 1 },
  { id: 'f3', name: 'Empty folder', order: 3 },
];
const courses = [
  { id: 'b', name: 'Sportsbook 2', folderId: 'f2' },
  { id: 'a', name: 'Sportsbook 1', folderId: 'f2' },
  { id: 'c', name: 'Baccarat', folderId: 'f1' },
  { id: 'd', name: 'Keno', folderId: null },
  { id: 'e', name: 'Orphan', folderId: 'deleted-folder' },
];

describe('groupCoursesByFolder', () => {
  const groups = groupCoursesByFolder(courses, folders);

  it('lists folders in saved order, skips empty folders, and puts unfiled courses last', () => {
    expect(groups.map((g) => g.folder?.name ?? null)).toEqual(['Live Casino', 'Sportsbook', null]);
  });

  it('sorts courses by name inside each folder and treats unknown folders as unfiled', () => {
    expect(groups[1].courses.map((c) => c.id)).toEqual(['a', 'b']);
    expect(groups[2].courses.map((c) => c.id)).toEqual(['d', 'e']);
  });
});

describe('folder tick state', () => {
  const [, sportsbook] = groupCoursesByFolder(courses, folders);

  it('is none / some / all', () => {
    expect(folderCheckState(sportsbook, new Set())).toBe(false);
    expect(folderCheckState(sportsbook, new Set(['a']))).toBe('indeterminate');
    expect(folderCheckState(sportsbook, new Set(['a', 'b']))).toBe(true);
  });

  it('ticks or unticks every course in the folder without touching others', () => {
    expect([...setFolderSelected(sportsbook, new Set(['c']), true)].sort()).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect([...setFolderSelected(sportsbook, new Set(['a', 'b', 'c']), false)]).toEqual(['c']);
  });
});
