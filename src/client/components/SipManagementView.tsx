import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  History,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  SkipForward,
  Sliders,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  computeScheduleDatesInRange,
  getAnnualizedSipAmount,
  getMonthlyEquivalentSipAmount,
  getNextScheduledSipDate,
  resolveGoalTimeline,
  resolveScheduleFundName,
} from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  DashboardSummary,
  FundType,
  GoalDoc,
  InvestmentDoc,
  SipFrequency,
  SipScheduleDoc,
  SipScheduleStatus,
  TransactionExecutionStatus,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { ActionButtonContent, useSubmitLock } from '../loadingUX.tsx';
import { SipModifyModal } from './SipModifyModal.tsx';

interface SipManagementViewProps {
  goals: GoalDoc[];
  dashboard: DashboardSummary;
  investments: InvestmentDoc[];
  sipSchedules: SipScheduleDoc[];
  currencyFormat: CurrencyFormat;
  onOpenNewGoal: () => void;
  onRefresh: () => Promise<void>;
}

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_NAMES = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function SipManagementView({
  goals,
  dashboard,
  investments,
  sipSchedules,
  currencyFormat,
  onOpenNewGoal,
  onRefresh,
}: SipManagementViewProps) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const nowDate = new Date();

  const [calYear, setCalYear] = useState(nowDate.getFullYear());
  const [calMonth, setCalMonth] = useState(nowDate.getMonth()); // 0..11
  const [statusFilter, setStatusFilter] = useState<'ALL' | SipScheduleStatus>('ALL');
  const [historyScheduleFilter, setHistoryScheduleFilter] = useState<string>('ALL');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | TransactionExecutionStatus>(
    'ALL'
  );
  const [runAsOfDate, setRunAsOfDate] = useState(todayIso);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(todayIso);
  const [runningScheduler, setRunningScheduler] = useState(false);
  const { isLocked: schedulerLocked, runLocked: runSchedulerLocked } = useSubmitLock();
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Schedule create/edit modal state
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [formGoalId, setFormGoalId] = useState(goals[0]?._id ?? '');
  const [formPortfolioName, setFormPortfolioName] = useState('');
  const [formSchemeName, setFormSchemeName] = useState('');
  const [formFundHouse, setFormFundHouse] = useState('');
  const [formFolioNumber, setFormFolioNumber] = useState('AUTO-SIP');
  const [formAssetAllocation, setFormAssetAllocation] = useState<'EQUITY' | 'DEBT'>('EQUITY');
  const [formAmount, setFormAmount] = useState('15000');
  const [formDayOfMonth, setFormDayOfMonth] = useState('5');
  const [formStartDate, setFormStartDate] = useState(todayIso);
  const [formEndDate, setFormEndDate] = useState('');
  const [formFrequency, setFormFrequency] = useState<SipFrequency>('MONTHLY');
  const [formNotes, setFormNotes] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Confirm execution modal state
  const [confirmTx, setConfirmTx] = useState<InvestmentDoc | null>(null);
  const [confirmAmount, setConfirmAmount] = useState('');
  const [confirmNav, setConfirmNav] = useState('');
  const [confirmUnits, setConfirmUnits] = useState('');
  const [confirmDate, setConfirmDate] = useState('');
  const [confirmSaving, setConfirmSaving] = useState(false);

  // Flexible Goal SIP Modification modal state
  const [modifyGoalTarget, setModifyGoalTarget] = useState<GoalDoc | null>(null);

  const goalMap = useMemo(() => new Map(goals.map((g) => [g._id, g])), [goals]);
  const summaryMap = useMemo(
    () => new Map(dashboard.goalSummaries.map((s) => [s.goalId, s])),
    [dashboard.goalSummaries]
  );

  const resolveDisplayFundName = useMemo(
    () =>
      (item: {
        goalId: string;
        schemeName?: string | null;
        portfolioName?: string | null;
        folioNumber?: string | null;
        assetAllocation?: 'EQUITY' | 'DEBT';
      }): string =>
        resolveScheduleFundName({
          goalName: goalMap.get(item.goalId)?.name,
          schemeName: item.schemeName,
          portfolioName: item.portfolioName,
          folioNumber: item.folioNumber,
          assetAllocation: item.assetAllocation,
          goalHoldings: dashboard.holdings,
          goalId: item.goalId,
        }),
    [dashboard.holdings, goalMap]
  );

  // Scheduled transactions generated by SIP Scheduler
  const scheduledEntries = useMemo(
    () =>
      investments
        .filter((i) => i.source === 'SIP_SCHEDULER' || Boolean(i.sipScheduleId))
        .sort((a, b) => (b.scheduledDate || b.date).localeCompare(a.scheduledDate || a.date)),
    [investments]
  );

  const pendingEntries = useMemo(
    () => scheduledEntries.filter((i) => i.executionStatus === 'PENDING'),
    [scheduledEntries]
  );
  const missedEntries = useMemo(
    () => scheduledEntries.filter((i) => i.executionStatus === 'MISSED'),
    [scheduledEntries]
  );

  // Aggregate KPI metrics
  const metrics = useMemo(() => {
    const active = sipSchedules.filter((s) => s.status === 'ACTIVE');
    const paused = sipSchedules.filter((s) => s.status === 'PAUSED');
    const completed = sipSchedules.filter((s) => s.status === 'COMPLETED');
    const totalActiveMonthly = active.reduce(
      (sum, s) => sum + getMonthlyEquivalentSipAmount(s.amount, s.frequency),
      0
    );
    const totalPlannedAnnual = active.reduce(
      (sum, s) => sum + getAnnualizedSipAmount(s.amount, s.frequency),
      0
    );
    const attentionCount = pendingEntries.length + missedEntries.length + paused.length;

    return {
      activeCount: active.length,
      pausedCount: paused.length,
      completedCount: completed.length,
      totalActiveMonthly,
      totalPlannedAnnual,
      attentionCount,
    };
  }, [sipSchedules, pendingEntries.length, missedEntries.length]);

  // Build calendar month occurrences combining active schedules + generated scheduled entries
  const calendarData = useMemo(() => {
    const monthStart = `${calYear}-${pad2(calMonth + 1)}-01`;
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const monthEnd = `${calYear}-${pad2(calMonth + 1)}-${pad2(daysInMonth)}`;
    const firstWeekday = new Date(calYear, calMonth, 1).getDay();

    const byDate = new Map<
      string,
      Array<{
        id: string;
        goalName: string;
        portfolioName: string;
        amount: number;
        assetAllocation: 'EQUITY' | 'DEBT';
        status: 'UPCOMING' | 'PENDING' | 'EXECUTED' | 'SKIPPED' | 'MISSED';
      }>
    >();

    // Index existing scheduled entries by scheduleId::date
    const entryMap = new Map<string, InvestmentDoc>();
    for (const entry of scheduledEntries) {
      const d = entry.scheduledDate || entry.date;
      if (entry.sipScheduleId) {
        entryMap.set(`${entry.sipScheduleId}::${d}`, entry);
      }
      if (d >= monthStart && d <= monthEnd) {
        const list = byDate.get(d) ?? [];
        list.push({
          id: entry._id,
          goalName: goalMap.get(entry.goalId)?.name ?? 'Goal',
          portfolioName: resolveDisplayFundName(entry),
          amount: entry.amount,
          assetAllocation: entry.fundType === 'EQUITY' ? 'EQUITY' : 'DEBT',
          status: entry.executionStatus ?? 'EXECUTED',
        });
        byDate.set(d, list);
      }
    }

    // Add future/upcoming occurrences from active schedules not yet generated
    for (const sched of sipSchedules) {
      if (sched.status !== 'ACTIVE') continue;
      const dates = computeScheduleDatesInRange(sched, monthStart, monthEnd, true);
      for (const d of dates) {
        if (entryMap.has(`${sched._id}::${d}`)) continue;
        const isSkipped = (sched.skippedDates ?? []).includes(d);
        const list = byDate.get(d) ?? [];
        list.push({
          id: `${sched._id}-${d}`,
          goalName: goalMap.get(sched.goalId)?.name ?? 'Goal',
          portfolioName: resolveDisplayFundName(sched),
          amount: sched.amount,
          assetAllocation: sched.assetAllocation,
          status: isSkipped ? 'SKIPPED' : 'UPCOMING',
        });
        byDate.set(d, list);
      }
    }

    return { daysInMonth, firstWeekday, byDate };
  }, [calYear, calMonth, sipSchedules, scheduledEntries, goalMap, resolveDisplayFundName]);

  // Next 60 days upcoming schedule timeline
  const upcomingList = useMemo(() => {
    const endHorizonDate = new Date();
    endHorizonDate.setDate(endHorizonDate.getDate() + 60);
    const horizonIso = endHorizonDate.toISOString().slice(0, 10);

    const items: Array<{
      key: string;
      date: string;
      schedule: SipScheduleDoc;
      goalName: string;
      status: 'UPCOMING' | 'PENDING' | 'EXECUTED' | 'SKIPPED' | 'MISSED';
    }> = [];

    const entryMap = new Map<string, InvestmentDoc>();
    for (const e of scheduledEntries) {
      if (e.sipScheduleId && (e.scheduledDate || e.date)) {
        entryMap.set(`${e.sipScheduleId}::${e.scheduledDate || e.date}`, e);
      }
    }

    for (const sched of sipSchedules) {
      if (sched.status !== 'ACTIVE') continue;
      const dates = computeScheduleDatesInRange(sched, todayIso, horizonIso, false);
      for (const d of dates.slice(0, 3)) {
        const existing = entryMap.get(`${sched._id}::${d}`);
        items.push({
          key: `${sched._id}::${d}`,
          date: d,
          schedule: sched,
          goalName: goalMap.get(sched.goalId)?.name ?? 'Goal',
          status: existing ? existing.executionStatus ?? 'EXECUTED' : 'UPCOMING',
        });
      }
    }
    return items.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10);
  }, [sipSchedules, scheduledEntries, goalMap, todayIso]);

  // Goal-wise SIP allocation comparison
  const goalAllocations = useMemo(() => {
    return goals.map((goal) => {
      const summary = summaryMap.get(goal._id);
      const goalScheds = sipSchedules.filter((s) => s.goalId === goal._id && s.status === 'ACTIVE');
      const scheduledMonthly = goalScheds.reduce(
        (sum, s) => sum + getMonthlyEquivalentSipAmount(s.amount, s.frequency),
        0
      );
      const equityScheduled = goalScheds
        .filter((s) => s.assetAllocation === 'EQUITY')
        .reduce((sum, s) => sum + getMonthlyEquivalentSipAmount(s.amount, s.frequency), 0);
      const debtScheduled = Math.max(0, scheduledMonthly - equityScheduled);
      const plannedMonthly = summary?.plannedMonthlySip ?? goal.initialMonthlySip;
      const actualMonthly = summary?.actualMonthlySip ?? 0;
      const isPaused = goal.sipControl?.status === 'PAUSED';

      return {
        goal,
        summary,
        plannedMonthly,
        scheduledMonthly,
        equityScheduled,
        debtScheduled,
        actualMonthly,
        activeSchedulesCount: goalScheds.length,
        isPaused,
        coveragePercent:
          plannedMonthly > 0 ? Math.min(100, Math.round((scheduledMonthly / plannedMonthly) * 100)) : 0,
      };
    });
  }, [goals, summaryMap, sipSchedules]);

  const filteredSchedules = useMemo(() => {
    if (statusFilter === 'ALL') return sipSchedules;
    return sipSchedules.filter((s) => s.status === statusFilter);
  }, [sipSchedules, statusFilter]);

  const filteredHistory = useMemo(() => {
    return scheduledEntries.filter((entry) => {
      if (historyScheduleFilter !== 'ALL' && entry.sipScheduleId !== historyScheduleFilter) {
        return false;
      }
      if (
        historyStatusFilter !== 'ALL' &&
        (entry.executionStatus ?? 'EXECUTED') !== historyStatusFilter
      ) {
        return false;
      }
      return true;
    });
  }, [scheduledEntries, historyScheduleFilter, historyStatusFilter]);

  const openCreateScheduleModal = (presetGoalId?: string) => {
    const gid = presetGoalId || goals[0]?._id || '';
    const goal = goalMap.get(gid);
    const matchingHolding = dashboard.holdings.find(
      (h) => h.status === 'ACTIVE' && h.goalId === gid && h.assetClass === 'EQUITY'
    );
    setEditingScheduleId(null);
    setFormGoalId(gid);
    setFormAssetAllocation('EQUITY');
    setFormSchemeName(matchingHolding?.schemeName ?? '');
    setFormPortfolioName('');
    setFormFundHouse(matchingHolding?.fundHouse ?? '');
    setFormFolioNumber(matchingHolding?.folioNumber ?? 'AUTO-SIP');
    setFormAmount(String(summaryMap.get(gid)?.plannedMonthlySip || goal?.initialMonthlySip || 10000));
    setFormDayOfMonth(
      String(
        goal?.sipControl?.sipDayOfMonth ??
          (goal?.startDate ? Math.max(1, Math.min(28, Number(goal.startDate.slice(8, 10)) || 5)) : 5)
      )
    );
    setFormStartDate(goal?.startDate ?? todayIso);
    const goalSipEnd = goal
      ? resolveGoalTimeline({
          type: goal.type,
          startDate: goal.startDate,
          endDate: goal.endDate,
          durationMonths: goal.durationMonths,
          durationYears: goal.durationYears,
          startYear: goal.startYear,
          targetYear: goal.targetYear,
          payoutDurationYears: goal.payoutDurationYears ?? 1,
        }).sipEndDate ??
        goal.endDate ??
        `${goal.targetYear}-12-31`
      : '';
    setFormEndDate(goalSipEnd);
    setFormFrequency('MONTHLY');
    setFormNotes('');
    setFormError(null);
    setScheduleModalOpen(true);
  };

  const openEditScheduleModal = (sched: SipScheduleDoc) => {
    setEditingScheduleId(sched._id);
    setFormGoalId(sched.goalId);
    const resolvedName = resolveDisplayFundName(sched);
    setFormSchemeName(resolvedName);
    setFormPortfolioName(sched.portfolioName === resolvedName ? '' : sched.portfolioName);
    setFormFundHouse(sched.fundHouse);
    setFormFolioNumber(sched.folioNumber);
    setFormAssetAllocation(sched.assetAllocation);
    setFormAmount(String(sched.amount));
    setFormDayOfMonth(String(sched.dayOfMonth));
    setFormStartDate(sched.startDate);
    setFormEndDate(sched.endDate ?? '');
    setFormFrequency(sched.frequency);
    setFormNotes(sched.notes);
    setFormError(null);
    setScheduleModalOpen(true);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formGoalId) {
      setFormError('Please select a financial goal first.');
      return;
    }
    const cleanScheme = formSchemeName.trim() || formPortfolioName.trim();
    if (!cleanScheme) {
      setFormError('Enter the mutual fund / scheme name.');
      return;
    }
    const isOldGenericPortfolio = /\s+(Equity|Debt)\s+Portfolio$/i.test(formPortfolioName.trim());
    const cleanPortfolio =
      !formPortfolioName.trim() || isOldGenericPortfolio ? cleanScheme : formPortfolioName.trim();

    setSavingSchedule(true);
    setFormError(null);
    try {
      const payload: Partial<SipScheduleDoc> = {
        goalId: formGoalId,
        portfolioName: cleanPortfolio,
        schemeName: cleanScheme,
        fundHouse: formFundHouse.trim() || 'Goal Portfolio',
        folioNumber: formFolioNumber.trim() || 'AUTO-SIP',
        assetAllocation: formAssetAllocation,
        fundType: (formAssetAllocation === 'DEBT' ? 'DEBT' : 'EQUITY') as FundType,
        amount: Math.max(0, Math.round(Number(formAmount) || 0)),
        dayOfMonth: Math.max(1, Math.min(28, Number(formDayOfMonth) || 5)),
        startDate: formStartDate,
        endDate: formEndDate.trim() ? formEndDate.trim() : null,
        frequency: formFrequency,
        notes: formNotes.trim(),
      };
      if (editingScheduleId) {
        await api.updateSipSchedule(editingScheduleId, payload);
        setBannerMessage(`Updated SIP schedule "${cleanScheme}".`);
      } else {
        await api.createSipSchedule(payload);
        setBannerMessage(
          `Created SIP schedule "${cleanScheme}" — due dates auto-queued as PENDING.`
        );
      }
      setScheduleModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save SIP schedule');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleTogglePauseSchedule = async (sched: SipScheduleDoc) => {
    setBusyId(sched._id);
    const label = resolveDisplayFundName(sched);
    try {
      const nextStatus: SipScheduleStatus = sched.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED';
      await api.updateSipSchedule(sched._id, { status: nextStatus });
      setBannerMessage(
        nextStatus === 'PAUSED'
          ? `Paused "${label}". No scheduled entries will be generated while paused.`
          : `Resumed "${label}".`
      );
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleSkipNext = async (sched: SipScheduleDoc) => {
    setBusyId(sched._id);
    const label = resolveDisplayFundName(sched);
    try {
      const res = await api.skipNextSipInstallment(sched._id);
      setBannerMessage(
        `Skipped next installment (${formatDateShort(res.skippedDate)}) for "${label}".`
      );
      await onRefresh();
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : 'Unable to skip next installment');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelSchedule = async (sched: SipScheduleDoc) => {
    setBusyId(sched._id);
    const label = resolveDisplayFundName(sched);
    try {
      await api.updateSipSchedule(sched._id, { status: 'CANCELLED' });
      setBannerMessage(
        `Cancelled "${label}". Historical executed investments remain untouched.`
      );
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSchedule = async (sched: SipScheduleDoc) => {
    setBusyId(sched._id);
    const label = resolveDisplayFundName(sched);
    try {
      await api.deleteSipSchedule(sched._id);
      setBannerMessage(`Deleted schedule "${label}".`);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleRunScheduler = () =>
    runSchedulerLocked(async () => {
      setRunningScheduler(true);
      setBannerMessage(null);
      try {
        const res = await api.runDueSipSchedules(runAsOfDate);
        setBannerMessage(
          res.generatedCount > 0
            ? `Generated ${res.generatedCount} PENDING SIP ${res.generatedCount === 1 ? 'entry' : 'entries'} up to ${formatDateShort(res.asOfDate)} (idempotent · awaiting execution confirmation).`
            : `All due SIP schedules up to ${formatDateShort(res.asOfDate)} are already up to date (0 duplicates).`
        );
        await onRefresh();
      } catch (err) {
        setBannerMessage(err instanceof Error ? err.message : 'Failed to run SIP scheduler');
      } finally {
        setRunningScheduler(false);
      }
    });

  const openConfirmModal = (entry: InvestmentDoc) => {
    setConfirmTx(entry);
    setConfirmAmount(String(entry.amount));
    setConfirmNav(entry.nav > 0 ? String(entry.nav) : '');
    setConfirmUnits(entry.units > 0 ? String(entry.units) : '');
    setConfirmDate(entry.date);
  };

  const handleConfirmExecution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTx) return;
    setConfirmSaving(true);
    try {
      const amt = Math.max(0, Number(confirmAmount) || confirmTx.amount);
      const navNum = Number(confirmNav) || 0;
      const unitsNum =
        Number(confirmUnits) || (navNum > 0 ? Number((amt / navNum).toFixed(4)) : 0);
      await api.updateInvestmentStatus(confirmTx._id, {
        status: 'EXECUTED',
        amount: amt,
        nav: navNum,
        units: unitsNum,
        date: confirmDate || confirmTx.date,
        note: 'Confirmed actual mutual fund / portfolio execution',
      });
      setConfirmTx(null);
      setBannerMessage(
        `Confirmed ₹${amt.toLocaleString('en-IN')} SIP as EXECUTED — portfolio holdings & invested totals updated.`
      );
      await onRefresh();
    } finally {
      setConfirmSaving(false);
    }
  };

  const handleQuickEntryStatus = async (
    entry: InvestmentDoc,
    status: TransactionExecutionStatus
  ) => {
    setBusyId(entry._id);
    try {
      await api.updateInvestmentStatus(entry._id, {
        status,
        note:
          status === 'MISSED'
            ? 'Marked missed — excluded from invested corpus'
            : status === 'SKIPPED'
              ? 'Marked skipped — excluded from invested corpus'
              : 'Status updated',
      });
      setBannerMessage(
        `Entry for ${formatDateShort(entry.scheduledDate || entry.date)} marked ${status}.`
      );
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  const heroFormatted = formatINR(metrics.totalActiveMonthly, currencyFormat);
  const heroFit = Math.max(5.5, heroFormatted.length * 0.62);

  return (
    <div className="w-full">
      {/* BAND 1: HERO COMMITMENTS */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-2.5 sm:gap-4">
          <div>
            <p className="font-mono text-[10px] sm:text-sm uppercase tracking-wider">
              <span className="sm:hidden">MONTHLY SIP · {metrics.activeCount} ACTIVE</span>
              <span className="hidden sm:inline">
                AUTOMATED SIP SCHEDULER · FLEXIBLE PLAN CONTROLS · AUDIT TRAIL
              </span>
            </p>
            <div className="mt-1 sm:mt-2 overflow-hidden">
              <span
                className="poster-hero-num tabular-nums"
                style={{ ['--hero-fit' as string]: heroFit }}
              >
                {heroFormatted}
              </span>
            </div>
            <p className="hidden sm:block mt-2 font-mono text-sm font-medium uppercase">
              ACTIVE MONTHLY SIP COMMITMENT · {metrics.activeCount} ACTIVE SCHEDULES ·{' '}
              {pendingEntries.length} PENDING CONFIRMATION
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="flex items-center border-2 border-[var(--ink)] bg-[var(--paper)]">
              <input
                type="date"
                value={runAsOfDate}
                onChange={(e) => setRunAsOfDate(e.target.value)}
                aria-label="Run scheduler as of date"
                className="px-2 py-1.5 sm:px-2.5 sm:py-2 font-mono text-xs bg-transparent min-h-[38px] sm:min-h-[42px] focus:outline-none"
              />
              <button
                type="button"
                disabled={runningScheduler || schedulerLocked}
                onClick={handleRunScheduler}
                className="poster-btn-ink inline-flex items-center gap-1 px-2.5 sm:px-3.5 text-[11px] sm:text-xs uppercase border-0 border-l-2 border-[var(--ink)] whitespace-nowrap"
              >
                <ActionButtonContent
                  busy={runningScheduler || schedulerLocked}
                  idleLabel="RUN SIPS"
                  busyLabel="RUNNING..."
                  idleIcon={<RefreshCw className="w-3.5 h-3.5" />}
                />
              </button>
            </div>
            <button
              type="button"
              onClick={() => openCreateScheduleModal()}
              disabled={goals.length === 0}
              className="poster-btn-primary inline-flex items-center gap-1 px-3 sm:px-4 text-[11px] sm:text-sm uppercase whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
              <span className="sm:hidden">NEW SIP</span>
              <span className="hidden sm:inline">NEW SIP SCHEDULE</span>
            </button>
          </div>
        </div>

        {/* 4 Key Stats (2x2 on mobile) */}
        <div className="mt-4 sm:mt-6 grid grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-2.5 sm:gap-x-8 sm:gap-y-4">
          <div className="pt-2 sm:pt-3 border-t-[2px] sm:border-t-[3px] border-[var(--ink)] flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[10px] sm:text-xs uppercase">ANNUAL</span>
            <span className="poster-stat-value">
              {formatINR(metrics.totalPlannedAnnual, currencyFormat)}
            </span>
          </div>
          <div className="pt-2 sm:pt-3 border-t-[2px] sm:border-t-[3px] border-[var(--ink)] flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[10px] sm:text-xs uppercase">PENDING</span>
            <span className="poster-stat-value">{pendingEntries.length}</span>
          </div>
          <div className="pt-2 sm:pt-3 border-t-[2px] sm:border-t-[3px] border-[var(--ink)] flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[10px] sm:text-xs uppercase">ATTENTION</span>
            <span className="poster-stat-value">{metrics.attentionCount}</span>
          </div>
          <div className="pt-2 sm:pt-3 border-t-[2px] sm:border-t-[3px] border-[var(--ink)] flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[10px] sm:text-xs uppercase">PAUSED/DONE</span>
            <span className="poster-stat-value">
              {metrics.pausedCount}/{metrics.completedCount}
            </span>
          </div>
        </div>
      </section>

      {bannerMessage && (
        <div className="bg-[var(--lime)] text-[var(--ink)] px-4 sm:px-8 py-3 border-b-[3px] border-[var(--ink)] flex items-center justify-between gap-4 font-mono text-xs font-bold uppercase">
          <span>● {bannerMessage}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            aria-label="Dismiss notification"
            className="p-1 border-2 border-[var(--ink)] bg-[var(--paper)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {goals.length === 0 ? (
        <section className="poster-band bg-[var(--paper)] text-[var(--ink)] text-center py-12">
          <p className="poster-display text-3xl uppercase">CREATE A GOAL TO SCHEDULE SIPS</p>
          <p className="mt-2 font-mono text-xs uppercase">
            EVERY AUTOMATED SIP SCHEDULE LINKS DIRECTLY TO A FINANCIAL GOAL &amp; PORTFOLIO.
          </p>
          <button
            type="button"
            onClick={onOpenNewGoal}
            className="mt-5 poster-btn-primary inline-flex items-center gap-2 px-6 text-sm uppercase"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            CREATE FIRST GOAL
          </button>
        </section>
      ) : (
        <>
          {/* BAND 2: SPLIT — UPCOMING SIP CALENDAR (INK) BESIDE PENDING ACTION QUEUE (YELLOW) */}
          <section className="w-full grid grid-cols-1 lg:grid-cols-12 border-b-[3px] border-[var(--ink)]">
            {/* Left (8 cols): Interactive SIP Calendar & Timeline on Ink */}
            <div className="on-ink lg:col-span-8 bg-[var(--ink)] text-[var(--paper)] px-4 py-5 sm:px-8 sm:py-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="poster-section-title text-[var(--paper)]">SIP CALENDAR</h2>
                  <p className="font-mono text-xs text-[var(--muted-ink)] uppercase mt-0.5">
                    UPCOMING &amp; GENERATED CONTRIBUTION DATES · {MONTH_NAMES[calMonth]} {calYear}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    aria-label="Previous month"
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCalYear(nowDate.getFullYear());
                      setCalMonth(nowDate.getMonth());
                    }}
                    className="min-h-[40px] px-3 border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)] font-mono text-xs uppercase"
                  >
                    TODAY
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    aria-label="Next month"
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] uppercase">
                <span className="inline-flex items-center gap-1.5 text-[var(--lime)]">
                  <span className="w-3 h-3 bg-[var(--lime)] inline-block" /> UPCOMING
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--yellow)]">
                  <span className="w-3 h-3 bg-[var(--yellow)] inline-block" /> PENDING
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--mint)]">
                  <span className="w-3 h-3 bg-[var(--mint)] inline-block" /> EXECUTED
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--vermilion)]">
                  <span className="w-3 h-3 bg-[var(--vermilion)] inline-block" /> MISSED / SKIPPED
                </span>
              </div>

              {/* Month Grid */}
              <div className="grid grid-cols-7 border-t-2 border-l-2 border-[#2A2A27]">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="py-2 px-2 text-center font-mono text-[10px] uppercase text-[var(--muted-ink)] border-r-2 border-b-2 border-[#2A2A27]"
                  >
                    {wd}
                  </div>
                ))}
                {Array.from({ length: calendarData.firstWeekday }).map((_, i) => (
                  <div
                    key={`pad-${i}`}
                    className="min-h-[72px] sm:min-h-[82px] border-r-2 border-b-2 border-[#2A2A27] bg-[#161614]"
                  />
                ))}
                {Array.from({ length: calendarData.daysInMonth }).map((_, idx) => {
                  const day = idx + 1;
                  const iso = `${calYear}-${pad2(calMonth + 1)}-${pad2(day)}`;
                  const events = calendarData.byDate.get(iso) ?? [];
                  const isToday = iso === todayIso;
                  const isSelected = iso === selectedCalendarDate;
                  return (
                    <button
                      type="button"
                      key={iso}
                      onClick={() => setSelectedCalendarDate(iso)}
                      className={`min-h-[54px] sm:min-h-[82px] p-1 sm:p-1.5 border-r-2 border-b-2 border-[#2A2A27] flex flex-col justify-between text-left ${
                        isSelected
                          ? 'bg-[#252521] outline outline-2 outline-[var(--lime)] -outline-offset-2'
                          : isToday
                            ? 'bg-[#1F1F1B] outline outline-2 outline-[var(--yellow)] -outline-offset-2'
                            : ''
                      }`}
                    >
                      <span
                        className={`font-mono text-[11px] font-bold ${
                          isToday ? 'text-[var(--lime)]' : 'text-[var(--paper)]'
                        }`}
                      >
                        {pad2(day)}
                      </span>
                      {/* Mobile compact status dots */}
                      <div className="sm:hidden flex flex-wrap gap-1 mt-1">
                        {events.slice(0, 4).map((ev) => {
                          const bg =
                            ev.status === 'EXECUTED'
                              ? 'bg-[var(--mint)]'
                              : ev.status === 'PENDING'
                                ? 'bg-[var(--yellow)]'
                                : ev.status === 'MISSED' || ev.status === 'SKIPPED'
                                  ? 'bg-[var(--vermilion)]'
                                  : 'bg-[var(--lime)]';
                          return <span key={ev.id} className={`w-2 h-2 ${bg} inline-block`} />;
                        })}
                      </div>
                      {/* Tablet/Desktop compact labels */}
                      <div className="hidden sm:block space-y-1 mt-1 w-full">
                        {events.slice(0, 2).map((ev) => {
                          const bg =
                            ev.status === 'EXECUTED'
                              ? 'bg-[var(--mint)] text-[var(--ink)]'
                              : ev.status === 'PENDING'
                                ? 'bg-[var(--yellow)] text-[var(--ink)]'
                                : ev.status === 'MISSED' || ev.status === 'SKIPPED'
                                  ? 'bg-[var(--vermilion)] text-[var(--ink)]'
                                  : 'bg-[var(--lime)] text-[var(--ink)]';
                          return (
                            <div
                              key={ev.id}
                              title={`${ev.goalName} · ${ev.portfolioName} · ${formatINR(ev.amount, 'FULL')} (${ev.status})`}
                              className={`${bg} px-1 py-0.5 font-mono text-[10px] font-bold truncate leading-tight`}
                            >
                              {formatINR(ev.amount, 'COMPACT')}
                            </div>
                          );
                        })}
                        {events.length > 2 && (
                          <span className="block font-mono text-[9px] text-[var(--lime)]">
                            +{events.length - 2} MORE
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Mobile Day Agenda Panel (tap any calendar date above) */}
              {(() => {
                const selectedEvents = calendarData.byDate.get(selectedCalendarDate) ?? [];
                return (
                  <div className="sm:hidden p-3 border-2 border-[#2A2A27] bg-[#161614] space-y-2">
                    <div className="font-mono text-[11px] uppercase text-[var(--lime)] flex items-center justify-between">
                      <span>SELECTED: {formatDateShort(selectedCalendarDate)}</span>
                      <span>{selectedEvents.length} SIP(S)</span>
                    </div>
                    {selectedEvents.length === 0 ? (
                      <p className="font-mono text-xs text-[var(--muted-ink)]">
                        NO SCHEDULED SIPS ON THIS DATE. TAP ANOTHER DAY WITH DOTS ABOVE.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="p-2 border border-[#2A2A27] flex items-center justify-between gap-2 font-mono text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-sans font-extrabold text-xs text-[var(--paper)] truncate">
                                {ev.portfolioName}
                              </div>
                              <div className="text-[10px] text-[var(--muted-ink)] uppercase">
                                {ev.goalName} · {ev.status}
                              </div>
                            </div>
                            <strong className="text-[var(--lime)] tabular-nums shrink-0">
                              {formatINR(ev.amount, 'FULL')}
                            </strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Upcoming 60-Day Timeline Strip */}
              <div className="pt-2">
                <p className="font-mono text-xs uppercase text-[var(--lime)] mb-2">
                  NEXT SCHEDULED CONTRIBUTIONS (60 DAYS)
                </p>
                {upcomingList.length === 0 ? (
                  <p className="font-mono text-xs text-[var(--muted-ink)]">
                    NO UPCOMING ACTIVE SIP SCHEDULES IN THE NEXT 60 DAYS.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {upcomingList.slice(0, 6).map((item) => (
                      <div
                        key={item.key}
                        className="p-3 border-2 border-[#2A2A27] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] text-[var(--lime)] block">
                            {formatDateShort(item.date)} · {item.schedule.frequency}
                          </span>
                          <span className="font-extrabold text-xs uppercase block truncate">
                            {item.goalName} — {resolveDisplayFundName(item.schedule)}
                          </span>
                        </div>
                        <span className="font-mono text-sm font-bold tabular-nums shrink-0 text-[var(--paper)]">
                          {formatINR(item.schedule.amount, 'FULL')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right (4 cols): Pending & Missed Action Queue on Yellow */}
            <aside className="lg:col-span-4 bg-[var(--yellow)] text-[var(--ink)] px-4 py-5 sm:px-6 sm:py-6 border-t-[3px] lg:border-t-0 lg:border-l-[3px] border-[var(--ink)] flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <h2 className="poster-section-title">PENDING SIPS</h2>
                  <span className="font-mono text-xs uppercase font-bold">
                    {pendingEntries.length} DUE
                  </span>
                </div>
                <p className="font-mono text-[11px] uppercase pb-3 border-b-[3px] border-[var(--ink)]">
                  AUTO-GENERATED ENTRIES STAY PENDING UNTIL YOU CONFIRM ACTUAL EXECUTION. THEY DO
                  NOT INFLATE INVESTED CORPUS UNTIL CONFIRMED.
                </p>

                {pendingEntries.length === 0 && missedEntries.length === 0 ? (
                  <div className="py-8 text-center">
                    <Clock className="w-7 h-7 mx-auto mb-2" />
                    <p className="font-extrabold text-sm uppercase">NO PENDING INSTALLMENTS</p>
                    <p className="font-mono text-xs mt-1">
                      CREATE A SCHEDULE OR USE &ldquo;RUN DUE SIPS&rdquo; TO GENERATE DUE ENTRIES.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y-2 divide-[var(--ink)]">
                    {pendingEntries.map((entry) => (
                      <div key={entry._id} className="py-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono text-[11px] font-bold uppercase block">
                              ▲ PENDING · {formatDateShort(entry.scheduledDate || entry.date)}
                            </span>
                            <p className="font-extrabold text-sm leading-tight truncate">
                              {goalMap.get(entry.goalId)?.name ?? 'Goal'} ·{' '}
                              {resolveDisplayFundName(entry)}
                            </p>
                          </div>
                          <span className="poster-display text-xl tabular-nums shrink-0">
                            {formatINR(entry.amount, 'FULL')}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === entry._id}
                            onClick={() => openConfirmModal(entry)}
                            className="min-h-[36px] px-2.5 border-2 border-[var(--ink)] bg-[var(--lime)] text-[var(--ink)] text-[11px] font-extrabold uppercase inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                            CONFIRM EXECUTED
                          </button>
                          <button
                            type="button"
                            disabled={busyId === entry._id}
                            onClick={() => handleQuickEntryStatus(entry, 'SKIPPED')}
                            className="min-h-[36px] px-2.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--mint)] text-[11px] font-extrabold uppercase"
                          >
                            SKIP
                          </button>
                          <button
                            type="button"
                            disabled={busyId === entry._id}
                            onClick={() => handleQuickEntryStatus(entry, 'MISSED')}
                            className="min-h-[36px] px-2.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] text-[11px] font-extrabold uppercase"
                          >
                            MISSED
                          </button>
                        </div>
                      </div>
                    ))}

                    {missedEntries.slice(0, 4).map((entry) => (
                      <div key={entry._id} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold uppercase text-[var(--loss)]">
                            ▼ MISSED · {formatDateShort(entry.scheduledDate || entry.date)}
                          </span>
                          <span className="font-mono text-xs font-bold tabular-nums">
                            {formatINR(entry.amount, 'FULL')}
                          </span>
                        </div>
                        <p className="font-extrabold text-xs truncate">
                          {goalMap.get(entry.goalId)?.name ?? 'Goal'} —{' '}
                          {resolveDisplayFundName(entry)}
                        </p>
                        <button
                          type="button"
                          onClick={() => openConfirmModal(entry)}
                          className="min-h-[32px] px-2.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] text-[10px] font-extrabold uppercase"
                        >
                          LOG LATE EXECUTION
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {missedEntries.length > 0 && (
                <div className="pt-3 border-t-[3px] border-[var(--ink)] font-mono text-[11px] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {missedEntries.length} MISSED SIP{missedEntries.length > 1 ? 'S' : ''} — NEVER
                    COUNTED AS INVESTED.
                  </span>
                </div>
              )}
            </aside>
          </section>

          {/* BAND 3: GOAL-WISE SIP ALLOCATION & FLEXIBLE MODIFIER (PAPER) */}
          <section className="poster-band bg-[var(--paper)] text-[var(--ink)] space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="poster-section-title">GOAL-WISE SIP ALLOCATION</h2>
              <span className="font-mono text-xs uppercase">
                MODIFY ANY GOAL&apos;S SIP AMOUNT, PAUSE, OR SKIP MONTHS ANYTIME
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 border-t-[3px] border-l-[3px] border-[var(--ink)]">
              {goalAllocations.map((item) => (
                <div
                  key={item.goal._id}
                  className="p-5 bg-[var(--paper)] border-r-[3px] border-b-[3px] border-[var(--ink)] flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] uppercase">
                        {item.goal.type} · TARGET {item.goal.targetYear} ·{' '}
                        {item.isPaused ? '▼ SIP PAUSED' : '● SIP ACTIVE'} · DAY{' '}
                        {item.goal.sipControl?.sipDayOfMonth ?? 5}
                      </p>
                      <h3 className="font-extrabold text-lg uppercase truncate mt-0.5">
                        {item.goal.name}
                      </h3>
                    </div>
                    <span className="font-mono text-xs font-bold uppercase whitespace-nowrap">
                      {item.activeSchedulesCount} AUTO
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-3 border-t-2 border-[var(--ink)] font-mono text-xs tabular-nums">
                    <div>
                      <span className="block text-[10px] uppercase">PLANNED /MO</span>
                      <strong className="text-sm sm:text-base">
                        {formatINR(item.plannedMonthly, 'FULL')}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase">SCHEDULED /MO</span>
                      <strong className="text-sm sm:text-base">
                        {formatINR(item.scheduledMonthly, 'FULL')}
                      </strong>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] uppercase">ACTUAL AVG /MO</span>
                      <strong className="text-sm sm:text-base">
                        {formatINR(item.actualMonthly, 'FULL')}
                      </strong>
                    </div>
                  </div>

                  {/* Scheduled Equity vs Debt Split Bar */}
                  <div className="space-y-1">
                    <div className="h-3 w-full border-2 border-[var(--ink)] bg-[var(--paper)] flex">
                      {item.scheduledMonthly > 0 ? (
                        <>
                          <div
                            className="bg-[var(--vermilion)]"
                            style={{
                              width: `${Math.round((item.equityScheduled / item.scheduledMonthly) * 100)}%`,
                            }}
                          />
                          <div
                            className="bg-[var(--lilac)]"
                            style={{
                              width: `${Math.round((item.debtScheduled / item.scheduledMonthly) * 100)}%`,
                            }}
                          />
                        </>
                      ) : null}
                    </div>
                    <div className="flex justify-between font-mono text-[10px] uppercase">
                      <span>
                        AUTO EQ {formatINR(item.equityScheduled, 'FULL')} · DT{' '}
                        {formatINR(item.debtScheduled, 'FULL')}
                      </span>
                      <span>{item.coveragePercent}% OF PLAN SCHEDULED</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t-2 border-[var(--ink)]">
                    <button
                      type="button"
                      onClick={() => setModifyGoalTarget(item.goal)}
                      className="poster-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 px-3 text-xs uppercase whitespace-nowrap"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      MODIFY GOAL SIP
                    </button>
                    <button
                      type="button"
                      onClick={() => openCreateScheduleModal(item.goal._id)}
                      className="poster-btn-secondary inline-flex items-center justify-center gap-1 px-3 text-xs uppercase whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 stroke-[3]" />
                      AUTO SCHEDULE
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* BAND 4: AUTOMATED SIP SCHEDULES TABLE (MINT) */}
          <section className="poster-band bg-[var(--mint)] text-[var(--ink)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="poster-section-title">AUTOMATED SIP SCHEDULES</h2>
                <p className="font-mono text-xs uppercase mt-0.5">
                  {filteredSchedules.length} SCHEDULES SHOWN · INDEPENDENT OF GOAL PROJECTION
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`min-h-[40px] px-3 border-2 border-[var(--ink)] font-mono text-xs font-extrabold uppercase ${
                      statusFilter === st
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Card Layout for Automated SIP Schedules */}
            <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)]">
              {filteredSchedules.length === 0 ? (
                <div className="py-10 text-center font-mono text-xs uppercase">
                  NO SIP SCHEDULES IN THIS VIEW. CLICK &ldquo;NEW SIP SCHEDULE&rdquo; TO CONFIGURE ONE.
                </div>
              ) : (
                filteredSchedules.map((sched) => {
                  const nextDate = getNextScheduledSipDate(sched, todayIso);
                  const isPaused = sched.status === 'PAUSED';
                  const isActive = sched.status === 'ACTIVE';
                  return (
                    <div key={sched._id} className="py-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] uppercase">
                            {goalMap.get(sched.goalId)?.name ?? 'Goal'} · {sched.assetAllocation}
                          </div>
                          <div className="font-extrabold text-sm leading-snug">
                            {resolveDisplayFundName(sched)}
                          </div>
                          <div className="font-mono text-[10px] uppercase mt-0.5">
                            {sched.frequency} DAY {sched.dayOfMonth} · NEXT{' '}
                            {nextDate ? formatDateShort(nextDate) : '—'}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-extrabold text-sm tabular-nums">
                            {formatINR(sched.amount, 'FULL')}
                          </div>
                          <div
                            className={`font-mono text-[10px] font-bold uppercase ${
                              sched.status === 'ACTIVE'
                                ? 'text-[var(--gain)]'
                                : sched.status === 'CANCELLED'
                                  ? 'text-[var(--loss)]'
                                  : ''
                            }`}
                          >
                            {sched.status}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditScheduleModal(sched)}
                          className="min-h-[44px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[11px] font-bold uppercase inline-flex items-center justify-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          EDIT
                        </button>
                        {(isActive || isPaused) && (
                          <button
                            type="button"
                            disabled={busyId === sched._id}
                            onClick={() => handleTogglePauseSchedule(sched)}
                            className="min-h-[44px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] font-mono text-[11px] font-bold uppercase inline-flex items-center justify-center gap-1"
                          >
                            {isPaused ? (
                              <>
                                <PlayCircle className="w-3.5 h-3.5" />
                                RESUME
                              </>
                            ) : (
                              <>
                                <PauseCircle className="w-3.5 h-3.5" />
                                PAUSE
                              </>
                            )}
                          </button>
                        )}
                        {isActive && (
                          <button
                            type="button"
                            disabled={busyId === sched._id}
                            onClick={() => handleSkipNext(sched)}
                            className="min-h-[44px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] font-mono text-[11px] font-bold uppercase inline-flex items-center justify-center gap-1"
                          >
                            <SkipForward className="w-3.5 h-3.5" />
                            SKIP
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setHistoryScheduleFilter(sched._id)}
                          className="min-h-[44px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lilac)] font-mono text-[11px] font-bold uppercase inline-flex items-center justify-center gap-1"
                        >
                          <History className="w-3.5 h-3.5" />
                          LOG
                        </button>
                        {sched.status !== 'CANCELLED' && sched.status !== 'COMPLETED' && (
                          <button
                            type="button"
                            disabled={busyId === sched._id}
                            onClick={() => handleCancelSchedule(sched)}
                            className="min-h-[44px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] font-mono text-[11px] font-bold uppercase inline-flex items-center justify-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            STOP
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === sched._id}
                          onClick={() => handleDeleteSchedule(sched)}
                          aria-label={`Delete schedule ${resolveDisplayFundName(sched)} mobile`}
                          className="min-h-[44px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] font-mono text-[11px] font-bold uppercase inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          DEL
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table Layout */}
            <div className="hidden md:block overflow-x-auto border-t-[3px] border-[var(--ink)]">
              <table className="w-full text-left border-collapse text-xs min-w-[880px]">
                <thead>
                  <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                    <th className="py-3 pr-3">GOAL &amp; FUND</th>
                    <th className="py-3 px-3">ASSET</th>
                    <th className="py-3 px-3 text-right">AMOUNT</th>
                    <th className="py-3 px-3">CADENCE</th>
                    <th className="py-3 px-3">NEXT DATE</th>
                    <th className="py-3 px-3">STATUS</th>
                    <th className="py-3 pl-3 text-right">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSchedules.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center font-mono text-xs uppercase">
                        NO SIP SCHEDULES IN THIS VIEW. CLICK &ldquo;NEW SIP SCHEDULE&rdquo; TO
                        CONFIGURE ONE.
                      </td>
                    </tr>
                  ) : (
                    filteredSchedules.map((sched) => {
                      const nextDate = getNextScheduledSipDate(sched, todayIso);
                      const isPaused = sched.status === 'PAUSED';
                      const isActive = sched.status === 'ACTIVE';
                      return (
                        <tr key={sched._id} className="border-b-2 border-[var(--ink)]">
                          <td className="py-3.5 pr-3">
                            <div className="font-extrabold text-sm uppercase">
                              {goalMap.get(sched.goalId)?.name ?? 'Goal'}
                            </div>
                            <div className="font-mono text-[11px]">
                              {resolveDisplayFundName(sched)} · {sched.folioNumber}
                            </div>
                            <div className="font-mono text-[10px]">
                              {formatDateShort(sched.startDate)} →{' '}
                              {sched.endDate ? formatDateShort(sched.endDate) : 'OPEN-ENDED'}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 font-mono font-bold uppercase whitespace-nowrap">
                            {sched.assetAllocation}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono font-bold text-sm tabular-nums whitespace-nowrap">
                            {formatINR(sched.amount, 'FULL')}
                          </td>
                          <td className="py-3.5 px-3 font-mono whitespace-nowrap">
                            <div>{sched.frequency}</div>
                            <div className="text-[10px]">DAY {sched.dayOfMonth}</div>
                          </td>
                          <td className="py-3.5 px-3 font-mono whitespace-nowrap tabular-nums">
                            {nextDate ? formatDateShort(nextDate) : '—'}
                          </td>
                          <td className="py-3.5 px-3 font-mono font-bold uppercase whitespace-nowrap">
                            <span
                              className={
                                sched.status === 'ACTIVE'
                                  ? 'text-[var(--gain)]'
                                  : sched.status === 'CANCELLED'
                                    ? 'text-[var(--loss)]'
                                    : ''
                              }
                            >
                              {sched.status === 'ACTIVE'
                                ? '● ACTIVE'
                                : sched.status === 'PAUSED'
                                  ? '▲ PAUSED'
                                  : sched.status === 'COMPLETED'
                                    ? '✓ COMPLETED'
                                    : '▼ CANCELLED'}
                            </span>
                          </td>
                          <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditScheduleModal(sched)}
                                title="Edit SIP Schedule"
                                className="min-h-[36px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" />
                                EDIT
                              </button>
                              {(isActive || isPaused) && (
                                <button
                                  type="button"
                                  disabled={busyId === sched._id}
                                  onClick={() => handleTogglePauseSchedule(sched)}
                                  className="min-h-[36px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1"
                                >
                                  {isPaused ? (
                                    <>
                                      <PlayCircle className="w-3 h-3" />
                                      RESUME
                                    </>
                                  ) : (
                                    <>
                                      <PauseCircle className="w-3 h-3" />
                                      PAUSE
                                    </>
                                  )}
                                </button>
                              )}
                              {isActive && (
                                <button
                                  type="button"
                                  disabled={busyId === sched._id}
                                  onClick={() => handleSkipNext(sched)}
                                  title="Skip next installment"
                                  className="min-h-[36px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1"
                                >
                                  <SkipForward className="w-3 h-3" />
                                  SKIP
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setHistoryScheduleFilter(sched._id)}
                                title="Filter history by this schedule"
                                className="min-h-[36px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lilac)] font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1"
                              >
                                <History className="w-3 h-3" />
                                LOG
                              </button>
                              {sched.status !== 'CANCELLED' && sched.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  disabled={busyId === sched._id}
                                  onClick={() => handleCancelSchedule(sched)}
                                  title="Cancel schedule"
                                  className="min-h-[36px] px-2 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1"
                                >
                                  <XCircle className="w-3 h-3" />
                                  STOP
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyId === sched._id}
                                onClick={() => handleDeleteSchedule(sched)}
                                aria-label={`Delete schedule ${resolveDisplayFundName(sched)}`}
                                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* BAND 5: SIP EXECUTION HISTORY & AUDIT TRAIL (LILAC) */}
          <section className="poster-band bg-[var(--lilac)] text-[var(--ink)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="poster-section-title">SIP EXECUTION AUDIT TRAIL</h2>
                <p className="font-mono text-xs uppercase mt-0.5">
                  SCHEDULED ENTRIES GENERATED BY AUTOMATED SCHEDULER · {filteredHistory.length} RECORDS
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {historyScheduleFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setHistoryScheduleFilter('ALL')}
                    className="min-h-[40px] px-3 border-2 border-[var(--ink)] bg-[var(--yellow)] font-mono text-xs font-extrabold uppercase"
                  >
                    CLEAR SCHEDULE FILTER ×
                  </button>
                )}
                {(['ALL', 'PENDING', 'EXECUTED', 'SKIPPED', 'MISSED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setHistoryStatusFilter(st)}
                    className={`min-h-[40px] px-3 border-2 border-[var(--ink)] font-mono text-xs font-extrabold uppercase ${
                      historyStatusFilter === st
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Card Layout for Execution Audit Trail */}
            <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)]">
              {filteredHistory.length === 0 ? (
                <div className="py-8 text-center font-mono text-xs uppercase">
                  NO GENERATED SCHEDULED SIP ENTRIES YET.
                </div>
              ) : (
                filteredHistory.map((entry) => {
                  const st = entry.executionStatus ?? 'EXECUTED';
                  const latestAudit =
                    entry.auditTrail && entry.auditTrail.length > 0
                      ? entry.auditTrail[entry.auditTrail.length - 1]
                      : null;
                  return (
                    <div key={entry._id} className="py-3.5 space-y-2 font-mono text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] uppercase tabular-nums">
                            {formatDateShort(entry.scheduledDate || entry.date)} ·{' '}
                            {goalMap.get(entry.goalId)?.name ?? 'Goal'}
                          </div>
                          <div className="font-sans font-extrabold text-sm leading-snug">
                            {resolveDisplayFundName(entry)}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <strong className="tabular-nums">
                            {formatINR(entry.amount, 'FULL')}
                          </strong>
                          <div
                            className={`text-[10px] font-bold uppercase ${
                              st === 'EXECUTED'
                                ? 'text-[var(--gain)]'
                                : st === 'MISSED'
                                  ? 'text-[var(--loss)]'
                                  : ''
                            }`}
                          >
                            {st}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--ink)]/25">
                        <span className="text-[11px] truncate">
                          {latestAudit
                            ? `${latestAudit.action} · ${latestAudit.note || ''}`
                            : entry.notes}
                        </span>
                        {st !== 'EXECUTED' ? (
                          <button
                            type="button"
                            onClick={() => openConfirmModal(entry)}
                            className="min-h-[44px] px-3 border-2 border-[var(--ink)] bg-[var(--lime)] text-[11px] font-extrabold uppercase shrink-0"
                          >
                            CONFIRM
                          </button>
                        ) : (
                          <span className="text-[10px] uppercase text-[var(--gain)] shrink-0">
                            IN PORTFOLIO
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table Layout */}
            <div className="hidden md:block overflow-x-auto border-t-[3px] border-[var(--ink)]">
              <table className="w-full text-left border-collapse text-xs min-w-[760px]">
                <thead>
                  <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                    <th className="py-3 pr-3">SCHEDULED DATE</th>
                    <th className="py-3 px-3">GOAL &amp; FUND</th>
                    <th className="py-3 px-3 text-right">AMOUNT</th>
                    <th className="py-3 px-3">STATUS</th>
                    <th className="py-3 px-3">LATEST AUDIT LOG</th>
                    <th className="py-3 pl-3 text-right">ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center font-mono text-xs uppercase">
                        NO GENERATED SCHEDULED SIP ENTRIES YET.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((entry) => {
                      const st = entry.executionStatus ?? 'EXECUTED';
                      const latestAudit =
                        entry.auditTrail && entry.auditTrail.length > 0
                          ? entry.auditTrail[entry.auditTrail.length - 1]
                          : null;
                      return (
                        <tr key={entry._id} className="border-b-2 border-[var(--ink)]">
                          <td className="py-3 pr-3 font-mono font-bold whitespace-nowrap tabular-nums">
                            {formatDateShort(entry.scheduledDate || entry.date)}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-extrabold uppercase">
                              {goalMap.get(entry.goalId)?.name ?? 'Goal'}
                            </div>
                            <div className="font-mono text-[11px]">
                              {resolveDisplayFundName(entry)}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                            {formatINR(entry.amount, 'FULL')}
                          </td>
                          <td className="py-3 px-3 font-mono font-bold uppercase whitespace-nowrap">
                            <span
                              className={
                                st === 'EXECUTED'
                                  ? 'text-[var(--gain)]'
                                  : st === 'MISSED'
                                    ? 'text-[var(--loss)]'
                                    : ''
                              }
                            >
                              {st === 'EXECUTED'
                                ? '● EXECUTED'
                                : st === 'PENDING'
                                  ? '▲ PENDING'
                                  : st === 'MISSED'
                                    ? '▼ MISSED'
                                    : '○ SKIPPED'}
                            </span>
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px]">
                            {latestAudit
                              ? `${latestAudit.action} · ${latestAudit.note || ''}`
                              : entry.notes}
                          </td>
                          <td className="py-3 pl-3 text-right whitespace-nowrap">
                            {st !== 'EXECUTED' ? (
                              <button
                                type="button"
                                onClick={() => openConfirmModal(entry)}
                                className="min-h-[34px] px-2.5 border-2 border-[var(--ink)] bg-[var(--lime)] font-mono text-[10px] font-extrabold uppercase"
                              >
                                CONFIRM EXECUTED
                              </button>
                            ) : (
                              <span className="font-mono text-[10px] uppercase text-[var(--gain)]">
                                IN PORTFOLIO
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* CREATE / EDIT AUTOMATED SIP SCHEDULE MODAL */}
      {scheduleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/80 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sip-schedule-modal-title"
        >
          <div className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto bg-[var(--paper)] text-[var(--ink)] border-[3px] border-[var(--ink)]">
            <div className="on-ink bg-[var(--ink)] text-[var(--paper)] px-5 py-4 flex items-center justify-between gap-4 border-b-[3px] border-[var(--ink)]">
              <div>
                <p className="font-mono text-[11px] uppercase text-[var(--lime)]">
                  AUTOMATED SIP SCHEDULER
                </p>
                <h3 id="sip-schedule-modal-title" className="poster-display text-2xl uppercase">
                  {editingScheduleId ? 'EDIT SIP SCHEDULE' : 'NEW SIP SCHEDULE'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                aria-label="Close schedule modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="p-5 sm:p-6 space-y-4">
              {formError && (
                <div className="p-3 bg-[var(--yellow)] border-2 border-[var(--ink)] font-mono text-xs font-bold">
                  ▼ {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    FINANCIAL GOAL *
                  </label>
                  <select
                    required
                    disabled={Boolean(editingScheduleId)}
                    value={formGoalId}
                    onChange={(e) => {
                      const gid = e.target.value;
                      setFormGoalId(gid);
                      const g = goalMap.get(gid);
                      if (g && !editingScheduleId) {
                        const match = dashboard.holdings.find(
                          (h) =>
                            h.status === 'ACTIVE' &&
                            h.goalId === gid &&
                            h.assetClass === formAssetAllocation
                        );
                        setFormSchemeName(match?.schemeName ?? '');
                        setFormFundHouse(match?.fundHouse ?? '');
                        setFormFolioNumber(match?.folioNumber ?? 'AUTO-SIP');
                        const nextEnd =
                          resolveGoalTimeline({
                            type: g.type,
                            startDate: g.startDate,
                            endDate: g.endDate,
                            durationMonths: g.durationMonths,
                            durationYears: g.durationYears,
                            startYear: g.startYear,
                            targetYear: g.targetYear,
                            payoutDurationYears: g.payoutDurationYears ?? 1,
                          }).sipEndDate ??
                          g.endDate ??
                          `${g.targetYear}-12-31`;
                        setFormStartDate(g.startDate ?? todayIso);
                        setFormEndDate(nextEnd);
                        setFormDayOfMonth(
                          String(
                            g.sipControl?.sipDayOfMonth ??
                              (g.startDate ? Math.max(1, Math.min(28, Number(g.startDate.slice(8, 10)) || 5)) : 5)
                          )
                        );
                      }
                    }}
                    className="poster-input w-full px-3 py-2 text-sm"
                  >
                    {goals.map((g) => (
                      <option key={g._id} value={g._id}>
                        {g.name} ({g.targetYear})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    ASSET ALLOCATION *
                  </label>
                  <div className="grid grid-cols-2 border-2 border-[var(--ink)] min-h-[44px]">
                    {(['EQUITY', 'DEBT'] as const).map((asset) => (
                      <button
                        key={asset}
                        type="button"
                        onClick={() => setFormAssetAllocation(asset)}
                        className={`text-xs font-extrabold uppercase border-r-2 last:border-r-0 border-[var(--ink)] ${
                          formAssetAllocation === asset
                            ? asset === 'EQUITY'
                              ? 'bg-[var(--vermilion)] text-[var(--ink)]'
                              : 'bg-[var(--lilac)] text-[var(--ink)]'
                            : 'bg-[var(--paper)] text-[var(--ink)]'
                        }`}
                      >
                        {asset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    FUND NAME *
                  </label>
                  <input
                    type="text"
                    required
                    list="sip-schedule-goal-funds"
                    value={formSchemeName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormSchemeName(val);
                      const matched = dashboard.holdings.find(
                        (h) =>
                          h.status === 'ACTIVE' &&
                          h.goalId === formGoalId &&
                          h.schemeName.toLowerCase() === val.trim().toLowerCase()
                      );
                      if (matched) {
                        setFormAssetAllocation(matched.assetClass);
                        setFormFolioNumber(matched.folioNumber);
                        setFormFundHouse(matched.fundHouse);
                      }
                    }}
                    placeholder="e.g. Parag Parikh Flexi Cap Fund Direct Growth"
                    className="poster-input w-full px-3 py-2 text-sm"
                  />
                  <datalist id="sip-schedule-goal-funds">
                    {dashboard.holdings
                      .filter((h) => h.status === 'ACTIVE' && h.goalId === formGoalId)
                      .map((h) => (
                        <option key={h.key} value={h.schemeName}>
                          {h.assetClass} · {h.folioNumber}
                        </option>
                      ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    PORTFOLIO LABEL (OPTIONAL)
                  </label>
                  <input
                    type="text"
                    value={formPortfolioName}
                    onChange={(e) => setFormPortfolioName(e.target.value)}
                    placeholder="Defaults to Fund Name"
                    className="poster-input w-full px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    SIP AMOUNT (₹) *
                  </label>
                  <input
                    type="number"
                    required
                    min={100}
                    step={100}
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    INVESTMENT DAY (1–28) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={28}
                    value={formDayOfMonth}
                    onChange={(e) => setFormDayOfMonth(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">FREQUENCY *</label>
                  <select
                    value={formFrequency}
                    onChange={(e) => setFormFrequency(e.target.value as SipFrequency)}
                    className="poster-input w-full px-3 py-2 font-mono text-xs uppercase"
                  >
                    <option value="MONTHLY">MONTHLY</option>
                    <option value="QUARTERLY">QUARTERLY</option>
                    <option value="YEARLY">YEARLY</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    START DATE *
                  </label>
                  <input
                    type="date"
                    required
                    value={formStartDate}
                    onChange={(e) => setFormStartDate(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    END DATE (OPTIONAL)
                  </label>
                  <input
                    type="date"
                    value={formEndDate}
                    onChange={(e) => setFormEndDate(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    FUND HOUSE / AMC
                  </label>
                  <input
                    type="text"
                    value={formFundHouse}
                    onChange={(e) => setFormFundHouse(e.target.value)}
                    placeholder="e.g. UTI / HDFC / Parag Parikh"
                    className="poster-input w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">FOLIO NUMBER</label>
                  <input
                    type="text"
                    value={formFolioNumber}
                    onChange={(e) => setFormFolioNumber(e.target.value)}
                    placeholder="AUTO-SIP"
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block font-mono text-[11px] uppercase mb-1">NOTES</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Optional mandate or bank auto-debit note"
                  className="poster-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div className="p-3 bg-[var(--mint)] border-2 border-[var(--ink)] font-mono text-[11px]">
                ● SCHEDULED ENTRIES ARE CREATED AS <strong>PENDING</strong> ON EACH DUE DATE SO
                INVESTED TOTALS ONLY UPDATE ONCE YOU CONFIRM EXECUTION.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t-2 border-[var(--ink)]">
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(false)}
                  className="poster-btn-secondary px-5 text-xs uppercase"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="poster-btn-primary px-6 text-xs uppercase"
                >
                  {savingSchedule
                    ? 'SAVING...'
                    : editingScheduleId
                      ? 'SAVE CHANGES'
                      : 'CREATE SCHEDULE'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRM SCHEDULED SIP EXECUTION MODAL */}
      {confirmTx && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/80 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sip-exec-title"
        >
          <div className="w-full sm:max-w-md bg-[var(--paper)] text-[var(--ink)] border-[3px] border-[var(--ink)]">
            <div className="on-ink bg-[var(--ink)] text-[var(--paper)] px-5 py-4 flex items-center justify-between gap-4 border-b-[3px] border-[var(--ink)]">
              <div>
                <p className="font-mono text-[11px] text-[var(--lime)] uppercase">
                  CONFIRM ACTUAL INVESTMENT
                </p>
                <h3 id="confirm-sip-exec-title" className="poster-display text-xl uppercase">
                  MARK SIP EXECUTED
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmTx(null)}
                aria-label="Close confirm modal"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmExecution} className="p-5 space-y-4">
              <p className="font-mono text-xs">
                <strong>{goalMap.get(confirmTx.goalId)?.name}</strong> ·{' '}
                {resolveDisplayFundName(confirmTx)}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    EXECUTION DATE
                  </label>
                  <input
                    type="date"
                    required
                    value={confirmDate}
                    onChange={(e) => setConfirmDate(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    ACTUAL AMOUNT (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={confirmAmount}
                    onChange={(e) => setConfirmAmount(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    NAV (OPTIONAL)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min={0}
                    value={confirmNav}
                    onChange={(e) => setConfirmNav(e.target.value)}
                    placeholder="e.g. 142.50"
                    className="poster-input w-full px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1">
                    UNITS (AUTO IF NAV SET)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min={0}
                    value={confirmUnits}
                    onChange={(e) => setConfirmUnits(e.target.value)}
                    placeholder="Auto-calculated"
                    className="poster-input w-full px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t-2 border-[var(--ink)]">
                <button
                  type="button"
                  onClick={() => setConfirmTx(null)}
                  className="poster-btn-secondary px-4 text-xs uppercase"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={confirmSaving}
                  className="poster-btn-primary inline-flex items-center gap-1.5 px-5 text-xs uppercase"
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                  {confirmSaving ? 'CONFIRMING...' : 'CONFIRM EXECUTED'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* FLEXIBLE GOAL SIP MODIFICATION MODAL */}
      <SipModifyModal
        open={Boolean(modifyGoalTarget)}
        goal={modifyGoalTarget}
        goalSummary={modifyGoalTarget ? summaryMap.get(modifyGoalTarget._id) : undefined}
        investments={investments}
        currencyFormat={currencyFormat}
        onClose={() => setModifyGoalTarget(null)}
        onSaved={async () => {
          setBannerMessage('Saved new SIP plan version & recalculated goal projection.');
          await onRefresh();
        }}
      />
    </div>
  );
}
