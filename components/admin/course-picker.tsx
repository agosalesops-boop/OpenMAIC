'use client';

/**
 * Folder-first course picker (Learners page). Folders are listed first and
 * collapsed: ticking a folder ticks every course in it; expanding it (▸)
 * lets you tick single courses. A partly ticked folder shows a "–" state.
 * Courses not in any folder are grouped under "Other".
 */
import { useState } from 'react';
import { Check, ChevronRight, Folder } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useI18n } from '@/lib/hooks/use-i18n';
import { folderCheckState, setFolderSelected, type CourseGroup } from '@/lib/accounts/course-tree';

export function CoursePicker({
  groups,
  selected,
  onChange,
  completedIds,
}: {
  groups: CourseGroup[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  /** Optional: courses to badge as completed (single-learner dialog). */
  completedIds?: ReadonlySet<string>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Set<string>>(new Set());

  function toggleOpen(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleCourse(id: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(next);
  }

  return (
    <ScrollArea className="h-80 rounded-lg border">
      <div className="p-2 space-y-1">
        {groups.map((group) => {
          const key = group.folder?.id ?? '__other__';
          const isOpen = open.has(key);
          const ticked = group.courses.filter((c) => selected.has(c.id)).length;
          return (
            <div key={key}>
              <div className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                <Checkbox
                  aria-label={group.folder?.name ?? t('settings.accounts.pickerOther')}
                  className="data-[state=indeterminate]:bg-primary/40"
                  checked={folderCheckState(group, selected)}
                  onCheckedChange={(checked) =>
                    onChange(setFolderSelected(group, selected, checked === true))
                  }
                />
                <button
                  type="button"
                  className="flex flex-1 items-center gap-1.5 text-left"
                  onClick={() => toggleOpen(key)}
                >
                  <ChevronRight
                    className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`}
                  />
                  <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span
                    className={`flex-1 truncate font-medium ${group.folder ? '' : 'italic text-muted-foreground'}`}
                  >
                    {group.folder?.name ?? t('settings.accounts.pickerOther')}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {ticked}/{group.courses.length}
                  </span>
                </button>
              </div>
              {isOpen && (
                <div className="ml-7 space-y-0.5">
                  {group.courses.map((course) => (
                    <label
                      key={course.id}
                      className="flex items-center gap-2.5 rounded-md px-2 py-1 text-sm hover:bg-muted/50 cursor-pointer"
                    >
                      <Checkbox
                        checked={selected.has(course.id)}
                        onCheckedChange={(checked) => toggleCourse(course.id, checked === true)}
                      />
                      <span className="flex-1 truncate">{course.name}</span>
                      {completedIds?.has(course.id) && (
                        <Badge variant="secondary" className="gap-1 shrink-0">
                          <Check className="h-3 w-3" />
                          {t('settings.accounts.coursesCompletedBadge')}
                        </Badge>
                      )}
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}
