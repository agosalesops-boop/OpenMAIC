'use client';

/**
 * Name search + batch filter + pager shared by the admin Learners and
 * Reports pages, so both filter and page the same way.
 */
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useI18n } from '@/lib/hooks/use-i18n';

/** Learners shown per page on the admin pages. */
export const LEARNERS_PER_PAGE = 20;

/** Select value meaning "no batch filter". */
export const ALL_BATCHES = '__all__';
/** Select value for learners without a batch label. */
export const NO_BATCH = '__none__';

/** Whether a learner passes the name search and batch filter. */
export function matchesLearnerFilter(
  learner: { name: string; batchLabel: string | null },
  nameQuery: string,
  batch: string,
): boolean {
  const q = nameQuery.trim().toLowerCase();
  if (q && !learner.name.toLowerCase().includes(q)) return false;
  if (batch === ALL_BATCHES) return true;
  if (batch === NO_BATCH) return !learner.batchLabel;
  return learner.batchLabel === batch;
}

/** Number of pages for `count` items (at least 1). */
export function pageCount(count: number): number {
  return Math.max(1, Math.ceil(count / LEARNERS_PER_PAGE));
}

export function LearnerFilterBar({
  nameQuery,
  onNameQueryChange,
  batch,
  onBatchChange,
  batchLabels,
  hasUnlabelled,
}: {
  nameQuery: string;
  onNameQueryChange: (value: string) => void;
  batch: string;
  onBatchChange: (value: string) => void;
  batchLabels: string[];
  hasUnlabelled: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={nameQuery}
          onChange={(e) => onNameQueryChange(e.target.value)}
          placeholder={t('common.searchName')}
          className="h-8 w-48 pl-7 text-xs"
        />
      </div>
      <Select value={batch} onValueChange={onBatchChange}>
        <SelectTrigger className="h-8 w-44 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_BATCHES}>{t('common.allBatches')}</SelectItem>
          {batchLabels.map((label) => (
            <SelectItem key={label} value={label}>
              {label}
            </SelectItem>
          ))}
          {hasUnlabelled && <SelectItem value={NO_BATCH}>{t('common.noBatch')}</SelectItem>}
        </SelectContent>
      </Select>
    </div>
  );
}

export function ListPager({
  page,
  total,
  onPageChange,
}: {
  /** 0-based page. */
  page: number;
  /** Total items after filtering. */
  total: number;
  onPageChange: (page: number) => void;
}) {
  const { t } = useI18n();
  if (total <= LEARNERS_PER_PAGE) return null;
  const pages = pageCount(total);
  const from = page * LEARNERS_PER_PAGE + 1;
  const to = Math.min(total, (page + 1) * LEARNERS_PER_PAGE);
  return (
    <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
      <span>
        {t('common.pageRange', { from: String(from), to: String(to), total: String(total) })}
      </span>
      <Button
        variant="outline"
        size="sm"
        className="h-7 w-7 p-0"
        aria-label={t('common.pagePrevious')}
        disabled={page <= 0}
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="h-7 w-7 p-0"
        aria-label={t('common.pageNext')}
        disabled={page >= pages - 1}
        onClick={() => onPageChange(page + 1)}
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
