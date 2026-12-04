/**
 * Folder-first course tree for the Learners page course picker. Pure, so the
 * grouping and tri-state rules are unit-testable without the UI.
 */

export interface PickerCourse {
  id: string;
  name: string;
  /** Owner-scoped folder id; undefined/null when the course is not in a folder. */
  folderId?: string | null;
}

export interface PickerFolder {
  id: string;
  name: string;
  order?: number;
}

export interface CourseGroup {
  /** null = the "Other" bucket for courses not in any folder. */
  folder: PickerFolder | null;
  courses: PickerCourse[];
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Group courses by folder: folders in their saved order (then by name), each
 * with its courses sorted by name; empty folders are left out; courses with
 * no (or an unknown) folder go to a final "Other" group.
 */
export function groupCoursesByFolder(
  courses: PickerCourse[],
  folders: PickerFolder[],
): CourseGroup[] {
  const known = new Map(folders.map((f) => [f.id, f]));
  const byFolder = new Map<string, PickerCourse[]>();
  const other: PickerCourse[] = [];
  for (const course of courses) {
    const folder = course.folderId ? known.get(course.folderId) : undefined;
    if (!folder) {
      other.push(course);
      continue;
    }
    const list = byFolder.get(folder.id) ?? [];
    list.push(course);
    byFolder.set(folder.id, list);
  }

  const orderedFolders = [...folders]
    .filter((f) => byFolder.has(f.id))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || byName(a, b));
  const groups: CourseGroup[] = orderedFolders.map((folder) => ({
    folder,
    courses: [...(byFolder.get(folder.id) ?? [])].sort(byName),
  }));
  if (other.length > 0) groups.push({ folder: null, courses: other.sort(byName) });
  return groups;
}

/** Checkbox state of a folder: all, none, or some of its courses ticked. */
export function folderCheckState(
  group: CourseGroup,
  selected: ReadonlySet<string>,
): boolean | 'indeterminate' {
  const ticked = group.courses.filter((c) => selected.has(c.id)).length;
  if (ticked === 0) return false;
  return ticked === group.courses.length ? true : 'indeterminate';
}

/** Tick or untick every course in a folder; returns a new set. */
export function setFolderSelected(
  group: CourseGroup,
  selected: ReadonlySet<string>,
  checked: boolean,
): Set<string> {
  const next = new Set(selected);
  for (const course of group.courses) {
    if (checked) next.add(course.id);
    else next.delete(course.id);
  }
  return next;
}
