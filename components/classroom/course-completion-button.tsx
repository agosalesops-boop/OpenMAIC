'use client';

import { useEffect, useState } from 'react';
import { Check, GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  COURSE_COMPLETED_EVENT,
  type CourseCompletedDetail,
} from '@/components/classroom/course-progress-tracker';
import { useI18n } from '@/lib/hooks/use-i18n';
import { createLogger } from '@/lib/logger';
import { useIsLearner } from '@/lib/store/access-role';

const log = createLogger('CourseCompletion');

/**
 * Completion status in the course header's control cluster (via
 * ClassroomHeaderExtrasProvider), so it never covers the chat/roundtable area.
 *
 * - Learners: completion is automatic (every scene viewed + every quiz
 *   submitted, see CourseProgressTracker). They only see a "Completed" badge
 *   once the course is done -- there is no button to press.
 * - Admins: keep a manual "Mark as complete" button (recorded as 'manual').
 *
 * A 403 on the status fetch (no signed-in account -- auth disabled, or the
 * request predates middleware setting the header) means "nothing to show".
 */
export function CourseCompletionButton({ stageId }: { stageId: string }) {
  const { t } = useI18n();
  const isLearner = useIsLearner();
  const [completed, setCompleted] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setCompleted(null);
    fetch(`/api/stages/${encodeURIComponent(stageId)}/complete`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { completed: boolean }) => {
        if (!cancelled) setCompleted(data.completed);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setCompleted(null);
          log.warn('Failed to load completion status', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [stageId]);

  // Flip to "Completed" as soon as automatic tracking finishes the course.
  useEffect(() => {
    const onCompleted = (event: Event) => {
      const detail = (event as CustomEvent<CourseCompletedDetail>).detail;
      if (detail?.stageId === stageId) setCompleted(true);
    };
    window.addEventListener(COURSE_COMPLETED_EVENT, onCompleted);
    return () => window.removeEventListener(COURSE_COMPLETED_EVENT, onCompleted);
  }, [stageId]);

  if (completed === null) return null;

  if (isLearner) {
    if (!completed) return null;
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-sm font-medium text-secondary-foreground shadow-sm">
        <Check className="h-4 w-4" />
        {t('classroom.completion.completed')}
      </span>
    );
  }

  async function handleClick() {
    if (completed) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/stages/${encodeURIComponent(stageId)}/complete`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error(String(res.status));
      setCompleted(true);
    } catch (error) {
      log.warn('Failed to record completion', error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Button
      size="sm"
      variant={completed ? 'secondary' : 'default'}
      disabled={saving || completed}
      onClick={handleClick}
      className="shrink-0 gap-1.5 rounded-full shadow-sm"
    >
      {completed ? <Check className="h-4 w-4" /> : <GraduationCap className="h-4 w-4" />}
      {completed ? t('classroom.completion.completed') : t('classroom.completion.markComplete')}
    </Button>
  );
}
