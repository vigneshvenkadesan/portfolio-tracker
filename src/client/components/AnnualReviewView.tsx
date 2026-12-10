import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Save,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { calculateGoalProjection, getStepUpForYear } from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR, formatPercent } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  DashboardSummary,
  GoalDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { GoalIllustration, getGoalMotifKind } from './GoalVisuals.tsx';

interface AnnualReviewViewProps {
  goals: GoalDoc[];
  dashboard: DashboardSummary;
  investments: InvestmentDoc[];
  snapshots: PortfolioSnapshotDoc[];
  currencyFormat: CurrencyFormat;
  onSelectGoal: (goalId: string) => void;
  onRefresh: () => Promise<void>;
}

interface DraftActual {
  equity: string;
  debt: string;
}

export function AnnualReviewView({
  goals,
  dashboard,
  investments,
  snapshots,
  currencyFormat,
  onSelectGoal,
  onRefresh,
}: AnnualReviewViewProps) {
  const currentYear = new Date().getFullYear();
  const [reviewYear, setReviewYear] = useState<number>(currentYear);
  const [drafts, setDrafts] = useState<Record<string, DraftActual>>({});
  const [savingGoalId, setSavingGoalId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(snapshots[0]?._id ?? null);
  const [showModal, setShowModal] = useState(false);
  const [year, setYear] = useState(currentYear);
  const [label, setLabel] = useState(`FY ${currentYear} Annual Audit`);
  const [benchmark, setBenchmark] = useState(11.0);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Compute selectable review years spanning all goals' glide paths
  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([currentYear]);
    for (const g of goals) {
      for (const entry of g.glidePath) {
        if (entry.year >= currentYear - 5 && entry.year <= currentYear + 10) {
          yearSet.add(entry.year);
        }
      }
    }
    return [...yearSet].sort((a, b) => a - b);
  }, [goals, currentYear]);

  // Pre-group annual inflows by goalId
  const inflowsByGoal = useMemo(() => {
    const map = new Map<string, Record<number, number>>();
    for (const inv of investments) {
      const y = Number(inv.date.slice(0, 4));
      if (!Number.isFinite(y)) continue;
      let goalMap = map.get(inv.goalId);
      if (!goalMap) {
        goalMap = {};
        map.set(inv.goalId, goalMap);
      }
      goalMap[y] = (goalMap[y] ?? 0) + inv.amount;
    }
    return map;
  }, [investments]);

  const summaryMap = useMemo(
    () => new Map(dashboard.goalSummaries.map((s) => [s.goalId, s])),
    [dashboard.goalSummaries]
  );

  // Build per-goal review rows for the selected reviewYear
  const goalReviews = useMemo(() => {
    return goals.map((goal) => {
      const summary = summaryMap.get(goal._id);
      const liveEquity = Math.round(summary?.equityValue ?? 0);
      const liveDebt = Math.round(summary?.debtValue ?? 0);
      const projection = calculateGoalProjection({
        goal,
        actualAnnualInflowsByYear: inflowsByGoal.get(goal._id) ?? {},
        actualEquityValue: liveEquity,
        actualDebtValue: liveDebt,
        currentYear,
      });

      const glideEntry = goal.glidePath.find((e) => e.year === reviewYear) ?? null;
      const reviewRow =
        projection.rows.find((r) => r.year === reviewYear) ??
        projection.rows[projection.rows.length - 1];
      const nextRow = projection.rows.find((r) => r.year === reviewYear + 1) ?? null;

      const hasSavedActual =
        glideEntry !== null &&
        glideEntry.actualInvestedEquity !== null &&
        glideEntry.actualInvestedEquity !== undefined &&
        glideEntry.actualInvestedDebt !== null &&
        glideEntry.actualInvestedDebt !== undefined;

      // Default displayed actuals: saved glidePath values, or live holdings for currentYear
      const baseEquity = hasSavedActual
        ? Math.round(Number(glideEntry!.actualInvestedEquity))
        : reviewYear === currentYear
          ? liveEquity
          : 0;
      const baseDebt = hasSavedActual
        ? Math.round(Number(glideEntry!.actualInvestedDebt))
        : reviewYear === currentYear
          ? liveDebt
          : 0;

      return {
        goal,
        motif: getGoalMotifKind(goal.type, goal.name),
        projection,
        glideEntry,
        reviewRow,
        nextRow,
        liveEquity,
        liveDebt,
        hasSavedActual,
        baseEquity,
        baseDebt,
      };
    });
  }, [goals, summaryMap, inflowsByGoal, currentYear, reviewYear]);

  // Reset inline draft inputs whenever reviewYear or goal data updates
  useEffect(() => {
    const nextDrafts: Record<string, DraftActual> = {};
    for (const item of goalReviews) {
      nextDrafts[item.goal._id] = {
        equity:
          item.hasSavedActual || (reviewYear === currentYear && item.baseEquity > 0)
            ? String(item.baseEquity)
            : '',
        debt:
          item.hasSavedActual || (reviewYear === currentYear && item.baseDebt > 0)
            ? String(item.baseDebt)
            : '',
      };
    }
    setDrafts(nextDrafts);
  }, [goalReviews, reviewYear, currentYear]);

  // Compute live workbench summary using current draft values so user sees diffs instantaneously while editing
  const workbenchMetrics = useMemo(() => {
    let totalExpected = 0;
    let totalActual = 0;
    let needsRebalanceCount = 0;
    let totalShiftVolume = 0;
    let nextYearTotalMonthlySip = 0;
    let nextYearEquitySip = 0;
    let nextYearDebtSip = 0;
    let recordedCount = 0;

    for (const item of goalReviews) {
      if (!item.reviewRow) continue;
      totalExpected += item.reviewRow.expectedTotalCorpus;
      if (item.hasSavedActual) recordedCount += 1;

      const d = drafts[item.goal._id];
      const eq = d && d.equity !== '' ? Math.max(0, Number(d.equity) || 0) : item.baseEquity;
      const dt = d && d.debt !== '' ? Math.max(0, Number(d.debt) || 0) : item.baseDebt;
      const actualTot = eq + dt;
      totalActual += actualTot;

      if (actualTot > 0) {
        const actualEqPct = (eq / actualTot) * 100;
        const targetEqPct = item.reviewRow.targetEquityPercent;
        const drift = Math.abs(actualEqPct - targetEqPct);
        if (drift >= item.goal.rebalanceDriftThreshold) {
          needsRebalanceCount += 1;
          const targetEqVal = (actualTot * targetEqPct) / 100;
          totalShiftVolume += Math.abs(eq - targetEqVal);
        }
      }

      if (item.nextRow && item.nextRow.phase === 'ACCUMULATION') {
        nextYearTotalMonthlySip += item.nextRow.plannedMonthlySip;
        nextYearEquitySip += item.nextRow.targetEquityMonthlySip;
        nextYearDebtSip += item.nextRow.targetDebtMonthlySip;
      }
    }

    return {
      totalExpected,
      totalActual,
      totalDiff: totalActual - totalExpected,
      needsRebalanceCount,
      totalShiftVolume,
      nextYearTotalMonthlySip,
      nextYearEquitySip,
      nextYearDebtSip,
      recordedCount,
      activeCount: goalReviews.filter((g) => g.glideEntry !== null).length,
    };
  }, [goalReviews, drafts]);

  const handleSaveGoalActuals = async (goal: GoalDoc, eqValue: number, debtValue: number) => {
    setSavingGoalId(goal._id);
    setBannerMessage(null);
    try {
      const existsInGlide = goal.glidePath.some((e) => e.year === reviewYear);
      const updatedGlidePath = existsInGlide
        ? goal.glidePath.map((entry) =>
            entry.year === reviewYear
              ? {
                  ...entry,
                  actualInvestedEquity: Math.max(0, Math.round(eqValue)),
                  actualInvestedDebt: Math.max(0, Math.round(debtValue)),
                }
              : entry
          )
        : goal.glidePath;

      await api.updateGoal(goal._id, { glidePath: updatedGlidePath });
      await onRefresh();
      setBannerMessage(`Saved ${reviewYear} Equity & Debt balances for ${goal.name}.`);
    } finally {
      setSavingGoalId(null);
    }
  };

  const handleSyncAllLiveHoldings = async () => {
    setSyncingAll(true);
    setBannerMessage(null);
    try {
      const updates = goalReviews
        .filter((item) => item.glideEntry !== null)
        .map((item) => {
          const updatedGlidePath = item.goal.glidePath.map((entry) =>
            entry.year === reviewYear
              ? {
                  ...entry,
                  actualInvestedEquity: item.liveEquity,
                  actualInvestedDebt: item.liveDebt,
                }
              : entry
          );
          return api.updateGoal(item.goal._id, { glidePath: updatedGlidePath });
        });

      await Promise.all(updates);
      await onRefresh();
      setBannerMessage(
        `Locked live FIFO Equity & Debt holdings into ${updates.length} goal${updates.length === 1 ? '' : 's'} for ${reviewYear}.`
      );
    } finally {
      setSyncingAll(false);
    }
  };

  const orderedAsc = [...snapshots].sort((a, b) => a.year - b.year);

  const chartData = orderedAsc.map((s) => ({
    year: String(s.year),
    portfolioGainPct: s.gainPercent,
    benchmarkPct: s.benchmarkReturnPercent,
    currentValue: s.currentValue,
    targetCorpus: s.targetCorpus,
  }));

  const handleCaptureSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createSnapshot({
        year,
        label: label.trim() || `FY ${year} Annual Audit`,
        benchmarkReturnPercent: Number(benchmark) || 10,
        notes: notes.trim(),
      });
      setShowModal(false);
      setNotes('');
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await api.deleteSnapshot(id);
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#14532D] dark:text-emerald-400">
            Yearly Milestones &amp; Rebalancing
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Annual Portfolio Review
          </h1>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400 max-w-2xl">
            Compare every goal&apos;s actual Equity &amp; Debt corpus against its glide-path plan, calculate exact rebalancing shifts, and lock in next year&apos;s stepped-up SIP split.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setYear(reviewYear);
              setLabel(`FY ${reviewYear} Annual Audit`);
              setShowModal(true);
            }}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Camera className="w-3.5 h-3.5" />
            Capture Audit Snapshot
          </button>
        </div>
      </div>

      {/* ============================================================
          SECTION 1: YEARLY GOAL REBALANCING WORKBENCH
      ============================================================ */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] overflow-hidden">
        {/* Workbench Controls Header */}
        <div className="p-5 sm:p-6 border-b border-stone-200/80 dark:border-stone-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#EEF5F0] dark:bg-emerald-950/60 text-[#14532D] dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                Yearly Goal Rebalancing Workbench
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                Record closing Equity &amp; Debt balances per goal each year to track Sheet 2 expected vs. invested diffs and rebalance back to your glide path.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-[#F8F7F3] dark:bg-[#0D1311] text-xs font-medium text-stone-700 dark:text-stone-200">
              <Calendar className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400 shrink-0" />
              <span>Review Year</span>
              <select
                value={reviewYear}
                onChange={(e) => setReviewYear(Number(e.target.value))}
                className="bg-transparent font-mono font-semibold text-stone-900 dark:text-stone-50 focus:outline-none cursor-pointer"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y} className="bg-white dark:bg-[#121916]">
                    {y} {y === currentYear ? '(Current)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              disabled={syncingAll || goalReviews.length === 0}
              onClick={handleSyncAllLiveHoldings}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#14532D]/30 dark:border-emerald-700/60 bg-[#EEF5F0] hover:bg-[#E1EFE6] dark:bg-emerald-950/50 dark:hover:bg-emerald-950/80 text-[#14532D] dark:text-emerald-300 text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              {syncingAll ? 'Locking Live Balances...' : `Lock Live Holdings for ${reviewYear}`}
            </button>
          </div>
        </div>

        {/* Confirmation feedback */}
        {bannerMessage && (
          <div className="px-6 py-3 bg-[#EEF5F0] dark:bg-emerald-950/40 border-b border-stone-200/70 dark:border-stone-800 flex items-center justify-between gap-3 text-xs text-[#14532D] dark:text-emerald-300">
            <span className="inline-flex items-center gap-2 font-medium">
              <Check className="w-4 h-4 shrink-0" />
              {bannerMessage}
            </span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="p-1 hover:opacity-75"
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 4 Summary Metrics Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200/80 dark:divide-stone-800 border-b border-stone-200/80 dark:border-stone-800 bg-[#FBFBF9] dark:bg-[#0E1412]">
          <div className="p-5">
            <p className="text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
              {reviewYear} Actual vs Expected
            </p>
            <p className="mt-1.5 text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {formatINR(workbenchMetrics.totalActual, currencyFormat)}
            </p>
            <p className="mt-1 text-xs font-mono tabular-nums">
              <span className="text-stone-500 dark:text-stone-400">
                Plan {formatINR(workbenchMetrics.totalExpected, currencyFormat)} ·{' '}
              </span>
              <span
                className={
                  workbenchMetrics.totalDiff >= 0
                    ? 'text-[#14532D] dark:text-emerald-400 font-medium'
                    : 'text-amber-700 dark:text-amber-400 font-medium'
                }
              >
                {formatINR(workbenchMetrics.totalDiff, currencyFormat, { signed: true })}
              </span>
            </p>
          </div>

          <div className="p-5">
            <p className="text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
              Rebalance Action Needed
            </p>
            <p className="mt-1.5 text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {workbenchMetrics.needsRebalanceCount}{' '}
              <span className="text-sm font-sans font-normal text-stone-500 dark:text-stone-400">
                of {goalReviews.length} goals
              </span>
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
              {workbenchMetrics.totalShiftVolume > 0
                ? `${formatINR(workbenchMetrics.totalShiftVolume, currencyFormat)} total corpus shift`
                : 'All tracked goals within drift band'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
              {reviewYear + 1} Stepped-Up SIP
            </p>
            <p className="mt-1.5 text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {formatINR(workbenchMetrics.nextYearTotalMonthlySip, currencyFormat)}
              <span className="text-xs font-sans font-normal text-stone-500 dark:text-stone-400">/mo</span>
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
              Eq {formatINR(workbenchMetrics.nextYearEquitySip, currencyFormat)} · Debt{' '}
              {formatINR(workbenchMetrics.nextYearDebtSip, currencyFormat)}
            </p>
          </div>

          <div className="p-5">
            <p className="text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
              {reviewYear} Actuals Logged
            </p>
            <p className="mt-1.5 text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {workbenchMetrics.recordedCount}{' '}
              <span className="text-sm font-sans font-normal text-stone-500 dark:text-stone-400">
                / {workbenchMetrics.activeCount} goals
              </span>
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Saved directly to each goal&apos;s glide path
            </p>
          </div>
        </div>

        {/* Per-Goal Annual Rebalancing Cards */}
        <div className="divide-y divide-stone-200/80 dark:divide-stone-800">
          {goalReviews.length === 0 ? (
            <div className="p-10 text-center text-sm text-stone-500 dark:text-stone-400">
              Create your first financial goal to start yearly asset-allocation reviews.
            </div>
          ) : (
            goalReviews.map((item) => {
              const { goal, motif, reviewRow, nextRow, glideEntry, liveEquity, liveDebt, hasSavedActual } =
                item;
              const draft = drafts[goal._id] ?? { equity: '', debt: '' };
              const draftEq = draft.equity === '' ? 0 : Math.max(0, Number(draft.equity) || 0);
              const draftDebt = draft.debt === '' ? 0 : Math.max(0, Number(draft.debt) || 0);
              const actualTotal = draftEq + draftDebt;

              const expectedTotal = reviewRow?.expectedTotalCorpus ?? 0;
              const expectedEq = reviewRow?.expectedEquityCorpus ?? 0;
              const expectedDebt = reviewRow?.expectedDebtCorpus ?? 0;
              const totalDiff = actualTotal - expectedTotal;
              const eqDiffVsExpected = draftEq - expectedEq;
              const debtDiffVsExpected = draftDebt - expectedDebt;

              const targetEqPct = reviewRow?.targetEquityPercent ?? 0;
              const targetDebtPct = reviewRow?.targetDebtPercent ?? 100;
              const actualEqPct = actualTotal > 0 ? (draftEq / actualTotal) * 100 : 0;
              const actualDebtPct = actualTotal > 0 ? 100 - actualEqPct : 0;
              const driftPct = actualTotal > 0 ? actualEqPct - targetEqPct : 0;
              const absDrift = Math.abs(driftPct);
              const needsRebalance = actualTotal > 0 && absDrift >= goal.rebalanceDriftThreshold;

              // Exact ₹ to transfer between Equity & Debt to restore target % on current corpus
              const targetEqOnActual = (actualTotal * targetEqPct) / 100;
              const rebalanceShiftEq = Math.round(draftEq - targetEqOnActual); // + => sell Equity / buy Debt
              const shiftAbs = Math.abs(rebalanceShiftEq);

              // Tax-efficient inflow SIP tilt for next year
              const nextSip = nextRow && nextRow.phase === 'ACCUMULATION' ? nextRow.plannedMonthlySip : 0;
              const nextStepUp = getStepUpForYear(goal.stepUpSchedule, reviewYear + 1);
              let inflowTiltText = '';
              if (needsRebalance && nextSip > 0) {
                const nextAnnualSip = nextSip * 12;
                const nextYearTargetTotal = actualTotal + nextAnnualSip;
                const nextEqTargetPct = nextRow?.targetEquityPercent ?? targetEqPct;
                const desiredNextEq = (nextYearTargetTotal * nextEqTargetPct) / 100;
                const neededEqInflow = Math.max(0, Math.min(nextAnnualSip, desiredNextEq - draftEq));
                const tiltEqMo = Math.round(neededEqInflow / 12);
                const tiltDebtMo = Math.max(0, Math.round(nextSip - tiltEqMo));
                inflowTiltText = `Or rebalance via ${reviewYear + 1} SIPs: ${formatINR(tiltEqMo, currencyFormat)}/mo Equity + ${formatINR(tiltDebtMo, currencyFormat)}/mo Debt`;
              }

              const isDirty =
                (hasSavedActual &&
                  (draftEq !== item.baseEquity || draftDebt !== item.baseDebt)) ||
                (!hasSavedActual && (draft.equity !== '' || draft.debt !== ''));

              return (
                <article key={goal._id} className="p-5 sm:p-6 space-y-5">
                  {/* Card Top Bar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <GoalIllustration motif={motif} size={44} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <h3 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50 truncate">
                            {goal.name}
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
                            Target {goal.targetYear}
                            {reviewRow?.age !== undefined ? ` · Age ${reviewRow.age}` : ''}
                            {reviewRow ? ` · ${reviewRow.phase === 'DRAWDOWN' ? 'Drawdown' : 'Accumulation'}` : ''}
                          </span>
                        </div>
                        <p className="text-xs mt-0.5">
                          {!glideEntry ? (
                            <span className="text-stone-500 dark:text-stone-400">
                              Year {reviewYear} is outside this goal&apos;s glide-path window ({goal.startYear}–{goal.glidePath[goal.glidePath.length - 1]?.year ?? goal.targetYear}).
                            </span>
                          ) : actualTotal <= 0 ? (
                            <span className="text-stone-500 dark:text-stone-400">
                              Enter {reviewYear} closing Equity &amp; Debt balances to compute drift and rebalancing action.
                            </span>
                          ) : needsRebalance ? (
                            <span className="font-medium text-amber-700 dark:text-amber-400">
                              Drift {driftPct >= 0 ? '+' : ''}
                              {driftPct.toFixed(1)}% vs {targetEqPct}% equity target (threshold ±{goal.rebalanceDriftThreshold}%)
                            </span>
                          ) : (
                            <span className="font-medium text-[#14532D] dark:text-emerald-400">
                              Balanced within ±{goal.rebalanceDriftThreshold}% band ({actualEqPct.toFixed(1)}% Eq vs {targetEqPct}% target)
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectGoal(goal._id)}
                      className="self-start sm:self-center min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-200 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-900 text-xs font-medium text-stone-700 dark:text-stone-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      Open 2-Sheet Plan
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Card 3-Column Rebalancing Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Col 1: Expected vs Invested Corpus (Sheet 2 Left) */}
                    <div className="lg:col-span-4 rounded-2xl border border-stone-200/80 dark:border-stone-800/90 bg-[#FBFBF9] dark:bg-[#0D1311] p-4 space-y-3">
                      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
                        <span>{reviewYear} Corpus Check</span>
                        <span className="font-mono">{reviewRow ? `${reviewRow.blendedReturnPercent.toFixed(1)}% exp ret` : ''}</span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400">Expected Corpus</div>
                          <div className="text-sm font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100 mt-0.5">
                            {formatINR(expectedTotal, currencyFormat)}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 mt-0.5">
                            Eq {formatINR(expectedEq, currencyFormat)} · Dt {formatINR(expectedDebt, currencyFormat)}
                          </div>
                        </div>

                        <div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400">Invested Actual</div>
                          <div className="text-sm font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100 mt-0.5">
                            {actualTotal > 0 ? formatINR(actualTotal, currencyFormat) : '—'}
                          </div>
                          <div
                            className={`text-[11px] font-mono tabular-nums font-medium mt-0.5 ${
                              actualTotal <= 0
                                ? 'text-stone-400'
                                : totalDiff >= 0
                                  ? 'text-[#14532D] dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {actualTotal > 0
                              ? `${formatINR(totalDiff, currencyFormat, { signed: true })} vs plan`
                              : 'Not recorded'}
                          </div>
                        </div>
                      </div>

                      {actualTotal > 0 && (
                        <div className="pt-2.5 border-t border-stone-200/70 dark:border-stone-800/80 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                          <div className="text-stone-600 dark:text-stone-400">
                            Eq Diff:{' '}
                            <span
                              className={
                                eqDiffVsExpected >= 0
                                  ? 'text-[#14532D] dark:text-emerald-400 font-medium'
                                  : 'text-amber-700 dark:text-amber-400 font-medium'
                              }
                            >
                              {formatINR(eqDiffVsExpected, currencyFormat, { signed: true })}
                            </span>
                          </div>
                          <div className="text-stone-600 dark:text-stone-400">
                            Debt Diff:{' '}
                            <span
                              className={
                                debtDiffVsExpected >= 0
                                  ? 'text-[#14532D] dark:text-emerald-400 font-medium'
                                  : 'text-amber-700 dark:text-amber-400 font-medium'
                              }
                            >
                              {formatINR(debtDiffVsExpected, currencyFormat, { signed: true })}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Col 2: Target vs Actual Splitup & Rebalancing Trade */}
                    <div className="lg:col-span-4 rounded-2xl border border-stone-200/80 dark:border-stone-800/90 bg-[#FBFBF9] dark:bg-[#0D1311] p-4 space-y-3">
                      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
                        <span>Asset Split &amp; Rebalance</span>
                        <span className="font-mono">Band ±{goal.rebalanceDriftThreshold}%</span>
                      </div>

                      {/* Target Split Bar */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-300">
                          <span>Target {targetEqPct}% Eq</span>
                          <span>{targetDebtPct}% Debt</span>
                        </div>
                        <div className="h-2 rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden flex">
                          <div
                            className="h-full bg-[#14532D] dark:bg-emerald-500 transition-all"
                            style={{ width: `${targetEqPct}%` }}
                          />
                          <div
                            className="h-full bg-[#B88E3F] transition-all"
                            style={{ width: `${targetDebtPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Actual Split Bar */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-300">
                          <span>Actual {actualTotal > 0 ? `${actualEqPct.toFixed(1)}%` : '—'} Eq</span>
                          <span>{actualTotal > 0 ? `${actualDebtPct.toFixed(1)}%` : '—'} Debt</span>
                        </div>
                        <div className="h-2 rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden flex">
                          <div
                            className={`h-full transition-all ${
                              needsRebalance ? 'bg-amber-600 dark:bg-amber-400' : 'bg-[#0F766E] dark:bg-teal-400'
                            }`}
                            style={{ width: `${actualTotal > 0 ? actualEqPct : 0}%` }}
                          />
                          <div
                            className="h-full bg-stone-400/70 dark:bg-stone-600 transition-all"
                            style={{ width: `${actualTotal > 0 ? actualDebtPct : 0}%` }}
                          />
                        </div>
                      </div>

                      {/* Actionable Rebalance Instruction */}
                      <div className="pt-1 text-xs leading-relaxed">
                        {actualTotal <= 0 ? (
                          <span className="text-stone-500 dark:text-stone-400">
                            Awaiting {reviewYear} actual balances.
                          </span>
                        ) : needsRebalance && shiftAbs > 0 ? (
                          <div className="space-y-1">
                            <p className="font-medium text-amber-800 dark:text-amber-300 font-mono tabular-nums">
                              {rebalanceShiftEq > 0
                                ? `Shift ${formatINR(shiftAbs, currencyFormat)} Equity → Debt`
                                : `Shift ${formatINR(shiftAbs, currencyFormat)} Debt → Equity`}
                            </p>
                            {inflowTiltText && (
                              <p className="text-[11px] text-stone-600 dark:text-stone-400">
                                {inflowTiltText}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-[#14532D] dark:text-emerald-400 font-medium">
                            No corpus trade required. Continue scheduled monthly SIP split.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Col 3: Record Closing Balances + Next Year Stepped-Up SIP */}
                    <div className="lg:col-span-4 rounded-2xl border border-stone-200/80 dark:border-stone-800/90 bg-[#FBFBF9] dark:bg-[#0D1311] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] uppercase tracking-[0.12em] font-medium text-stone-500 dark:text-stone-400">
                          Record {reviewYear} Actuals
                        </span>
                        {(liveEquity > 0 || liveDebt > 0) &&
                          (draftEq !== liveEquity || draftDebt !== liveDebt) && (
                            <button
                              type="button"
                              onClick={() =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [goal._id]: {
                                    equity: String(liveEquity),
                                    debt: String(liveDebt),
                                  },
                                }))
                              }
                              className="text-[11px] font-medium text-[#0F766E] dark:text-teal-400 hover:underline"
                            >
                              Fill Live ({formatINR(liveEquity + liveDebt, 'COMPACT')})
                            </button>
                          )}
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="block">
                          <span className="text-[11px] text-stone-500 dark:text-stone-400">
                            Invested Equity (₹)
                          </span>
                          <input
                            type="number"
                            min={0}
                            disabled={!glideEntry}
                            placeholder={String(liveEquity || 0)}
                            value={draft.equity}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [goal._id]: {
                                  ...(prev[goal._id] ?? { equity: '', debt: '' }),
                                  equity: e.target.value,
                                },
                              }))
                            }
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-2.5 py-1.5 text-xs font-mono tabular-nums text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#14532D] disabled:opacity-50"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[11px] text-stone-500 dark:text-stone-400">
                            Invested Debt (₹)
                          </span>
                          <input
                            type="number"
                            min={0}
                            disabled={!glideEntry}
                            placeholder={String(liveDebt || 0)}
                            value={draft.debt}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [goal._id]: {
                                  ...(prev[goal._id] ?? { equity: '', debt: '' }),
                                  debt: e.target.value,
                                },
                              }))
                            }
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-2.5 py-1.5 text-xs font-mono tabular-nums text-stone-900 dark:text-stone-100 focus:outline-none focus:border-[#14532D] disabled:opacity-50"
                          />
                        </label>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono tabular-nums leading-tight">
                          {nextRow && nextRow.phase === 'ACCUMULATION' ? (
                            <>
                              <span className="text-stone-700 dark:text-stone-200 font-medium">
                                {reviewYear + 1} SIP: {formatINR(nextRow.plannedMonthlySip, currencyFormat)}/mo
                              </span>
                              {nextStepUp > 0 && <span> (+{nextStepUp}%)</span>}
                              <div>
                                Eq {formatINR(nextRow.targetEquityMonthlySip, currencyFormat)} · Dt{' '}
                                {formatINR(nextRow.targetDebtMonthlySip, currencyFormat)}
                              </div>
                            </>
                          ) : (
                            <span>Drawdown / completed phase in {reviewYear + 1}</span>
                          )}
                        </div>

                        {glideEntry && (
                          <button
                            type="button"
                            disabled={savingGoalId === goal._id || (!isDirty && hasSavedActual)}
                            onClick={() => handleSaveGoalActuals(goal, draftEq, draftDebt)}
                            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              isDirty || !hasSavedActual
                                ? 'bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                                : 'border border-stone-200 dark:border-stone-800 text-stone-500 dark:text-stone-400'
                            } disabled:opacity-50`}
                          >
                            {savingGoalId === goal._id ? (
                              'Saving...'
                            ) : hasSavedActual && !isDirty ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                Saved
                              </>
                            ) : (
                              <>
                                <Save className="w-3.5 h-3.5" />
                                Save Actuals
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </section>

      {/* ============================================================
          SECTION 2: COMPARATIVE AUDIT CHARTS
      ============================================================ */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6">
          <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
            Actual Corpus vs. Target Corpus
          </h2>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 mb-4">
            Annual progression across audit checkpoints
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 4, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 11, fill: '#78716C' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(v) => formatINR(Number(v ?? 0), currencyFormat)}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid rgba(168,162,158,0.28)',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="currentValue" name="Actual Corpus" fill="#14532D" radius={[6, 6, 0, 0]} barSize={24} />
                <Bar dataKey="targetCorpus" name="Target Corpus" fill="#B88E3F" radius={[6, 6, 0, 0]} barSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6">
          <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
            Portfolio Return % vs. Benchmark Return %
          </h2>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 mb-4">
            Annualized portfolio gain compared against blended benchmark
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#78716C' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(v) => `${Number(v ?? 0).toFixed(2)}%`}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid rgba(168,162,158,0.28)',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="portfolioGainPct" name="Portfolio Gain %" fill="#0F766E" radius={[6, 6, 0, 0]} barSize={24} />
                <Bar dataKey="benchmarkPct" name="Benchmark %" fill="#78716C" radius={[6, 6, 0, 0]} barSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* ============================================================
          SECTION 3: ANNUAL AUDIT SNAPSHOTS
      ============================================================ */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] overflow-hidden">
        <div className="px-6 py-4 border-b border-stone-200/80 dark:border-stone-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
              Annual Audit Snapshots
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Immutable year-end snapshots of holdings, gains, and benchmark alpha
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-stone-200 dark:border-stone-800 bg-[#F8F7F3] dark:bg-[#0E1412] text-stone-600 dark:text-stone-400">
                <th className="py-2.5 px-4 font-medium">Audit Year</th>
                <th className="py-2.5 px-3 font-medium text-right">Existing Corpus</th>
                <th className="py-2.5 px-3 font-medium text-right">Year Investment</th>
                <th className="py-2.5 px-3 font-medium text-right">Current Value</th>
                <th className="py-2.5 px-3 font-medium text-right">Gains</th>
                <th className="py-2.5 px-3 font-medium text-right">Gain %</th>
                <th className="py-2.5 px-3 font-medium text-right">Benchmark %</th>
                <th className="py-2.5 px-3 font-medium text-right">Funding Ratio</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200/80 dark:divide-stone-800">
              {snapshots.map((snap) => {
                const isExpanded = expandedId === snap._id;
                const alpha = snap.gainPercent - snap.benchmarkReturnPercent;
                return (
                  <React.Fragment key={snap._id}>
                    <tr className="hover:bg-stone-50/70 dark:hover:bg-stone-900/40">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : snap._id)}
                          className="flex items-center gap-2 text-left min-h-[36px]"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-stone-400" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-stone-400" />
                          )}
                          <div>
                            <div className="font-semibold text-stone-900 dark:text-stone-100">
                              {snap.label}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-stone-400">
                              {formatDateShort(snap.snapshotDate)}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-700 dark:text-stone-300">
                        {formatINR(snap.existingCorpus, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-700 dark:text-stone-300">
                        {formatINR(snap.currentYearInvestment, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-100">
                        {formatINR(snap.currentValue, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#14532D] dark:text-emerald-400">
                        {formatINR(snap.gains, currencyFormat, { signed: true })}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-stone-900 dark:text-stone-100">
                        {formatPercent(snap.gainPercent, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                        {formatPercent(snap.benchmarkReturnPercent, 2)}
                        <div
                          className={`text-[11px] ${
                            alpha >= 0
                              ? 'text-[#14532D] dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {alpha >= 0 ? '+' : ''}
                          {alpha.toFixed(2)}% vs bmk
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#14532D] dark:text-emerald-400">
                        {formatPercent(snap.goalFundingRatio, 1)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(snap._id)}
                          aria-label="Delete snapshot"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-stone-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-[#F8F7F3]/80 dark:bg-[#0D1311]">
                        <td colSpan={9} className="px-6 py-4 space-y-3">
                          {snap.notes && (
                            <p className="text-xs text-stone-700 dark:text-stone-300">
                              <span className="font-medium text-stone-900 dark:text-stone-100">
                                Audit Notes:
                              </span>{' '}
                              {snap.notes}
                            </p>
                          )}
                          {snap.holdings.length > 0 && (
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs border-collapse">
                                <thead>
                                  <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                                    <th className="py-1.5 text-left font-medium">Goal</th>
                                    <th className="py-1.5 text-left font-medium">Scheme</th>
                                    <th className="py-1.5 text-right font-medium">Existing Invested</th>
                                    <th className="py-1.5 text-right font-medium">Year Invested</th>
                                    <th className="py-1.5 text-right font-medium">Snapshot Value</th>
                                    <th className="py-1.5 text-right font-medium">Gains</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/70 font-mono tabular-nums">
                                  {snap.holdings.map((h, i) => (
                                    <tr key={i}>
                                      <td className="py-1.5 font-sans text-stone-700 dark:text-stone-300">
                                        {h.goalName}
                                      </td>
                                      <td className="py-1.5 font-sans text-stone-900 dark:text-stone-100">
                                        {h.schemeName}
                                      </td>
                                      <td className="py-1.5 text-right text-stone-600 dark:text-stone-400">
                                        {formatINR(h.existingInvested, currencyFormat)}
                                      </td>
                                      <td className="py-1.5 text-right text-stone-600 dark:text-stone-400">
                                        {formatINR(h.currentYearInvested, currencyFormat)}
                                      </td>
                                      <td className="py-1.5 text-right text-stone-900 dark:text-stone-100">
                                        {formatINR(h.currentValue, currencyFormat)}
                                      </td>
                                      <td className="py-1.5 text-right text-[#14532D] dark:text-emerald-400">
                                        {formatINR(h.gains, currencyFormat, { signed: true })}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Capture Snapshot Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-stone-900 dark:text-stone-100">
                Capture Annual Audit Snapshot
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-400 hover:text-stone-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCaptureSnapshot} className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    Audit Year
                  </label>
                  <input
                    type="number"
                    required
                    value={year}
                    onChange={(e) => {
                      const y = Number(e.target.value);
                      setYear(y);
                      setLabel(`FY ${y} Annual Audit`);
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0D1311] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    Benchmark Return (%)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={benchmark}
                    onChange={(e) => setBenchmark(Number(e.target.value))}
                    className="w-full min-h-[42px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0D1311] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                  Label
                </label>
                <input
                  type="text"
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0D1311] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                  Rebalancing &amp; Audit Notes
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Record rebalancing trades, tax harvesting, or SIP step-up decisions..."
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0D1311] px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="min-h-[42px] px-4 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-4 py-2 text-xs font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white disabled:opacity-50"
                >
                  {saving ? 'Capturing...' : 'Save Snapshot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
