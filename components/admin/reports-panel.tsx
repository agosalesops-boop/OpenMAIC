'use client';

/**
 * Admin reporting dashboard (Batch 4; lives on the /admin page): total courses, then learners grouped
 * by batch with per-learner completion and an expandable per-course
 * checklist with status, active time and first-attempt score. Learners and
 * batches can be ticked to export only those rows. Read-only -- assignments
 * are still changed from Accounts.
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Download,
  RefreshCw,
  RotateCcw,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useI18n } from '@/lib/hooks/use-i18n';
import {
  ALL_BATCHES,
  LEARNERS_PER_PAGE,
  LearnerFilterBar,
  ListPager,
  matchesLearnerFilter,
  pageCount,
} from '@/components/admin/list-filters';
import {
  buildDashboardCsv,
  filterGroupsBySelection,
  formatDateTimeGmt8,
  formatDuration,
  groupCoursesByFolder,
  groupLearnersByBatch,
  missingText,
  reachedLastSlide,
  type DashboardSummary,
  type BatchGroup,
  type CourseAttemptRow,
  type LearnerCourseStatus,
  type LearnerReport,
} from '@/lib/reporting/dashboard';

async function fetchDashboardSummary(): Promise<DashboardSummary> {
  const res = await fetch('/api/admin/dashboard/summary');
  if (!res.ok) throw new Error('failed');
  return res.json();
}

export function ReportsPanel() {
  const { t, locale } = useI18n();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  /** Learner ids ticked for export. Empty = export everything visible. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [nameQuery, setNameQuery] = useState('');
  const [batchFilter, setBatchFilter] = useState(ALL_BATCHES);
  const [page, setPage] = useState(0);
  const [pendingRestart, setPendingRestart] = useState<{
    learnerId: string;
    learnerName: string;
    stageId: string;
    courseName: string;
  } | null>(null);
  const [restarting, setRestarting] = useState(false);

  async function handleConfirmRestart() {
    if (!pendingRestart) return;
    setRestarting(true);
    try {
      const res = await fetch(`/api/accounts/${pendingRestart.learnerId}/restart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stageId: pendingRestart.stageId }),
      });
      if (!res.ok) {
        const body: { error?: string; details?: string } | null = await res
          .json()
          .catch(() => null);
        throw new Error([body?.error, body?.details].filter(Boolean).join(': ') || 'failed');
      }
      const data: { attempt?: number } = await res.json();
      toast.success(
        t('settings.reports.restartSuccess', {
          course: pendingRestart.courseName,
          name: pendingRestart.learnerName,
          attempt: String(data.attempt ?? ''),
        }),
      );
      setPendingRestart(null);
      handleRefresh();
    } catch (error) {
      const reason = error instanceof Error && error.message !== 'failed' ? error.message : '';
      toast.error(
        reason
          ? `${t('settings.reports.restartError')} (${reason})`
          : t('settings.reports.restartError'),
      );
    } finally {
      setRestarting(false);
    }
  }

  // Initial load: state is only set in the async callbacks, never
  // synchronously in the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    fetchDashboardSummary()
      .then((data) => {
        if (!cancelled) setSummary(data);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleRefresh() {
    setLoading(true);
    setLoadError(false);
    fetchDashboardSummary()
      .then((data) => setSummary(data))
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }

  const batchLabels = useMemo(
    () =>
      Array.from(
        new Set((summary?.learners ?? []).map((l) => l.batchLabel).filter((b): b is string => !!b)),
      ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [summary],
  );
  const hasUnlabelled = (summary?.learners ?? []).some((l) => !l.batchLabel);

  // Filtered (not paged): what the export and the batch averages cover.
  const groups = useMemo(() => {
    if (!summary) return [];
    const visible = (
      showRevoked ? summary.learners : summary.learners.filter((l) => !l.revoked)
    ).filter((l) => matchesLearnerFilter(l, nameQuery, batchFilter));
    return groupLearnersByBatch(visible);
  }, [summary, showRevoked, nameQuery, batchFilter]);

  // 20 learners per page, in on-screen order; batch headers keep their full averages.
  const filteredCount = groups.reduce((n, g) => n + g.learners.length, 0);
  const currentPage = Math.min(page, pageCount(filteredCount) - 1);
  const pagedGroups = useMemo(() => {
    const ordered = groups.flatMap((g) => g.learners.map((l) => l.id));
    const onPage = new Set(
      ordered.slice(currentPage * LEARNERS_PER_PAGE, (currentPage + 1) * LEARNERS_PER_PAGE),
    );
    return groups
      .map((g) => ({ ...g, learners: g.learners.filter((l) => onPage.has(l.id)) }))
      .filter((g) => g.learners.length > 0);
  }, [groups, currentPage]);

  const visibleLearnerCount = groups.reduce((n, g) => n + g.memberCount, 0);
  // Only ticks on learners currently on screen count (e.g. hidden revoked ones don't).
  const selectedVisible = useMemo(() => {
    const visibleIds = new Set(groups.flatMap((g) => g.learners.map((l) => l.id)));
    return new Set([...selected].filter((id) => visibleIds.has(id)));
  }, [groups, selected]);

  function toggleSelected(ids: string[], checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function batchCheckState(group: BatchGroup): boolean | 'indeterminate' {
    const ticked = group.learners.filter((l) => selectedVisible.has(l.id)).length;
    if (ticked === 0) return false;
    return ticked === group.learners.length ? true : 'indeterminate';
  }

  function batchAveragesText(group: BatchGroup): string | null {
    const parts: string[] = [];
    if (group.averageTotalSeconds !== null) {
      parts.push(
        t('settings.reports.avgTotalTime', {
          time: formatDuration(group.averageTotalSeconds) ?? '',
        }),
      );
    }
    if (group.averageScorePercent !== null) {
      parts.push(t('settings.reports.avgScore', { percent: String(group.averageScorePercent) }));
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  const revokedCount = summary?.learners.filter((l) => l.revoked).length ?? 0;

  function toggleLearner(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function formatDate(iso: string): string {
    try {
      return new Date(iso).toLocaleDateString(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return iso;
    }
  }

  function courseStatusLabel(course: LearnerCourseStatus): string {
    if (course.status === 'completed') {
      const done = course.completedAt
        ? t('settings.reports.completedOn', { date: formatDate(course.completedAt) })
        : t('settings.reports.csvCompleted');
      return course.manual ? `${done} ${t('settings.reports.manualSuffix')}` : done;
    }
    if (course.status === 'not_started') return t('settings.reports.notCompleted');
    const slideText =
      course.slideReached && course.totalSlides
        ? t('settings.reports.slideProgress', {
            current: String(course.slideReached),
            total: String(course.totalSlides),
          })
        : t('settings.reports.inProgress');
    const base =
      course.attemptCount > 1
        ? `${t('settings.reports.inProgressAttempt', { n: String(course.attemptCount) })} · ${slideText}`
        : slideText;
    const missing = reachedLastSlide(course) ? missingText(course, missingLabels()) : '';
    return missing ? `${base} · ${missing}` : base;
  }

  function attemptStatusLabel(attempt: CourseAttemptRow): string {
    if (attempt.status === 'completed') {
      return attempt.completedAt
        ? t('settings.reports.completedOn', { date: formatDate(attempt.completedAt) })
        : t('settings.reports.csvCompleted');
    }
    return attempt.slideReached && attempt.totalSlides
      ? t('settings.reports.slideProgress', {
          current: String(attempt.slideReached),
          total: String(attempt.totalSlides),
        })
      : t('settings.reports.inProgress');
  }

  function missingLabels() {
    return {
      missingQuizzes: t('settings.reports.missingQuizzes', { n: '{n}' }),
      missingSlides: t('settings.reports.missingSlides', { n: '{n}' }),
    };
  }

  function handleExportCsv() {
    if (!summary) return;
    const csv = buildDashboardCsv(filterGroupsBySelection(groups, selectedVisible), {
      ungrouped: t('settings.reports.ungrouped'),
      active: t('settings.accounts.statusActive'),
      revoked: t('settings.accounts.statusRevoked'),
      assigned: t('settings.reports.scopeAssigned'),
      unrestricted: t('settings.reports.scopeUnrestricted'),
      notStarted: t('settings.reports.notCompleted'),
      inProgress: t('settings.reports.inProgress'),
      completed: t('settings.reports.csvCompleted'),
      manual: t('settings.reports.manualSuffix'),
      slide: t('settings.reports.csvSlide'),
      noFolder: t('settings.reports.folderOther'),
      inProgressAttempt: t('settings.reports.inProgressAttempt', { n: '{n}' }),
      ...missingLabels(),
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `learner-progress-${summary.generatedAt.slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function progressText(learner: LearnerReport): string {
    return learner.scope === 'assigned'
      ? t('settings.reports.progressAssigned', {
          done: String(learner.completedCount),
          total: String(learner.courseCount),
        })
      : t('settings.reports.progressLibrary', {
          done: String(learner.completedCount),
          total: String(learner.courseCount),
        });
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t('settings.reports.description')}</p>

      {/* Top stats + actions */}
      <div className="flex flex-wrap items-stretch gap-3">
        <div className="rounded-lg border px-4 py-3 min-w-36">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <BookOpen className="h-3.5 w-3.5" />
            {t('settings.reports.totalCourses')}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {summary ? summary.totalCourses : '…'}
          </div>
        </div>
        <div className="rounded-lg border px-4 py-3 min-w-36">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5" />
            {t('settings.reports.totalLearners')}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {summary ? visibleLearnerCount : '…'}
          </div>
        </div>
        <div className="ml-auto flex flex-col items-end justify-between gap-2">
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={handleRefresh}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('settings.reports.refresh')}
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={handleExportCsv}
              disabled={!summary || visibleLearnerCount === 0}
            >
              <Download className="h-3.5 w-3.5" />
              {selectedVisible.size > 0
                ? t('settings.reports.exportSelected', { count: String(selectedVisible.size) })
                : t('settings.reports.exportCsv')}
            </Button>
          </div>
          {selectedVisible.size > 0 && (
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => setSelected(new Set())}
            >
              {t('settings.reports.clearSelection')}
            </button>
          )}
          {revokedCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <Checkbox
                checked={showRevoked}
                onCheckedChange={(checked) => setShowRevoked(checked === true)}
              />
              {t('settings.reports.showRevoked', { count: String(revokedCount) })}
            </label>
          )}
        </div>
      </div>

      {summary === null && !loadError && (
        <p className="py-6 text-center text-sm text-muted-foreground">…</p>
      )}
      {loadError && (
        <p className="py-6 text-center text-sm text-destructive">
          {t('settings.reports.loadError')}
        </p>
      )}
      {summary !== null && summary.learners.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LearnerFilterBar
            nameQuery={nameQuery}
            onNameQueryChange={(value) => {
              setNameQuery(value);
              setPage(0);
            }}
            batch={batchFilter}
            onBatchChange={(value) => {
              setBatchFilter(value);
              setPage(0);
            }}
            batchLabels={batchLabels}
            hasUnlabelled={hasUnlabelled}
          />
          <ListPager page={currentPage} total={filteredCount} onPageChange={setPage} />
        </div>
      )}

      {summary !== null && groups.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {t('settings.reports.emptyState')}
        </p>
      )}

      {/* Batches */}
      <div className="space-y-3">
        {pagedGroups.map((group) => (
          <Collapsible
            key={group.label ?? '__ungrouped__'}
            defaultOpen
            className="rounded-lg border overflow-hidden"
          >
            <div className="flex items-center bg-muted/40">
              <div className="pl-3">
                <Checkbox
                  aria-label={t('settings.reports.selectBatch')}
                  className="data-[state=indeterminate]:bg-primary/40"
                  checked={batchCheckState(group)}
                  onCheckedChange={(checked) =>
                    toggleSelected(
                      group.learners.map((l) => l.id),
                      checked === true,
                    )
                  }
                />
              </div>
              <CollapsibleTrigger className="group flex flex-1 items-center gap-2 px-3 py-2.5 text-left">
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                <span
                  className={`font-medium ${group.label === null ? 'italic text-muted-foreground' : ''}`}
                >
                  {group.label ?? t('settings.reports.ungrouped')}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t('settings.reports.memberCount', { count: String(group.memberCount) })}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {group.averageCompletionPercent === null
                    ? t('settings.reports.avgNone')
                    : t('settings.reports.avgAssigned', {
                        percent: String(group.averageCompletionPercent),
                      })}
                  {batchAveragesText(group) && <> · {batchAveragesText(group)}</>}
                </span>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-t">
                    <th className="w-8 px-3 py-2" />
                    <th className="text-left font-medium px-3 py-2">
                      {t('settings.reports.tableLearner')}
                    </th>
                    <th className="text-left font-medium px-3 py-2">
                      {t('settings.reports.tableScope')}
                    </th>
                    <th className="text-left font-medium px-3 py-2">
                      {t('settings.reports.tableProgress')}
                    </th>
                    <th className="text-right font-medium px-3 py-2 w-16">%</th>
                    <th className="text-right font-medium px-3 py-2 whitespace-nowrap">
                      {t('settings.reports.tableTotalTime')}
                    </th>
                    <th className="text-right font-medium px-3 py-2 whitespace-nowrap">
                      {t('settings.reports.tableAvgScore')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {group.learners.map((learner) => {
                    const isOpen = expanded.has(learner.id);
                    return (
                      <Fragment key={learner.id}>
                        <tr
                          className="border-t cursor-pointer hover:bg-muted/30"
                          onClick={() => toggleLearner(learner.id)}
                        >
                          <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              aria-label={t('settings.reports.selectLearner', {
                                name: learner.name,
                              })}
                              checked={selectedVisible.has(learner.id)}
                              onCheckedChange={(checked) =>
                                toggleSelected([learner.id], checked === true)
                              }
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              {isOpen ? (
                                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                              {learner.name}
                              {learner.revoked && (
                                <Badge variant="destructive" className="ml-1">
                                  {t('settings.accounts.statusRevoked')}
                                </Badge>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            {learner.scope === 'assigned' ? (
                              <Badge variant="secondary">
                                {t('settings.reports.scopeAssigned')}
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                title={t('settings.reports.unrestrictedHint')}
                              >
                                {t('settings.reports.scopeUnrestricted')}
                              </Badge>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <Progress
                                value={learner.completionPercent ?? 0}
                                className={`h-1.5 w-24 ${learner.scope === 'unrestricted' ? 'opacity-50' : ''}`}
                              />
                              <span className="text-xs text-muted-foreground whitespace-nowrap">
                                {progressText(learner)}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right tabular-nums ${learner.scope === 'unrestricted' ? 'text-muted-foreground' : 'font-medium'}`}
                          >
                            {learner.completionPercent === null
                              ? '—'
                              : `${learner.completionPercent}%`}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                            {formatDuration(learner.totalActiveSeconds) ?? '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                            {learner.averageScorePercent === null
                              ? '—'
                              : `${learner.averageScorePercent}%`}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-muted/20">
                            <td colSpan={7} className="px-3 py-2">
                              {learner.courses.length === 0 ? (
                                <p className="py-1 pl-5 text-xs text-muted-foreground">
                                  {t('settings.reports.noCoursesInScope')}
                                </p>
                              ) : (
                                <ul className="space-y-1 pl-5">
                                  <li className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground/80">
                                    <span className="w-3.5 shrink-0" />
                                    <span className="flex-1" />
                                    <span className="w-36 text-right">
                                      {t('settings.reports.columnStarted')}
                                    </span>
                                    <span className="w-64 text-right">
                                      {t('settings.reports.columnStatus')}
                                    </span>
                                    <span className="w-20 text-right">
                                      {t('settings.reports.columnDuration')}
                                    </span>
                                    <span className="w-14 text-right">
                                      {t('settings.reports.columnScore')}
                                    </span>
                                    <span className="w-16 text-right">
                                      {t('settings.reports.columnAttempts')}
                                    </span>
                                    <span className="w-7" />
                                  </li>
                                  {groupCoursesByFolder(learner.courses).map((section) => (
                                    <Fragment key={section.folderName ?? '__other__'}>
                                      <li className="flex items-center gap-2 pt-2 text-xs font-medium">
                                        <span className="w-3.5 shrink-0" />
                                        <span className="flex-1">
                                          {section.folderName ?? t('settings.reports.folderOther')}
                                          <span className="ml-2 font-normal text-muted-foreground">
                                            {t('settings.reports.folderSummary', {
                                              done: String(section.completedCount),
                                              total: String(section.courseCount),
                                            })}
                                            {section.scorePercent !== null &&
                                              ` · ${t('settings.reports.folderScore', { percent: String(section.scorePercent) })}`}
                                          </span>
                                        </span>
                                      </li>
                                      {section.courses.map((course) => (
                                        <Fragment key={course.stageId}>
                                          <li className="flex items-center gap-2 text-xs">
                                            {course.completed ? (
                                              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                            ) : (
                                              <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
                                            )}
                                            <span
                                              className={`flex-1 truncate ${course.completed ? '' : 'text-muted-foreground'}`}
                                            >
                                              {course.name}
                                            </span>
                                            <span className="w-36 shrink-0 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                                              {formatDateTimeGmt8(course.startedAt) ?? '—'}
                                            </span>
                                            <span className="w-64 shrink-0 text-right text-muted-foreground leading-snug">
                                              {courseStatusLabel(course)}
                                            </span>
                                            <span className="w-20 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                                              {formatDuration(course.activeSeconds) ?? '—'}
                                            </span>
                                            <span className="w-14 text-right tabular-nums text-muted-foreground">
                                              {course.scorePercent === null
                                                ? '—'
                                                : `${course.scorePercent}%`}
                                            </span>
                                            <span className="w-16 text-right tabular-nums text-muted-foreground">
                                              {course.attemptCount}
                                            </span>
                                            <span className="w-7 flex justify-end">
                                              {course.canRestart && (
                                                <Button
                                                  variant="ghost"
                                                  size="sm"
                                                  className="h-6 w-6 p-0"
                                                  title={t('settings.reports.restartButton')}
                                                  aria-label={t('settings.reports.restartButton')}
                                                  onClick={() =>
                                                    setPendingRestart({
                                                      learnerId: learner.id,
                                                      learnerName: learner.name,
                                                      stageId: course.stageId,
                                                      courseName: course.name,
                                                    })
                                                  }
                                                >
                                                  <RotateCcw className="h-3.5 w-3.5" />
                                                </Button>
                                              )}
                                            </span>
                                          </li>
                                          {course.attemptCount > 1 &&
                                            course.attempts.map((attempt) => (
                                              <li
                                                key={`${course.stageId}-${attempt.attempt}`}
                                                className="flex items-center gap-2 text-[11px] text-muted-foreground"
                                              >
                                                <span className="w-3.5 shrink-0" />
                                                <span className="flex-1 truncate pl-4">
                                                  {t('settings.reports.attemptLabel', {
                                                    n: String(attempt.attempt),
                                                  })}
                                                </span>
                                                <span className="w-36 shrink-0 text-right tabular-nums whitespace-nowrap">
                                                  {formatDateTimeGmt8(attempt.startedAt) ?? '—'}
                                                </span>
                                                <span className="w-64 shrink-0 text-right leading-snug">
                                                  {attemptStatusLabel(attempt)}
                                                </span>
                                                <span className="w-20 text-right tabular-nums whitespace-nowrap">
                                                  {formatDuration(attempt.activeSeconds) ?? '—'}
                                                </span>
                                                <span className="w-14 text-right tabular-nums">
                                                  {attempt.scorePercent === null
                                                    ? '—'
                                                    : `${attempt.scorePercent}%`}
                                                </span>
                                                <span className="w-16" />
                                                <span className="w-7" />
                                              </li>
                                            ))}
                                        </Fragment>
                                      ))}
                                    </Fragment>
                                  ))}
                                </ul>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </CollapsibleContent>
          </Collapsible>
        ))}
      </div>

      <AlertDialog
        open={pendingRestart !== null}
        onOpenChange={(open) => !open && setPendingRestart(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('settings.reports.restartConfirmTitle', {
                course: pendingRestart?.courseName ?? '',
                name: pendingRestart?.learnerName ?? '',
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.reports.restartConfirmDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('settings.accounts.cancelButton')}</AlertDialogCancel>
            <AlertDialogAction disabled={restarting} onClick={() => void handleConfirmRestart()}>
              {t('settings.reports.restartButton')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {summary !== null && groups.some((g) => g.unrestrictedCount > 0) && (
        <p className="text-xs text-muted-foreground">
          {t('settings.reports.unrestrictedFootnote')}
        </p>
      )}
    </div>
  );
}
