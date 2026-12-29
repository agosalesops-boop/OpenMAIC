'use client';

import { useEffect, useState, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Plus,
  Copy,
  Check,
  ShieldCheck,
  GraduationCap,
  BookOpen,
  Pencil,
  KeyRound,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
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
import { useI18n } from '@/lib/hooks/use-i18n';
import type { AccountRole } from '@/lib/persistence/accounts';
import { BATCH_LABEL_MAX_LENGTH } from '@/lib/accounts/batch-label';
import {
  groupCoursesByFolder,
  type PickerCourse,
  type PickerFolder,
} from '@/lib/accounts/course-tree';
import { CoursePicker } from '@/components/admin/course-picker';
import {
  ALL_BATCHES,
  LEARNERS_PER_PAGE,
  LearnerFilterBar,
  ListPager,
  matchesLearnerFilter,
  pageCount,
} from '@/components/admin/list-filters';

/** Longest display name accepted when renaming (matches the server). */
const ACCOUNT_NAME_MAX_LENGTH = 100;

interface AccountRow {
  id: string;
  name: string;
  role: AccountRole;
  createdAt: string;
  revokedAt: string | null;
  batchLabel: string | null;
}

export function AccountsPanel() {
  const { t, locale } = useI18n();
  const [accounts, setAccounts] = useState<AccountRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<AccountRole>('learner');
  const [newBatch, setNewBatch] = useState('');
  const [creating, setCreating] = useState(false);

  const [generatedCode, setGeneratedCode] = useState<{
    name: string;
    code: string;
    /** true = a reset of an existing account, false = a brand-new account. */
    reset?: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const [pendingRevoke, setPendingRevoke] = useState<AccountRow | null>(null);
  const [revoking, setRevoking] = useState(false);

  const [pendingReset, setPendingReset] = useState<AccountRow | null>(null);
  const [resetting, setResetting] = useState(false);
  const [reactivatingId, setReactivatingId] = useState<string | null>(null);

  const [batchFor, setBatchFor] = useState<AccountRow | null>(null);
  const [batchDraft, setBatchDraft] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [nameQuery, setNameQuery] = useState('');
  const [batchFilter, setBatchFilter] = useState(ALL_BATCHES);
  const [page, setPage] = useState(0);
  const [savingBatch, setSavingBatch] = useState(false);

  const [coursesFor, setCoursesFor] = useState<AccountRow | null>(null);
  const [allCourses, setAllCourses] = useState<PickerCourse[] | null>(null);
  const [folders, setFolders] = useState<PickerFolder[]>([]);
  const [assignedIds, setAssignedIds] = useState<Set<string> | null>(null);
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [coursesLoadError, setCoursesLoadError] = useState(false);
  const [savingCourses, setSavingCourses] = useState(false);

  // Bulk assignment: tick learners, then add courses to all of them at once.
  const [selectedLearners, setSelectedLearners] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCourses, setBulkCourses] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);

  const loadAccounts = useCallback(() => {
    setLoadError(false);
    fetch('/api/accounts')
      .then((res) => {
        if (!res.ok) throw new Error('failed');
        return res.json();
      })
      .then((data: { accounts: AccountRow[] }) => setAccounts(data.accounts))
      .catch(() => {
        setLoadError(true);
        setAccounts([]);
      });
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  async function handleCreate() {
    const name = newName.trim();
    if (!name) {
      toast.error(t('settings.accounts.nameRequired'));
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, role: newRole, batchLabel: newBatch.trim() || null }),
      });
      if (!res.ok) throw new Error('failed');
      const data: { account: AccountRow; code: string } = await res.json();
      setAccounts((prev) => (prev ? [data.account, ...prev] : [data.account]));
      setGeneratedCode({ name: data.account.name, code: data.code });
      setNewName('');
      // Keep newBatch: cohorts are usually created back-to-back.
    } catch {
      toast.error(t('settings.accounts.createError'));
    } finally {
      setCreating(false);
    }
  }

  async function handleCopyGeneratedCode() {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable — the code is still visible to copy by hand.
    }
  }

  async function handleConfirmRevoke() {
    if (!pendingRevoke) return;
    setRevoking(true);
    try {
      const res = await fetch(`/api/accounts/${pendingRevoke.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('failed');
      setAccounts(
        (prev) =>
          prev?.map((a) =>
            a.id === pendingRevoke.id ? { ...a, revokedAt: new Date().toISOString() } : a,
          ) ?? null,
      );
      setPendingRevoke(null);
    } catch {
      toast.error(t('settings.accounts.revokeError'));
    } finally {
      setRevoking(false);
    }
  }

  async function handleConfirmReset() {
    if (!pendingReset) return;
    setResetting(true);
    try {
      const res = await fetch(`/api/accounts/${pendingReset.id}/reset-code`, { method: 'POST' });
      if (!res.ok) throw new Error('failed');
      const data: { code: string } = await res.json();
      setCopied(false);
      setGeneratedCode({ name: pendingReset.name, code: data.code, reset: true });
      setPendingReset(null);
    } catch {
      toast.error(t('settings.accounts.resetCodeError'));
    } finally {
      setResetting(false);
    }
  }

  async function handleReactivate(account: AccountRow) {
    setReactivatingId(account.id);
    try {
      const res = await fetch(`/api/accounts/${account.id}/reactivate`, { method: 'POST' });
      if (!res.ok) throw new Error('failed');
      setAccounts(
        (prev) => prev?.map((a) => (a.id === account.id ? { ...a, revokedAt: null } : a)) ?? null,
      );
      toast.success(t('settings.accounts.reactivateSuccess', { name: account.name }));
    } catch {
      toast.error(t('settings.accounts.reactivateError'));
    } finally {
      setReactivatingId(null);
    }
  }

  function openBatchDialog(account: AccountRow) {
    setBatchFor(account);
    setBatchDraft(account.batchLabel ?? '');
    setNameDraft(account.name);
  }

  async function handleSaveBatch(clear = false) {
    if (!batchFor) return;
    const name = nameDraft.trim();
    if (!name) {
      toast.error(t('settings.accounts.nameRequired'));
      return;
    }
    setSavingBatch(true);
    try {
      const res = await fetch(`/api/accounts/${batchFor.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(name !== batchFor.name ? { name } : {}),
          batchLabel: clear ? null : batchDraft.trim() || null,
        }),
      });
      if (res.status === 409) {
        toast.error(t('settings.accounts.nameTaken', { name }));
        return;
      }
      if (!res.ok) throw new Error('failed');
      const data: { account: AccountRow } = await res.json();
      setAccounts(
        (prev) => prev?.map((a) => (a.id === data.account.id ? data.account : a)) ?? null,
      );
      setBatchFor(null);
    } catch {
      toast.error(t('settings.accounts.batchSaveError'));
    } finally {
      setSavingBatch(false);
    }
  }

  /** Courses (with folder) and folders, for the folder-first picker. */
  async function loadCourseLibrary(): Promise<void> {
    const [stagesRes, foldersRes] = await Promise.all([
      fetch('/api/stages'),
      fetch('/api/folders'),
    ]);
    if (!stagesRes.ok) throw new Error('failed');
    const stagesData: { stages: { id: string; name: string; folderId?: string }[] } =
      await stagesRes.json();
    setAllCourses(
      stagesData.stages.map((s) => ({ id: s.id, name: s.name, folderId: s.folderId ?? null })),
    );
    // Folders are a convenience: without them every course shows under "Other".
    if (foldersRes.ok) {
      const foldersData: { folders?: PickerFolder[] } = await foldersRes.json();
      setFolders(
        (foldersData.folders ?? []).map((f) => ({ id: f.id, name: f.name, order: f.order })),
      );
    } else {
      setFolders([]);
    }
  }

  async function openCoursesDialog(account: AccountRow) {
    setCoursesFor(account);
    setAllCourses(null);
    setAssignedIds(null);
    setCoursesLoadError(false);
    try {
      const [, assignmentsRes, completionsRes] = await Promise.all([
        loadCourseLibrary(),
        fetch(`/api/accounts/${account.id}/assignments`),
        fetch(`/api/accounts/${account.id}/completions`),
      ]);
      if (!assignmentsRes.ok || !completionsRes.ok) throw new Error('failed');
      const assignmentsData: { stageIds: string[] } = await assignmentsRes.json();
      const completionsData: { completions: { stageId: string }[] } = await completionsRes.json();
      setAssignedIds(new Set(assignmentsData.stageIds));
      setCompletedIds(new Set(completionsData.completions.map((c) => c.stageId)));
    } catch {
      setCoursesLoadError(true);
    }
  }

  async function openBulkDialog() {
    setBulkCourses(new Set());
    setBulkOpen(true);
    setAllCourses(null);
    setCoursesLoadError(false);
    try {
      await loadCourseLibrary();
    } catch {
      setCoursesLoadError(true);
    }
  }

  async function handleConfirmBulk() {
    setBulkSaving(true);
    try {
      const res = await fetch('/api/accounts/bulk-assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: Array.from(selectedLearners),
          stageIds: Array.from(bulkCourses),
        }),
      });
      if (!res.ok) throw new Error('failed');
      toast.success(
        t('settings.accounts.bulkAssignSuccess', {
          courses: String(bulkCourses.size),
          learners: String(selectedLearners.size),
        }),
      );
      setBulkConfirm(false);
      setBulkOpen(false);
      setSelectedLearners(new Set());
    } catch {
      toast.error(t('settings.accounts.bulkAssignError'));
    } finally {
      setBulkSaving(false);
    }
  }

  const learnerRows = accounts?.filter((a) => a.role === 'learner') ?? [];
  // Name search + batch filter, then 20 rows per page.
  const filteredAccounts = (accounts ?? []).filter((a) =>
    matchesLearnerFilter(a, nameQuery, batchFilter),
  );
  const currentPage = Math.min(page, pageCount(filteredAccounts.length) - 1);
  const pagedAccounts = filteredAccounts.slice(
    currentPage * LEARNERS_PER_PAGE,
    (currentPage + 1) * LEARNERS_PER_PAGE,
  );
  // "Select all" covers the learners that match the filter (all pages).
  const activeLearnerIds = filteredAccounts
    .filter((a) => a.role === 'learner' && !a.revokedAt)
    .map((a) => a.id);
  const batchLabels = Array.from(
    new Set(learnerRows.map((a) => a.batchLabel).filter((b): b is string => !!b)),
  ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const hasUnlabelled = (accounts ?? []).some((a) => !a.batchLabel);
  const allActiveSelected =
    activeLearnerIds.length > 0 && activeLearnerIds.every((id) => selectedLearners.has(id));

  function toggleLearnerSelected(id: string, checked: boolean) {
    setSelectedLearners((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectBatch(label: string) {
    setSelectedLearners(
      new Set(learnerRows.filter((a) => !a.revokedAt && a.batchLabel === label).map((a) => a.id)),
    );
  }

  const courseGroups = allCourses ? groupCoursesByFolder(allCourses, folders) : [];

  async function handleSaveCourses() {
    if (!coursesFor || !assignedIds) return;
    setSavingCourses(true);
    try {
      const res = await fetch(`/api/accounts/${coursesFor.id}/assignments`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stageIds: Array.from(assignedIds) }),
      });
      if (!res.ok) throw new Error('failed');
      setCoursesFor(null);
    } catch {
      toast.error(t('settings.accounts.coursesSaveError'));
    } finally {
      setSavingCourses(false);
    }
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

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t('settings.accounts.description')}</p>

      {/* Create form */}
      <div className="flex items-end gap-2 rounded-lg border p-3">
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="new-account-name" className="text-xs">
            {t('settings.accounts.nameLabel')}
          </Label>
          <Input
            id="new-account-name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('settings.accounts.namePlaceholder')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreate();
              }
            }}
          />
        </div>
        <div className="w-36 space-y-1.5">
          <Label className="text-xs">{t('settings.accounts.roleLabel')}</Label>
          <Select value={newRole} onValueChange={(v) => setNewRole(v as AccountRole)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="learner">{t('settings.accounts.roleLearner')}</SelectItem>
              <SelectItem value="admin">{t('settings.accounts.roleAdmin')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="w-44 space-y-1.5">
          <Label htmlFor="new-account-batch" className="text-xs">
            {t('settings.accounts.batchLabel')}
          </Label>
          <Input
            id="new-account-batch"
            value={newBatch}
            maxLength={BATCH_LABEL_MAX_LENGTH}
            onChange={(e) => setNewBatch(e.target.value)}
            placeholder={t('settings.accounts.batchPlaceholder')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreate();
              }
            }}
          />
        </div>
        <Button onClick={handleCreate} disabled={creating} className="gap-1.5">
          <Plus className="h-4 w-4" />
          {t('settings.accounts.createButton')}
        </Button>
      </div>

      {/* Name search + batch filter + pages */}
      {(accounts?.length ?? 0) > 0 && (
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
          <ListPager page={currentPage} total={filteredAccounts.length} onPageChange={setPage} />
        </div>
      )}

      {/* Bulk selection toolbar */}
      {learnerRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value="" onValueChange={selectBatch}>
            <SelectTrigger className="h-8 w-48 text-xs" disabled={batchLabels.length === 0}>
              <SelectValue placeholder={t('settings.accounts.selectBatchPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {batchLabels.map((label) => (
                <SelectItem key={label} value={label}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selectedLearners.size > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setSelectedLearners(new Set())}
            >
              {t('settings.accounts.clearSelection')}
            </Button>
          )}
          <Button
            size="sm"
            className="ml-auto h-8 gap-1.5"
            disabled={selectedLearners.size === 0}
            onClick={() => void openBulkDialog()}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {t('settings.accounts.bulkAssignButton', { count: String(selectedLearners.size) })}
          </Button>
        </div>
      )}

      {/* Accounts table */}
      <div className="rounded-lg border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="w-8 px-3 py-2">
                <Checkbox
                  aria-label={t('settings.accounts.selectAllLearners')}
                  disabled={activeLearnerIds.length === 0}
                  checked={allActiveSelected}
                  onCheckedChange={(checked) =>
                    setSelectedLearners(checked === true ? new Set(activeLearnerIds) : new Set())
                  }
                />
              </th>
              <th className="text-left font-medium px-3 py-2">
                {t('settings.accounts.tableName')}
              </th>
              <th className="text-left font-medium px-3 py-2">
                {t('settings.accounts.tableRole')}
              </th>
              <th className="text-left font-medium px-3 py-2">
                {t('settings.accounts.tableBatch')}
              </th>
              <th className="text-left font-medium px-3 py-2">
                {t('settings.accounts.tableStatus')}
              </th>
              <th className="text-left font-medium px-3 py-2">
                {t('settings.accounts.tableCreated')}
              </th>
              <th className="text-right font-medium px-3 py-2">
                {t('settings.accounts.tableActions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {accounts === null && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                  …
                </td>
              </tr>
            )}
            {accounts !== null && accounts.length === 0 && !loadError && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                  {t('settings.accounts.emptyState')}
                </td>
              </tr>
            )}
            {loadError && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-destructive">
                  {t('settings.accounts.loadError')}
                </td>
              </tr>
            )}
            {accounts !== null && accounts.length > 0 && filteredAccounts.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                  {t('common.noMatches')}
                </td>
              </tr>
            )}
            {pagedAccounts.map((account) => (
              <tr key={account.id} className="border-t">
                <td className="px-3 py-2.5">
                  {account.role === 'learner' && (
                    <Checkbox
                      aria-label={t('settings.accounts.selectLearner', { name: account.name })}
                      checked={selectedLearners.has(account.id)}
                      onCheckedChange={(checked) =>
                        toggleLearnerSelected(account.id, checked === true)
                      }
                    />
                  )}
                </td>
                <td className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    className="group inline-flex items-center gap-1.5 rounded px-1 -mx-1 text-left hover:bg-muted/60"
                    onClick={() => openBatchDialog(account)}
                    title={t('settings.accounts.editTitle', { name: account.name })}
                  >
                    {account.name}
                    <Pencil className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
                  </button>
                </td>
                <td className="px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    {account.role === 'admin' ? (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    ) : (
                      <GraduationCap className="h-3.5 w-3.5" />
                    )}
                    {account.role === 'admin'
                      ? t('settings.accounts.roleAdmin')
                      : t('settings.accounts.roleLearner')}
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <button
                    type="button"
                    className="group inline-flex items-center gap-1.5 rounded px-1 -mx-1 text-left hover:bg-muted/60"
                    onClick={() => openBatchDialog(account)}
                    title={t('settings.accounts.batchEditTitle', { name: account.name })}
                  >
                    {account.batchLabel ? (
                      <span>{account.batchLabel}</span>
                    ) : (
                      <span className="text-muted-foreground italic">
                        {t('settings.accounts.batchNone')}
                      </span>
                    )}
                    <Pencil className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
                  </button>
                </td>
                <td className="px-3 py-2.5">
                  {account.revokedAt ? (
                    <Badge variant="destructive">{t('settings.accounts.statusRevoked')}</Badge>
                  ) : (
                    <Badge variant="secondary">{t('settings.accounts.statusActive')}</Badge>
                  )}
                </td>
                <td className="px-3 py-2.5 text-muted-foreground">
                  {formatDate(account.createdAt)}
                </td>
                <td className="px-3 py-2.5 text-right">
                  <div className="flex items-center justify-end gap-1">
                    {account.role === 'learner' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 gap-1"
                        onClick={() => void openCoursesDialog(account)}
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        {t('settings.accounts.coursesButton')}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 gap-1"
                      onClick={() => setPendingReset(account)}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      {t('settings.accounts.resetCodeButton')}
                    </Button>
                    {account.revokedAt ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2"
                        disabled={reactivatingId === account.id}
                        onClick={() => void handleReactivate(account)}
                      >
                        {t('settings.accounts.reactivateButton')}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-destructive hover:text-destructive"
                        onClick={() => setPendingRevoke(account)}
                      >
                        {t('settings.accounts.revokeButton')}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Generated-code dialog (shown exactly once, right after creation) */}
      <Dialog
        open={generatedCode !== null}
        onOpenChange={(open) => !open && setGeneratedCode(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {generatedCode?.reset
                ? t('settings.accounts.codeResetTitle')
                : t('settings.accounts.codeGeneratedTitle')}
            </DialogTitle>
            <DialogDescription>
              {generatedCode?.reset
                ? t('settings.accounts.codeResetNotice', { name: generatedCode?.name ?? '' })
                : t('settings.accounts.codeGeneratedNotice', { name: generatedCode?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs">{t('settings.accounts.codeLabel')}</Label>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2.5">
              <span className="flex-1 select-all font-mono text-sm tracking-wide">
                {generatedCode?.code}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2"
                onClick={handleCopyGeneratedCode}
              >
                {copied ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
          <Button className="w-full" onClick={() => setGeneratedCode(null)}>
            {t('settings.accounts.doneButton')}
          </Button>
        </DialogContent>
      </Dialog>

      {/* Batch edit dialog */}
      <Dialog open={batchFor !== null} onOpenChange={(open) => !open && setBatchFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('settings.accounts.editTitle', { name: batchFor?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>{t('settings.accounts.batchEditDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="edit-account-name" className="text-xs">
              {t('settings.accounts.nameLabel')}
            </Label>
            <Input
              id="edit-account-name"
              value={nameDraft}
              maxLength={ACCOUNT_NAME_MAX_LENGTH}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveBatch();
                }
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-account-batch" className="text-xs">
              {t('settings.accounts.batchLabel')}
            </Label>
            <Input
              id="edit-account-batch"
              value={batchDraft}
              maxLength={BATCH_LABEL_MAX_LENGTH}
              onChange={(e) => setBatchDraft(e.target.value)}
              placeholder={t('settings.accounts.batchPlaceholder')}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveBatch();
                }
              }}
            />
          </div>
          <div className="flex justify-end gap-2">
            {batchFor?.batchLabel && (
              <Button
                variant="ghost"
                className="mr-auto"
                disabled={savingBatch}
                onClick={() => void handleSaveBatch(true)}
              >
                {t('settings.accounts.batchClearButton')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setBatchFor(null)}>
              {t('settings.accounts.cancelButton')}
            </Button>
            <Button disabled={savingBatch} onClick={() => void handleSaveBatch()}>
              {t('settings.accounts.coursesSaveButton')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Revoke confirmation */}
      <AlertDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => !open && setPendingRevoke(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.accounts.revokeConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.accounts.revokeConfirmDescription', { name: pendingRevoke?.name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('settings.accounts.cancelButton')}</AlertDialogCancel>
            <AlertDialogAction disabled={revoking} onClick={handleConfirmRevoke}>
              {t('settings.accounts.revokeButton')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reset-code confirmation */}
      <AlertDialog
        open={pendingReset !== null}
        onOpenChange={(open) => !open && setPendingReset(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('settings.accounts.resetCodeConfirmTitle', { name: pendingReset?.name ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.accounts.resetCodeConfirmDescription', {
                name: pendingReset?.name ?? '',
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('settings.accounts.cancelButton')}</AlertDialogCancel>
            <AlertDialogAction disabled={resetting} onClick={handleConfirmReset}>
              {t('settings.accounts.resetCodeButton')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Course assignment dialog */}
      <Dialog open={coursesFor !== null} onOpenChange={(open) => !open && setCoursesFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('settings.accounts.coursesDialogTitle', { name: coursesFor?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>
              {t('settings.accounts.coursesDialogDescription', { name: coursesFor?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>

          {allCourses === null && !coursesLoadError && (
            <p className="py-6 text-center text-sm text-muted-foreground">…</p>
          )}
          {coursesLoadError && (
            <p className="py-6 text-center text-sm text-destructive">
              {t('settings.accounts.coursesLoadError')}
            </p>
          )}
          {allCourses !== null && allCourses.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t('settings.accounts.coursesEmptyState')}
            </p>
          )}
          {allCourses !== null && allCourses.length > 0 && assignedIds !== null && (
            <>
              {assignedIds.size === 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('settings.accounts.coursesUnrestrictedNote', { name: coursesFor?.name ?? '' })}
                </p>
              )}
              <CoursePicker
                groups={courseGroups}
                selected={assignedIds}
                onChange={setAssignedIds}
                completedIds={completedIds}
              />
            </>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCoursesFor(null)}>
              {t('settings.accounts.coursesCloseButton')}
            </Button>
            <Button
              onClick={handleSaveCourses}
              disabled={savingCourses || allCourses === null || assignedIds === null}
            >
              {t('settings.accounts.coursesSaveButton')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Bulk course assignment */}
      <Dialog open={bulkOpen} onOpenChange={(open) => !open && setBulkOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('settings.accounts.bulkDialogTitle', { count: String(selectedLearners.size) })}
            </DialogTitle>
            <DialogDescription>{t('settings.accounts.bulkDialogDescription')}</DialogDescription>
          </DialogHeader>
          {allCourses === null && !coursesLoadError && (
            <p className="py-6 text-center text-sm text-muted-foreground">…</p>
          )}
          {coursesLoadError && (
            <p className="py-6 text-center text-sm text-destructive">
              {t('settings.accounts.coursesLoadError')}
            </p>
          )}
          {allCourses !== null && allCourses.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t('settings.accounts.coursesEmptyState')}
            </p>
          )}
          {allCourses !== null && allCourses.length > 0 && (
            <CoursePicker groups={courseGroups} selected={bulkCourses} onChange={setBulkCourses} />
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setBulkOpen(false)}>
              {t('settings.accounts.cancelButton')}
            </Button>
            <Button disabled={bulkCourses.size === 0} onClick={() => setBulkConfirm(true)}>
              {t('settings.accounts.bulkAssignConfirmButton', { count: String(bulkCourses.size) })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={bulkConfirm} onOpenChange={(open) => !open && setBulkConfirm(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('settings.accounts.bulkConfirmTitle', {
                courses: String(bulkCourses.size),
                learners: String(selectedLearners.size),
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings.accounts.bulkConfirmDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('settings.accounts.cancelButton')}</AlertDialogCancel>
            <AlertDialogAction disabled={bulkSaving} onClick={handleConfirmBulk}>
              {t('settings.accounts.bulkAssignConfirmButton', { count: String(bulkCourses.size) })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
