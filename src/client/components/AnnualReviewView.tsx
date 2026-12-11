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
      setBannerMessage(`SAVED ${reviewYear} EQUITY & DEBT BALANCES FOR ${goal.name.toUpperCase()}.`);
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
        `LOCKED LIVE FIFO HOLDINGS INTO ${updates.length} GOAL${updates.length === 1 ? '' : 'S'} FOR ${reviewYear}.`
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
    <div className="w-full">
      {/* BAND 1: ANNUAL REVIEW HEADER + 4 KEY STATS (VERMILION) */}
      <section className="poster-band bg-[var(--vermilion)] text-[var(--ink)]">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-wider">
              ANNUAL REBALANCE &amp; PORTFOLIO AUDIT · FY {reviewYear}
            </p>
            <h1 className="mt-1 poster-display text-4xl sm:text-6xl uppercase leading-none">
              ANNUAL REVIEW
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="poster-input inline-flex items-center gap-2 px-3 text-xs font-mono uppercase">
              <Calendar className="w-4 h-4 shrink-0" />
              <select
                aria-label="Review year"
                value={reviewYear}
                onChange={(e) => setReviewYear(Number(e.target.value))}
                className="bg-transparent font-mono font-extrabold text-[var(--ink)] focus:outline-none cursor-pointer"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y} {y === currentYear ? '· NOW' : ''}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              disabled={syncingAll || goalReviews.length === 0}
              onClick={handleSyncAllLiveHoldings}
              className="poster-btn-secondary inline-flex items-center gap-2 px-4 text-xs uppercase whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${syncingAll ? 'animate-spin' : ''}`} />
              {syncingAll ? 'SYNCING...' : `SYNC LIVE (${reviewYear})`}
            </button>

            <button
              type="button"
              onClick={() => {
                setYear(reviewYear);
                setLabel(`FY ${reviewYear} Audit`);
                setShowModal(true);
              }}
              className="poster-btn-primary inline-flex items-center gap-2 px-4 text-xs uppercase whitespace-nowrap"
            >
              <Camera className="w-4 h-4" />
              SNAPSHOT
            </button>
          </div>
        </div>

        {bannerMessage && (
          <div className="mt-5 px-4 py-3 bg-[var(--lime)] border-2 border-[var(--ink)] flex items-center justify-between gap-3 font-mono text-xs font-medium">
            <span>▲ {bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              aria-label="Dismiss notice"
              className="p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 4 Key Stats with 3px Top Ink Rules */}
        <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-5">
          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">{reviewYear} ACTUAL</span>
              <span className="poster-stat-value">
                {formatINR(workbenchMetrics.totalActual, currencyFormat)}
              </span>
            </div>
            {/* On vermilion: ALWAYS ink with ▲ / ▼ */}
            <p className="mt-1 font-mono text-xs tabular-nums">
              {workbenchMetrics.totalDiff >= 0 ? '▲' : '▼'}{' '}
              {formatINR(workbenchMetrics.totalDiff, currencyFormat, { signed: true })} VS PLAN (
              {formatINR(workbenchMetrics.totalExpected, currencyFormat)})
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">REBALANCE NEEDED</span>
              <span className="poster-stat-value">
                {workbenchMetrics.needsRebalanceCount}/{goalReviews.length}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              {workbenchMetrics.totalShiftVolume > 0
                ? `${formatINR(workbenchMetrics.totalShiftVolume, currencyFormat)} CORPUS SHIFT`
                : 'ALL GOALS WITHIN DRIFT BAND'}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">{reviewYear + 1} SIP / MO</span>
              <span className="poster-stat-value">
                {formatINR(workbenchMetrics.nextYearTotalMonthlySip, currencyFormat)}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              EQ {formatINR(workbenchMetrics.nextYearEquitySip, currencyFormat)} · DT{' '}
              {formatINR(workbenchMetrics.nextYearDebtSip, currencyFormat)}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">{reviewYear} LOGGED</span>
              <span className="poster-stat-value">
                {workbenchMetrics.recordedCount}/{workbenchMetrics.activeCount}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs uppercase">GOALS RECORDED</p>
          </div>
        </div>
      </section>

      {/* BAND 2: REBALANCING WORKBENCH (PAPER) */}
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
        <div className="flex items-baseline justify-between gap-2 mb-5">
          <h2 className="poster-section-title">REBALANCING WORKBENCH</h2>
          <span className="font-mono text-xs uppercase">{goalReviews.length} GOALS</span>
        </div>

        {goalReviews.length === 0 ? (
          <div className="border-[3px] border-[var(--ink)] p-8 text-center font-mono text-sm uppercase">
            CREATE YOUR FIRST FINANCIAL GOAL TO START YEARLY REVIEWS.
          </div>
        ) : (
          <div className="border-t-[3px] border-[var(--ink)]">
            {goalReviews.map((item) => {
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

              const targetEqOnActual = (actualTotal * targetEqPct) / 100;
              const rebalanceShiftEq = Math.round(draftEq - targetEqOnActual);
              const shiftAbs = Math.abs(rebalanceShiftEq);

              const nextSip =
                nextRow && nextRow.phase === 'ACCUMULATION' ? nextRow.plannedMonthlySip : 0;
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
                inflowTiltText = `OR VIA ${reviewYear + 1} SIPS: ${formatINR(tiltEqMo, currencyFormat)}/MO EQ + ${formatINR(tiltDebtMo, currencyFormat)}/MO DT`;
              }

              const isDirty =
                (hasSavedActual && (draftEq !== item.baseEquity || draftDebt !== item.baseDebt)) ||
                (!hasSavedActual && (draft.equity !== '' || draft.debt !== ''));

              return (
                <article
                  key={goal._id}
                  className="py-6 border-b-[3px] border-[var(--ink)] last:border-b-0 space-y-5"
                >
                  {/* Goal Row Header */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <GoalIllustration motif={motif} size={46} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                          <h3 className="font-extrabold text-lg sm:text-xl uppercase truncate">
                            {goal.name}
                          </h3>
                          <span className="font-mono text-xs uppercase tabular-nums">
                            TARGET {goal.targetYear}
                            {reviewRow?.age !== undefined ? ` · AGE ${reviewRow.age}` : ''}
                            {reviewRow
                              ? ` · ${reviewRow.phase === 'DRAWDOWN' ? 'DRAWDOWN' : 'ACCUMULATION'}`
                              : ''}
                          </span>
                        </div>
                        <p className="font-mono text-xs mt-0.5 tabular-nums uppercase">
                          {!glideEntry ? (
                            <span>
                              OUTSIDE WINDOW ({goal.startYear}–
                              {goal.glidePath[goal.glidePath.length - 1]?.year ?? goal.targetYear})
                            </span>
                          ) : actualTotal <= 0 ? (
                            <span>ENTER {reviewYear} EQUITY &amp; DEBT BALANCES</span>
                          ) : needsRebalance ? (
                            <span className="text-[var(--loss)] font-medium">
                              ▼ DRIFT {driftPct >= 0 ? '+' : ''}
                              {driftPct.toFixed(1)}% VS {targetEqPct}% EQ (±
                              {goal.rebalanceDriftThreshold}%)
                            </span>
                          ) : (
                            <span className="text-[var(--gain)] font-medium">
                              ▲ BALANCED · {actualEqPct.toFixed(1)}% / {targetEqPct}% EQ
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectGoal(goal._id)}
                      className="poster-btn-secondary self-start sm:self-center inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap shrink-0"
                    >
                      OPEN PLAN
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* 3-Column Poster Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 border-[3px] border-[var(--ink)]">
                    {/* Col 1: Corpus Check */}
                    <div className="lg:col-span-4 p-4 bg-[var(--mint)] border-b-[3px] lg:border-b-0 lg:border-r-[3px] border-[var(--ink)] space-y-3">
                      <div className="flex items-center justify-between font-mono text-[11px] uppercase font-medium">
                        <span>{reviewYear} CORPUS CHECK</span>
                        <span>
                          {reviewRow ? `${reviewRow.blendedReturnPercent.toFixed(1)}% EXP RET` : ''}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
                        <div>
                          <div className="text-[11px] uppercase">EXPECTED</div>
                          <div className="poster-display text-2xl mt-0.5">
                            {formatINR(expectedTotal, currencyFormat)}
                          </div>
                          <div className="text-[11px] mt-0.5">
                            E {formatINR(expectedEq, currencyFormat)} · D{' '}
                            {formatINR(expectedDebt, currencyFormat)}
                          </div>
                        </div>

                        <div>
                          <div className="text-[11px] uppercase">ACTUAL</div>
                          <div className="poster-display text-2xl mt-0.5">
                            {actualTotal > 0 ? formatINR(actualTotal, currencyFormat) : '—'}
                          </div>
                          <div
                            className={`text-[11px] font-medium mt-0.5 ${
                              actualTotal <= 0
                                ? ''
                                : totalDiff >= 0
                                  ? 'text-[var(--gain)]'
                                  : 'text-[var(--loss)]'
                            }`}
                          >
                            {actualTotal > 0
                              ? `${totalDiff >= 0 ? '▲' : '▼'} ${formatINR(totalDiff, currencyFormat, { signed: true })}`
                              : 'NOT RECORDED'}
                          </div>
                        </div>
                      </div>

                      {actualTotal > 0 && (
                        <div className="pt-2.5 border-t-2 border-[var(--ink)] grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                          <div>
                            EQ DIFF:{' '}
                            <strong
                              className={
                                eqDiffVsExpected >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                              }
                            >
                              {formatINR(eqDiffVsExpected, currencyFormat, { signed: true })}
                            </strong>
                          </div>
                          <div>
                            DT DIFF:{' '}
                            <strong
                              className={
                                debtDiffVsExpected >= 0
                                  ? 'text-[var(--gain)]'
                                  : 'text-[var(--loss)]'
                              }
                            >
                              {formatINR(debtDiffVsExpected, currencyFormat, { signed: true })}
                            </strong>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Col 2: Target vs Actual Split Strip */}
                    <div
                      className={`lg:col-span-4 p-4 border-b-[3px] lg:border-b-0 lg:border-r-[3px] border-[var(--ink)] space-y-3 ${
                        needsRebalance ? 'bg-[var(--yellow)]' : 'bg-[var(--paper)]'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] uppercase font-medium">
                        <span>SPLIT &amp; REBALANCE</span>
                        <span>BAND ±{goal.rebalanceDriftThreshold}%</span>
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between font-mono text-[11px] uppercase tabular-nums">
                          <span>TARGET {targetEqPct}% EQ</span>
                          <span>{targetDebtPct}% DT</span>
                        </div>
                        <div className="h-4 border-2 border-[var(--ink)] flex">
                          <div
                            className="h-full bg-[var(--vermilion)]"
                            style={{ width: `${targetEqPct}%` }}
                          />
                          <div
                            className="h-full bg-[var(--lilac)]"
                            style={{ width: `${targetDebtPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between font-mono text-[11px] uppercase tabular-nums">
                          <span>ACTUAL {actualTotal > 0 ? `${actualEqPct.toFixed(1)}%` : '—'} EQ</span>
                          <span>{actualTotal > 0 ? `${actualDebtPct.toFixed(1)}%` : '—'} DT</span>
                        </div>
                        <div className="h-4 border-2 border-[var(--ink)] bg-[var(--paper)] flex">
                          <div
                            className="h-full bg-[var(--vermilion)]"
                            style={{ width: `${actualTotal > 0 ? actualEqPct : 0}%` }}
                          />
                          <div
                            className="h-full bg-[var(--lilac)]"
                            style={{ width: `${actualTotal > 0 ? actualDebtPct : 0}%` }}
                          />
                        </div>
                      </div>

                      <div className="pt-1 font-mono text-xs tabular-nums">
                        {actualTotal <= 0 ? (
                          <span>NO {reviewYear} BALANCE</span>
                        ) : needsRebalance && shiftAbs > 0 ? (
                          <div className="space-y-1">
                            <p className="font-extrabold text-[var(--loss)] uppercase">
                              ▼{' '}
                              {rebalanceShiftEq > 0
                                ? `SHIFT ${formatINR(shiftAbs, currencyFormat)} EQ → DT`
                                : `SHIFT ${formatINR(shiftAbs, currencyFormat)} DT → EQ`}
                            </p>
                            {inflowTiltText && <p className="text-[11px]">{inflowTiltText}</p>}
                          </div>
                        ) : (
                          <p className="font-extrabold text-[var(--gain)] uppercase">
                            ▲ ON TARGET · NO SHIFT
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Col 3: Record Actuals + Save */}
                    <div className="lg:col-span-4 p-4 bg-[var(--paper)] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] uppercase font-medium">
                          RECORD {reviewYear} ACTUALS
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
                              className="font-mono text-[11px] font-extrabold underline uppercase"
                            >
                              FILL LIVE ({formatINR(liveEquity + liveDebt, 'COMPACT')})
                            </button>
                          )}
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="block">
                          <span className="font-mono text-[10px] uppercase">EQUITY (₹)</span>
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
                            className="mt-1 poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <span className="font-mono text-[10px] uppercase">DEBT (₹)</span>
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
                            className="mt-1 poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </label>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="font-mono text-[11px] tabular-nums leading-tight">
                          {nextRow && nextRow.phase === 'ACCUMULATION' ? (
                            <>
                              <strong>
                                {reviewYear + 1} SIP: {formatINR(nextRow.plannedMonthlySip, currencyFormat)}/MO
                              </strong>
                              {nextStepUp > 0 && <span> (+{nextStepUp}%)</span>}
                              <div>
                                E {formatINR(nextRow.targetEquityMonthlySip, currencyFormat)} · D{' '}
                                {formatINR(nextRow.targetDebtMonthlySip, currencyFormat)}
                              </div>
                            </>
                          ) : (
                            <span>DRAWDOWN / DONE IN {reviewYear + 1}</span>
                          )}
                        </div>

                        {glideEntry && (
                          <button
                            type="button"
                            disabled={savingGoalId === goal._id || (!isDirty && hasSavedActual)}
                            onClick={() => handleSaveGoalActuals(goal, draftEq, draftDebt)}
                            className={`inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap shrink-0 ${
                              isDirty || !hasSavedActual
                                ? 'poster-btn-primary'
                                : 'poster-btn-secondary'
                            }`}
                          >
                            {savingGoalId === goal._id ? (
                              'SAVING...'
                            ) : hasSavedActual && !isDirty ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                SAVED
                              </>
                            ) : (
                              <>
                                <Save className="w-3.5 h-3.5" />
                                SAVE
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* BAND 3: COMPARATIVE AUDIT CHARTS (INK) */}
      <section className="on-ink poster-band bg-[var(--ink)] text-[var(--paper)]">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div>
            <h2 className="poster-section-title text-[var(--paper)] mb-4">
              ACTUAL VS TARGET CORPUS
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 4, right: 12, left: 4, bottom: 0 }}>
                  <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="year"
                    tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                    axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                    tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                    axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(v) => formatINR(Number(v ?? 0), currencyFormat)}
                    contentStyle={{
                      backgroundColor: '#111111',
                      border: '2px solid #F1F1EA',
                      borderRadius: 0,
                      color: '#F1F1EA',
                      fontFamily: 'DM Mono, monospace',
                      fontSize: '12px',
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', fontFamily: 'DM Mono, monospace', color: '#F1F1EA' }}
                  />
                  <Bar dataKey="currentValue" name="Actual Corpus" fill="#D7FF3E" barSize={24} />
                  <Bar dataKey="targetCorpus" name="Target Corpus" fill="#F1F1EA" barSize={24} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:border-l-[3px] lg:border-[#2A2A27] lg:pl-8">
            <h2 className="poster-section-title text-[var(--paper)] mb-4">
              RETURN % VS BENCHMARK
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="year"
                    tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                    axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                    axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(v) => `${Number(v ?? 0).toFixed(2)}%`}
                    contentStyle={{
                      backgroundColor: '#111111',
                      border: '2px solid #F1F1EA',
                      borderRadius: 0,
                      color: '#F1F1EA',
                      fontFamily: 'DM Mono, monospace',
                      fontSize: '12px',
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', fontFamily: 'DM Mono, monospace', color: '#F1F1EA' }}
                  />
                  <Bar dataKey="portfolioGainPct" name="Portfolio Gain %" fill="#D7FF3E" barSize={24} />
                  <Bar dataKey="benchmarkPct" name="Benchmark %" fill="#A8A8A0" barSize={24} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      {/* BAND 4: ANNUAL AUDIT SNAPSHOTS TABLE (MINT) */}
      <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
        <h2 className="poster-section-title mb-4">AUDIT SNAPSHOTS</h2>

        <div className="overflow-x-auto border-t-[3px] border-[var(--ink)]">
          <table className="w-full text-left border-collapse text-xs min-w-[820px]">
            <thead>
              <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                <th className="py-3 pr-3">AUDIT YEAR</th>
                <th className="py-3 px-3 text-right">EXISTING CORPUS</th>
                <th className="py-3 px-3 text-right">YR INVESTED</th>
                <th className="py-3 px-3 text-right">CURRENT VALUE</th>
                <th className="py-3 px-3 text-right">GAINS</th>
                <th className="py-3 px-3 text-right">GAIN %</th>
                <th className="py-3 px-3 text-right">BENCHMARK %</th>
                <th className="py-3 px-3 text-right">FUNDING</th>
                <th className="py-3 pl-3 text-right">DEL</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.map((snap) => {
                const isExpanded = expandedId === snap._id;
                const alpha = snap.gainPercent - snap.benchmarkReturnPercent;
                return (
                  <React.Fragment key={snap._id}>
                    <tr className="border-b-2 border-[var(--ink)]">
                      <td className="py-3 pr-3">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : snap._id)}
                          className="flex items-center gap-2 text-left min-h-[40px]"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 shrink-0" />
                          )}
                          <div>
                            <div className="font-extrabold text-sm">{snap.label}</div>
                            <div className="font-mono text-[11px]">
                              {formatDateShort(snap.snapshotDate)}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatINR(snap.existingCorpus, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatINR(snap.currentYearInvestment, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-extrabold tabular-nums whitespace-nowrap">
                        {formatINR(snap.currentValue, currencyFormat)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                          snap.gains >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                        }`}
                      >
                        {snap.gains >= 0 ? '▲' : '▼'}{' '}
                        {formatINR(snap.gains, currencyFormat, { signed: true })}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-extrabold tabular-nums whitespace-nowrap">
                        {formatPercent(snap.gainPercent, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatPercent(snap.benchmarkReturnPercent, 2)}
                        <div
                          className={`text-[11px] font-medium ${
                            alpha >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                          }`}
                        >
                          {alpha >= 0 ? '▲ +' : '▼ '}
                          {alpha.toFixed(2)}% ALPHA
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-extrabold tabular-nums whitespace-nowrap">
                        {formatPercent(snap.goalFundingRatio, 1)}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(snap._id)}
                          aria-label="Delete snapshot"
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="border-b-2 border-[var(--ink)] bg-[var(--paper)]">
                        <td colSpan={9} className="p-5 space-y-3">
                          {snap.notes && (
                            <p className="font-mono text-xs">
                              <strong>AUDIT NOTES:</strong> {snap.notes}
                            </p>
                          )}
                          {snap.holdings.length > 0 && (
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs border-collapse min-w-[600px]">
                                <thead>
                                  <tr className="border-b-2 border-[var(--ink)] font-mono uppercase">
                                    <th className="py-2 text-left">GOAL</th>
                                    <th className="py-2 text-left">SCHEME</th>
                                    <th className="py-2 text-right">EXISTING</th>
                                    <th className="py-2 text-right">YR INV</th>
                                    <th className="py-2 text-right">VALUE</th>
                                    <th className="py-2 text-right">GAINS</th>
                                  </tr>
                                </thead>
                                <tbody className="font-mono tabular-nums">
                                  {snap.holdings.map((h, i) => (
                                    <tr key={i} className="border-b border-[var(--ink)]/40">
                                      <td className="py-2 font-sans font-extrabold">{h.goalName}</td>
                                      <td className="py-2 font-sans">{h.schemeName}</td>
                                      <td className="py-2 text-right">
                                        {formatINR(h.existingInvested, currencyFormat)}
                                      </td>
                                      <td className="py-2 text-right">
                                        {formatINR(h.currentYearInvested, currencyFormat)}
                                      </td>
                                      <td className="py-2 text-right font-extrabold">
                                        {formatINR(h.currentValue, currencyFormat)}
                                      </td>
                                      <td
                                        className={`py-2 text-right font-medium ${
                                          h.gains >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                                        }`}
                                      >
                                        {h.gains >= 0 ? '▲' : '▼'}{' '}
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
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink)]/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Capture annual audit snapshot"
        >
          <div className="w-full max-w-md border-[3px] border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)]">
            <div className="on-ink bg-[var(--ink)] text-[var(--paper)] px-5 py-4 flex items-center justify-between border-b-2 border-[var(--ink)]">
              <h3 className="poster-display text-xl uppercase">CAPTURE AUDIT SNAPSHOT</h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close modal"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCaptureSnapshot} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono uppercase mb-1">AUDIT YEAR</label>
                  <input
                    type="number"
                    required
                    value={year}
                    onChange={(e) => {
                      const y = Number(e.target.value);
                      setYear(y);
                      setLabel(`FY ${y} Annual Audit`);
                    }}
                    className="poster-input w-full px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">BENCHMARK RET (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={benchmark}
                    onChange={(e) => setBenchmark(Number(e.target.value))}
                    className="poster-input w-full px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-mono uppercase mb-1">LABEL</label>
                <input
                  type="text"
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="poster-input w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-mono uppercase mb-1">REBALANCING &amp; AUDIT NOTES</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Record rebalancing trades, tax harvesting, or SIP step-up decisions..."
                  className="poster-input w-full px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="poster-btn-secondary px-4 text-xs uppercase"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="poster-btn-primary px-5 text-xs uppercase"
                >
                  {saving ? 'CAPTURING...' : 'SAVE SNAPSHOT'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
