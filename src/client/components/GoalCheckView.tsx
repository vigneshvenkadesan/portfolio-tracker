'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  PauseCircle,
  RotateCcw,
  Save,
  Target,
} from 'lucide-react';
import {
  aggregateGoalPeriodBreakdown,
  applySipModificationToGoal,
  buildGoalYearlyCheckSummary,
  calculateGoalProjection,
  solveRequiredMonthlySipFromCurrentCorpus,
} from '../../shared/financeEngine.ts';
import { formatINR } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  DashboardSummary,
  GoalDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipScheduleDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { ActionButtonContent, useSubmitLock } from '../loadingUX.tsx';
import { GoalIllustration, getGoalMotifKind } from './GoalVisuals.tsx';

interface GoalCheckViewProps {
  goals: GoalDoc[];
  dashboard: DashboardSummary;
  investments: InvestmentDoc[];
  redemptions: RedemptionDoc[];
  snapshots: PortfolioSnapshotDoc[];
  sipSchedules: SipScheduleDoc[];
  selectedGoalId: string | null;
  currencyFormat: CurrencyFormat;
  onSelectGoal: (goalId: string) => void;
  onOpenGoalPlan: (goalId: string) => void;
  onNavigateSips: () => void;
  onOpenNewGoal: () => void;
  onRefresh: () => Promise<void>;
}

const RETURN_METHOD_LABEL: Record<string, string> = {
  '1Y_DIETZ': '1Y DIETZ',
  ANNUALIZED_XIRR: 'XIRR',
  FIFO_GAIN: 'FIFO %',
  USER_INPUT: 'MANUAL',
};

export function GoalCheckView({
  goals,
  dashboard,
  investments,
  redemptions,
  snapshots,
  sipSchedules,
  selectedGoalId,
  currencyFormat,
  onSelectGoal,
  onOpenGoalPlan,
  onNavigateSips,
  onOpenNewGoal,
  onRefresh,
}: GoalCheckViewProps) {
  const activeGoal = useMemo(
    () => goals.find((g) => g._id === selectedGoalId) ?? goals[0] ?? null,
    [goals, selectedGoalId]
  );

  const currentCalendarYear = new Date().getFullYear();

  const defaultYearForGoal = useMemo(() => {
    if (!activeGoal || activeGoal.glidePath.length === 0) return currentCalendarYear;
    const years = activeGoal.glidePath.map((g) => g.year);
    if (years.includes(currentCalendarYear)) return currentCalendarYear;
    const firstUpcoming = years.find((y) => y >= currentCalendarYear);
    return firstUpcoming ?? years[0];
  }, [activeGoal, currentCalendarYear]);

  const [checkYear, setCheckYear] = useState<number>(defaultYearForGoal);
  const [eqBenchmarkInput, setEqBenchmarkInput] = useState<string>('12');
  const [dtBenchmarkInput, setDtBenchmarkInput] = useState<string>('7');
  const [fundOverrides, setFundOverrides] = useState<Record<string, number | null>>({});
  const [nextYearSipInput, setNextYearSipInput] = useState<string>('');
  const [nextYearEqPctInput, setNextYearEqPctInput] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const { isLocked: saveLocked, runLocked: runSaveLocked } = useSubmitLock();
  const [pausingScheduleId, setPausingScheduleId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setCheckYear(defaultYearForGoal);
  }, [activeGoal?._id, defaultYearForGoal]);

  // Sync benchmark & fund return overrides when goal or checkYear changes
  useEffect(() => {
    if (!activeGoal) return;
    const entry = activeGoal.glidePath.find((e) => e.year === checkYear);
    const nextEntry = activeGoal.glidePath.find((e) => e.year === checkYear + 1);
    const defaultEq =
      entry?.actualEquityBenchmarkPercent ??
      entry?.equityReturnPercent ??
      activeGoal.equityReturnAssumption ??
      12;
    const defaultDt =
      entry?.actualDebtBenchmarkPercent ??
      entry?.debtReturnPercent ??
      activeGoal.debtReturnAssumption ??
      7;
    setEqBenchmarkInput(String(defaultEq));
    setDtBenchmarkInput(String(defaultDt));
    setFundOverrides(entry?.fundReturnOverrides ? { ...entry.fundReturnOverrides } : {});
    setNextYearEqPctInput(
      String(nextEntry?.equityPercent ?? entry?.equityPercent ?? 60)
    );
    setStatusMessage(null);
    setErrorMessage(null);
  }, [activeGoal, checkYear]);

  const availableYears = useMemo(() => {
    if (!activeGoal) return [currentCalendarYear];
    const accumEnd = Math.min(activeGoal.targetYear, activeGoal.startYear + 30);
    const list = activeGoal.glidePath
      .filter((e) => e.year <= accumEnd)
      .map((e) => e.year);
    return list.length > 0 ? list : [currentCalendarYear];
  }, [activeGoal, currentCalendarYear]);

  const parsedEqBench = Number.isFinite(Number(eqBenchmarkInput)) ? Number(eqBenchmarkInput) : 12;
  const parsedDtBench = Number.isFinite(Number(dtBenchmarkInput)) ? Number(dtBenchmarkInput) : 7;

  const checkResult = useMemo(() => {
    if (!activeGoal) return null;
    return buildGoalYearlyCheckSummary({
      goal: activeGoal,
      holdings: dashboard.holdings,
      investments,
      redemptions,
      snapshots,
      sipSchedules,
      checkYear,
      equityBenchmarkPercent: parsedEqBench,
      debtBenchmarkPercent: parsedDtBench,
      fundReturnOverrides: fundOverrides,
    });
  }, [
    activeGoal,
    dashboard.holdings,
    investments,
    redemptions,
    snapshots,
    sipSchedules,
    checkYear,
    parsedEqBench,
    parsedDtBench,
    fundOverrides,
  ]);

  // Initialize recommended catch-up SIP when checkResult recomputes on goal/year switch
  useEffect(() => {
    if (!checkResult) return;
    setNextYearSipInput(String(checkResult.nextYearRecommendedSip));
  }, [activeGoal?._id, checkYear, checkResult?.nextYearRecommendedSip]);

  const parsedNextSip = Math.max(0, Math.round(Number(nextYearSipInput) || 0));
  const parsedNextEqPct = Math.max(0, Math.min(100, Math.round(Number(nextYearEqPctInput) || 0)));
  const parsedNextDtPct = 100 - parsedNextEqPct;

  // Live rebalancing analysis for the selected checkYear
  const rebalanceDetails = useMemo(() => {
    if (!activeGoal || !checkResult) return null;
    const breakdown = aggregateGoalPeriodBreakdown(activeGoal, investments, activeGoal._id);
    const proj = calculateGoalProjection({
      goal: activeGoal,
      actualAnnualInflowsByYear: breakdown.totalInflowsByYear,
      actualEquityValue: checkResult.actualEquityValue,
      actualDebtValue: checkResult.actualDebtValue,
      currentYear: checkYear,
    });
    return {
      rebalancing: proj.rebalancing,
      rebalanceDates: proj.timeline?.rebalanceDates ?? [],
      endDate: proj.timeline?.endDate ?? activeGoal.endDate ?? null,
    };
  }, [activeGoal, checkResult, investments, checkYear]);

  // Live preview of applying user's next-year fix (SIP + Eq/Debt ratio)
  const fixPreview = useMemo(() => {
    if (!activeGoal || !checkResult || !checkResult.hasNextYearInPlan) return null;
    const breakdown = aggregateGoalPeriodBreakdown(activeGoal, investments, activeGoal._id);
    const trialRatioGoal: GoalDoc = {
      ...activeGoal,
      glidePath: activeGoal.glidePath.map((entry) =>
        entry.year === checkResult.nextYear
          ? {
              ...entry,
              equityPercent: parsedNextEqPct,
              debtPercent: parsedNextDtPct,
            }
          : entry
      ),
    };
    const reSolvedForRatio = solveRequiredMonthlySipFromCurrentCorpus({
      goal: trialRatioGoal,
      actualAnnualInflowsByYear: breakdown.totalInflowsByYear,
      actualEquityValue: checkResult.actualEquityValue,
      actualDebtValue: checkResult.actualDebtValue,
      effectiveDate: checkResult.nextYearStartDate,
    });
    const modifiedGoal = applySipModificationToGoal(trialRatioGoal, {
      action: 'MODIFY',
      newMonthlySip: parsedNextSip,
      effectiveDate: checkResult.nextYearStartDate,
      applyForwardYears: true,
    });
    const proj = calculateGoalProjection({
      goal: modifiedGoal,
      actualAnnualInflowsByYear: breakdown.totalInflowsByYear,
      actualEquityValue: checkResult.actualEquityValue,
      actualDebtValue: checkResult.actualDebtValue,
    });
    const targetCorpus =
      activeGoal.type === 'RETIREMENT'
        ? proj.requiredRetirementCorpus
        : proj.inflatedTargetAtGoalYear;
    const coveragePct =
      targetCorpus > 0 ? Number(((proj.projectedCorpusAtTarget / targetCorpus) * 100).toFixed(1)) : 100;

    let eqSip = Math.round((parsedNextSip * parsedNextEqPct) / 100);
    let dtSip = Math.max(0, parsedNextSip - eqSip);
    if (parsedNextSip > 0 && checkResult.actualCorpus > 0) {
      const horizonEnd = checkResult.actualCorpus + parsedNextSip * 12;
      const desiredEq = (horizonEnd * parsedNextEqPct) / 100;
      const neededEq = desiredEq - checkResult.actualEquityValue;
      eqSip = Math.max(0, Math.min(parsedNextSip, Math.round(neededEq / 12)));
      dtSip = Math.max(0, parsedNextSip - eqSip);
    }

    return {
      recommendedSipForRatio: reSolvedForRatio.recommendedMonthlySip,
      projectedAtTarget: proj.projectedCorpusAtTarget,
      targetCorpus,
      coveragePct,
      surplusOrShortfall: proj.projectedCorpusAtTarget - targetCorpus,
      eqSip,
      dtSip,
    };
  }, [activeGoal, checkResult, investments, parsedNextSip, parsedNextEqPct, parsedNextDtPct]);

  const handleSaveBenchmarksOnly = () =>
    runSaveLocked(async () => {
      if (!activeGoal || !checkResult) return;
      setSaving(true);
      setStatusMessage(null);
      setErrorMessage(null);
      try {
        const cleanedOverrides: Record<string, number> = {};
        for (const [k, v] of Object.entries(fundOverrides)) {
          if (v !== null && v !== undefined && Number.isFinite(Number(v))) {
            cleanedOverrides[k] = Number(v);
          }
        }
        const nextGlide = activeGoal.glidePath.map((entry) =>
          entry.year === checkYear
            ? {
                ...entry,
                actualEquityBenchmarkPercent: parsedEqBench,
                actualDebtBenchmarkPercent: parsedDtBench,
                fundReturnOverrides:
                  Object.keys(cleanedOverrides).length > 0 ? cleanedOverrides : null,
              }
            : entry
        );
        await api.updateGoal(activeGoal._id, { glidePath: nextGlide });
        await onRefresh();
        setStatusMessage(
          `SAVED ${checkYear} BENCHMARKS (${parsedEqBench}% EQ / ${parsedDtBench}% DT) FOR ${activeGoal.name.toUpperCase()}.`
        );
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to save benchmarks.');
      } finally {
        setSaving(false);
      }
    });

  const handleApplyNextYearFix = () =>
    runSaveLocked(async () => {
      if (!activeGoal || !checkResult) return;
      setSaving(true);
      setStatusMessage(null);
      setErrorMessage(null);
      try {
        const cleanedOverrides: Record<string, number> = {};
        for (const [k, v] of Object.entries(fundOverrides)) {
          if (v !== null && v !== undefined && Number.isFinite(Number(v))) {
            cleanedOverrides[k] = Number(v);
          }
        }

        const updatedGlide = activeGoal.glidePath.map((entry) => {
          if (entry.year === checkYear) {
            return {
              ...entry,
              actualEquityBenchmarkPercent: parsedEqBench,
              actualDebtBenchmarkPercent: parsedDtBench,
              fundReturnOverrides:
                Object.keys(cleanedOverrides).length > 0 ? cleanedOverrides : null,
            };
          }
          if (entry.year === checkResult.nextYear) {
            return {
              ...entry,
              equityPercent: parsedNextEqPct,
              debtPercent: parsedNextDtPct,
            };
          }
          return entry;
        });

        await api.updateGoal(activeGoal._id, { glidePath: updatedGlide });

        const sipChanged =
          checkResult.hasNextYearInPlan &&
          parsedNextSip !== checkResult.nextYearCurrentSip;
        if (checkResult.hasNextYearInPlan) {
          await api.modifyGoalSip(activeGoal._id, {
            action: 'MODIFY',
            newMonthlySip: parsedNextSip,
            effectiveDate: checkResult.nextYearStartDate,
            applyForwardYears: true,
            strategyChosen: 'MAINTAIN_DATE',
            reason: `${checkYear} Yearly Plan Check (${parsedEqBench}% Eq / ${parsedDtBench}% Dt benchmark) — Fixed ${checkResult.nextYear} SIP to ${formatINR(parsedNextSip, 'FULL')}/mo (${parsedNextEqPct}/${parsedNextDtPct} Eq/Debt)`,
          });
        }

        await onRefresh();
        setStatusMessage(
          sipChanged || checkResult.hasNextYearInPlan
            ? `FIXED ${checkResult.nextYear} PLAN: ${formatINR(parsedNextSip, 'FULL')}/MO (${parsedNextEqPct}% EQ / ${parsedNextDtPct}% DT) & SAVED ${checkYear} BENCHMARKS.`
            : `SAVED ${checkYear} YEARLY CHECK & BENCHMARKS.`
        );
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to apply next-year fix.');
      } finally {
        setSaving(false);
      }
    });

  const handlePauseLaggingSip = async (scheduleId: string, schemeName: string) => {
    setPausingScheduleId(scheduleId);
    setErrorMessage(null);
    try {
      await api.updateSipSchedule(scheduleId, { status: 'PAUSED' });
      await onRefresh();
      setStatusMessage(`PAUSED AUTOMATED SIP FOR ${schemeName.toUpperCase()}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to pause SIP schedule.');
    } finally {
      setPausingScheduleId(null);
    }
  };

  if (!activeGoal || !checkResult) {
    return (
      <div className="poster-band bg-[var(--paper)] text-[var(--ink)] text-center py-16">
        <p className="poster-section-title">NO GOALS TO CHECK YET</p>
        <button
          type="button"
          onClick={onOpenNewGoal}
          className="mt-5 poster-btn-primary px-6 text-sm uppercase"
        >
          CREATE YOUR FIRST GOAL
        </button>
      </div>
    );
  }

  const motif = getGoalMotifKind(activeGoal.type, activeGoal.name);

  return (
    <div className="w-full">
      {/* BAND 1: GOAL & YEAR CHECK HEADER + 4-POINT VERDICT */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
          <button
            type="button"
            onClick={() => onOpenGoalPlan(activeGoal._id)}
            className="poster-btn-secondary inline-flex items-center gap-1.5 px-3 text-[11px] sm:text-xs uppercase"
          >
            <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" />
            <span className="sm:hidden">GOAL</span>
            <span className="hidden sm:inline">BACK TO GOAL PLAN</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5">
            <label className="poster-input inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 text-[11px] sm:text-xs font-mono uppercase">
              <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="hidden sm:inline">CHECK YEAR</span>
              <select
                aria-label="Check plan year"
                value={checkYear}
                onChange={(e) => setCheckYear(Number(e.target.value))}
                className="bg-transparent font-mono font-extrabold text-[var(--ink)] focus:outline-none cursor-pointer"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y} {y === currentCalendarYear ? '· NOW' : ''}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={onNavigateSips}
              className="poster-btn-secondary inline-flex items-center gap-1 px-2.5 sm:px-3.5 text-[11px] sm:text-xs uppercase whitespace-nowrap"
            >
              SIPS
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Horizontal Goal Switcher Pills */}
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1.5 sm:pb-2 no-scrollbar border-b-[3px] border-[var(--ink)] mb-3 sm:mb-5">
          {goals.map((g) => {
            const selected = g._id === activeGoal._id;
            return (
              <button
                key={g._id}
                type="button"
                onClick={() => onSelectGoal(g._id)}
                className={`min-h-[36px] sm:min-h-[44px] px-3 sm:px-4 text-[11px] sm:text-xs font-extrabold uppercase whitespace-nowrap shrink-0 border-2 border-[var(--ink)] transition-colors ${
                  selected
                    ? 'bg-[var(--ink)] text-[var(--lime)]'
                    : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                }`}
              >
                {g.name} · {g.targetYear}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-2.5 sm:gap-4">
          <div className="flex items-start gap-2.5 sm:gap-4 min-w-0">
            <span className="sm:hidden shrink-0">
              <GoalIllustration motif={motif} size={36} />
            </span>
            <span className="hidden sm:inline-flex shrink-0">
              <GoalIllustration motif={motif} size={52} />
            </span>
            <div>
              <p className="font-mono text-[10px] sm:text-xs uppercase tracking-wider tabular-nums">
                {checkYear} CHECK → {checkResult.nextYear}
              </p>
              <h1 className="mt-0.5 sm:mt-1 poster-display text-2xl sm:text-5xl uppercase leading-none">
                {activeGoal.name}
              </h1>
              <p className="mt-1 sm:mt-2 font-mono text-[10px] sm:text-sm font-medium uppercase">
                {checkResult.overallStatus === 'ON_TRACK' ? '● ON TRACK' : '▲ NEEDS FIX'}
                {' · '}
                {checkResult.beatCount}/{checkResult.fundEvaluations.length} BEAT BENCH
              </p>
            </div>
          </div>

          <span
            className={`px-3 py-1.5 sm:px-4 sm:py-2 border-2 sm:border-[3px] border-[var(--ink)] font-mono text-[10px] sm:text-xs font-extrabold uppercase whitespace-nowrap shrink-0 self-start lg:self-auto ${
              checkResult.overallStatus === 'ON_TRACK' ? 'bg-[var(--lime)]' : 'bg-[var(--yellow)]'
            }`}
          >
            {checkResult.overallStatus === 'ON_TRACK'
              ? `● ${checkYear} ON PLAN`
              : `▲ FIX ${checkResult.issues.length} IN ${checkResult.nextYear}`}
          </span>
        </div>

        {statusMessage && (
          <div className="mt-4 px-4 py-2.5 bg-[var(--lime)] border-2 border-[var(--ink)] font-mono text-xs font-bold uppercase">
            ▲ {statusMessage}
          </div>
        )}
        {errorMessage && (
          <div className="mt-4 px-4 py-2.5 bg-[var(--yellow)] border-2 border-[var(--ink)] font-mono text-xs font-bold uppercase">
            ▼ {errorMessage}
          </div>
        )}

        {/* 4 Simple Plan-vs-Actual Verdict Cards */}
        <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-5">
          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">{checkYear} CORPUS</span>
              <span className="poster-stat-value">
                {formatINR(checkResult.actualCorpus, currencyFormat)}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              {checkResult.corpusDiff >= 0 ? '▲' : '▼'}{' '}
              {formatINR(checkResult.corpusDiff, currencyFormat, { signed: true })} VS PLAN (
              {formatINR(checkResult.expectedCorpus, currencyFormat)})
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">{checkYear} SIP / MO</span>
              <span className="poster-stat-value">
                {formatINR(checkResult.actualMonthlySip, 'FULL')}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              PLANNED {formatINR(checkResult.plannedMonthlySip, 'FULL')}/MO
              {checkResult.lumpSumAdded > 0
                ? ` · +${formatINR(checkResult.lumpSumAdded, currencyFormat)} LUMPSUM`
                : ''}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">EQ / DEBT SPLIT</span>
              <span className="poster-stat-value">
                {checkResult.actualCorpus > 0
                  ? `${checkResult.actualEquityPercent.toFixed(0)}E / ${checkResult.actualDebtPercent.toFixed(0)}D`
                  : '—'}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums uppercase">
              TARGET {checkResult.targetEquityPercent}E / {checkResult.targetDebtPercent}D ·{' '}
              {checkResult.rebalanceShiftText}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">FUND CHECK ({checkYear})</span>
              <span className="poster-stat-value">
                {checkResult.beatCount}/{checkResult.fundEvaluations.length}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs uppercase tabular-nums">
              {checkResult.beatCount} BEAT · {checkResult.inlineCount} IN-LINE ·{' '}
              {checkResult.laggedCount} LAGGED
            </p>
          </div>
        </div>

        {checkResult.issues.length > 0 && (
          <div className="mt-5 p-3.5 bg-[var(--yellow)] border-2 border-[var(--ink)] font-mono text-xs space-y-1">
            <div className="font-extrabold uppercase">ACTION ITEMS TO FIX IN {checkResult.nextYear}:</div>
            {checkResult.issues.map((issue) => (
              <div key={issue}>• {issue}</div>
            ))}
          </div>
        )}
      </section>

      {/* BAND 2: BENCHMARK RETURN INPUT & FUND VALIDATION TABLE (PAPER) */}
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h2 className="poster-section-title">
              BENCHMARK RETURN &amp; FUND CHECK ({checkYear})
            </h2>
            <p className="mt-1 font-mono text-xs uppercase">
              ENTER {checkYear} EQUITY &amp; DEBT BENCHMARK RETURNS TO VALIDATE EACH FUND IN{' '}
              {activeGoal.name.toUpperCase()}
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="block font-mono text-[10px] font-extrabold uppercase">
                EQUITY BENCHMARK ({checkYear}) %
              </span>
              <input
                type="number"
                step={0.1}
                aria-label="Equity benchmark return percent"
                value={eqBenchmarkInput}
                onChange={(e) => setEqBenchmarkInput(e.target.value)}
                className="mt-1 poster-input w-28 px-2.5 py-1.5 text-sm font-mono font-extrabold text-right tabular-nums"
              />
            </label>

            <label className="block">
              <span className="block font-mono text-[10px] font-extrabold uppercase">
                DEBT BENCHMARK ({checkYear}) %
              </span>
              <input
                type="number"
                step={0.1}
                aria-label="Debt benchmark return percent"
                value={dtBenchmarkInput}
                onChange={(e) => setDtBenchmarkInput(e.target.value)}
                className="mt-1 poster-input w-28 px-2.5 py-1.5 text-sm font-mono font-extrabold text-right tabular-nums"
              />
            </label>

            <button
              type="button"
              disabled={saving || saveLocked}
              onClick={handleSaveBenchmarksOnly}
              className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap"
            >
              <ActionButtonContent
                busy={saving || saveLocked}
                idleLabel="SAVE BENCHMARKS"
                busyLabel="SAVING..."
                idleIcon={<Save className="w-3.5 h-3.5" />}
              />
            </button>
          </div>
        </div>

        {checkResult.fundEvaluations.length === 0 ? (
          <div className="p-6 border-[3px] border-[var(--ink)] bg-[var(--mint)]/35 font-mono text-xs uppercase text-center">
            NO ACTIVE FUNDS HELD FOR {activeGoal.name.toUpperCase()} YET. IMPORT CAMS OR ADD A LUMP SUM TO VALIDATE FUND PERFORMANCE.
          </div>
        ) : (
          <>
            {/* Mobile Card Layout for Fund Benchmark Validation */}
            <div className="md:hidden space-y-3">
              {checkResult.fundEvaluations.map((f) => {
                const hasUserOverride =
                  fundOverrides[f.holdingKey] !== undefined &&
                  fundOverrides[f.holdingKey] !== null;
                return (
                  <div
                    key={f.holdingKey}
                    className={`p-4 border-[3px] border-[var(--ink)] space-y-3 font-mono text-xs tabular-nums ${
                      f.verdict === 'LAGGED' ? 'bg-[var(--yellow)]/45' : 'bg-[var(--paper)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-sans font-extrabold text-sm leading-snug">
                          {f.schemeName}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span
                            className={`px-1.5 py-0.5 border border-[var(--ink)] font-bold ${
                              f.assetClass === 'EQUITY'
                                ? 'bg-[var(--vermilion)]'
                                : 'bg-[var(--lilac)]'
                            }`}
                          >
                            {f.assetClass}
                          </span>
                          <span>FOLIO {f.folioNumber}</span>
                          {f.automatedMonthlySip > 0 && (
                            <span className="px-1.5 py-0.5 bg-[var(--lime)] border border-[var(--ink)] font-bold">
                              SIP {formatINR(f.automatedMonthlySip, 'FULL')}/MO
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 border border-[var(--ink)] font-extrabold text-[10px] uppercase ${
                          f.verdict === 'BEAT'
                            ? 'bg-[var(--lime)]'
                            : f.verdict === 'INLINE'
                              ? 'bg-[var(--mint)]'
                              : f.verdict === 'LAGGED'
                                ? 'bg-[var(--vermilion)]'
                                : 'bg-[var(--paper)]'
                        }`}
                      >
                        {f.verdict === 'BEAT'
                          ? '▲ BEAT'
                          : f.verdict === 'INLINE'
                            ? '● NEAR'
                            : f.verdict === 'LAGGED'
                              ? '▼ LAGGED'
                              : '○ NO DATA'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--ink)]/25">
                      <div>
                        <span className="block text-[10px] uppercase">HELD / COST</span>
                        <strong>{formatINR(f.currentValue, currencyFormat)}</strong>
                        <span className="block text-[10px] text-[var(--ink)]/75">
                          {formatINR(f.netInvested, currencyFormat)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">BENCHMARK</span>
                        <strong>{f.benchmarkPercent.toFixed(1)}%</strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">ALPHA</span>
                        <strong
                          className={
                            f.alphaPercent >= 0
                              ? 'text-[var(--gain)]'
                              : f.verdict === 'LAGGED'
                                ? 'text-[var(--loss)]'
                                : 'text-[var(--ink)]'
                          }
                        >
                          {f.alphaPercent >= 0 ? '+' : ''}
                          {f.alphaPercent.toFixed(2)}%
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ink)]/25">
                      <label className="inline-flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase">
                          {checkYear} % ({RETURN_METHOD_LABEL[f.returnMethod] ?? f.returnMethod})
                        </span>
                        <input
                          type="number"
                          step={0.1}
                          aria-label={`${checkYear} return percent for ${f.schemeName} mobile`}
                          value={
                            hasUserOverride
                              ? fundOverrides[f.holdingKey]!
                              : f.computedReturnPercent
                          }
                          onChange={(e) => {
                            const raw = e.target.value;
                            setFundOverrides((prev) => ({
                              ...prev,
                              [f.holdingKey]: raw === '' ? null : Number(raw),
                            }));
                          }}
                          className={`w-24 min-h-[44px] border-2 border-[var(--ink)] px-2.5 text-right text-sm font-extrabold ${
                            hasUserOverride ? 'bg-[var(--lime)]' : 'bg-[var(--paper)]'
                          }`}
                        />
                      </label>
                      {hasUserOverride && (
                        <button
                          type="button"
                          onClick={() =>
                            setFundOverrides((prev) => {
                              const copy = { ...prev };
                              delete copy[f.holdingKey];
                              return copy;
                            })
                          }
                          className="min-h-[44px] px-3 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] font-bold uppercase text-xs"
                        >
                          RESET
                        </button>
                      )}
                    </div>

                    <p className="font-sans text-xs">{f.recommendation}</p>
                    {f.verdict === 'LAGGED' && f.activeSipScheduleId && (
                      <button
                        type="button"
                        disabled={pausingScheduleId === f.activeSipScheduleId}
                        onClick={() =>
                          handlePauseLaggingSip(f.activeSipScheduleId!, f.schemeName)
                        }
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-xs font-extrabold uppercase"
                      >
                        <PauseCircle className="w-4 h-4" />
                        {pausingScheduleId === f.activeSipScheduleId
                          ? 'PAUSING...'
                          : 'PAUSE SIP SCHEDULE'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table Layout */}
            <div className="hidden md:block overflow-x-auto border-[3px] border-[var(--ink)] bg-[var(--paper)]">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums min-w-[820px]">
                <thead className="bg-[var(--yellow)] border-b-[3px] border-[var(--ink)] uppercase">
                  <tr>
                    <th className="py-3 px-3">FUND NAME · FOLIO</th>
                    <th className="py-3 px-3 text-right">INVESTED / HELD</th>
                    <th className="py-3 px-3 text-right">{checkYear} RETURN %</th>
                    <th className="py-3 px-3 text-right">BENCHMARK %</th>
                    <th className="py-3 px-3 text-right">ALPHA</th>
                    <th className="py-3 px-3">VERDICT</th>
                    <th className="py-3 px-3">NEXT-YR ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {checkResult.fundEvaluations.map((f) => {
                    const hasUserOverride =
                      fundOverrides[f.holdingKey] !== undefined &&
                      fundOverrides[f.holdingKey] !== null;
                    return (
                      <tr
                        key={f.holdingKey}
                        className={`border-b-2 border-[var(--ink)] ${
                          f.verdict === 'LAGGED' ? 'bg-[var(--yellow)]/45' : ''
                        }`}
                      >
                        <td className="py-3 px-3">
                          <div className="font-sans font-extrabold text-xs sm:text-sm">
                            {f.schemeName}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span
                              className={`px-1.5 py-0.5 border border-[var(--ink)] font-bold ${
                                f.assetClass === 'EQUITY'
                                  ? 'bg-[var(--vermilion)]'
                                  : 'bg-[var(--lilac)]'
                              }`}
                            >
                              {f.assetClass}
                            </span>
                            <span>FOLIO {f.folioNumber}</span>
                            {f.automatedMonthlySip > 0 && (
                              <span className="px-1.5 py-0.5 bg-[var(--lime)] border border-[var(--ink)] font-bold">
                                SIP {formatINR(f.automatedMonthlySip, 'FULL')}/MO
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="font-extrabold">
                            {formatINR(f.currentValue, currencyFormat)}
                          </div>
                          <div className="text-[10px] text-[var(--ink)]/75">
                            COST {formatINR(f.netInvested, currencyFormat)}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                step={0.1}
                                aria-label={`${checkYear} return percent for ${f.schemeName}`}
                                value={
                                  hasUserOverride
                                    ? fundOverrides[f.holdingKey]!
                                    : f.computedReturnPercent
                                }
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setFundOverrides((prev) => ({
                                    ...prev,
                                    [f.holdingKey]: raw === '' ? null : Number(raw),
                                  }));
                                }}
                                className={`w-20 border-2 border-[var(--ink)] px-2 py-1 text-right text-xs font-extrabold ${
                                  hasUserOverride ? 'bg-[var(--lime)]' : 'bg-[var(--paper)]'
                                }`}
                              />
                              {hasUserOverride && (
                                <button
                                  type="button"
                                  title="Reset to calculated return"
                                  onClick={() =>
                                    setFundOverrides((prev) => {
                                      const copy = { ...prev };
                                      delete copy[f.holdingKey];
                                      return copy;
                                    })
                                  }
                                  className="p-1 border border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)]"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                            <span className="text-[9px] uppercase text-[var(--ink)]/70">
                              {RETURN_METHOD_LABEL[f.returnMethod] ?? f.returnMethod}
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-bold">
                          {f.benchmarkPercent.toFixed(1)}%
                        </td>

                        <td
                          className={`py-3 px-3 text-right whitespace-nowrap font-extrabold ${
                            f.alphaPercent >= 0
                              ? 'text-[var(--gain)]'
                              : f.verdict === 'LAGGED'
                                ? 'text-[var(--loss)]'
                                : 'text-[var(--ink)]'
                          }`}
                        >
                          {f.alphaPercent >= 0 ? '+' : ''}
                          {f.alphaPercent.toFixed(2)}%
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 border border-[var(--ink)] font-extrabold text-[10px] uppercase ${
                              f.verdict === 'BEAT'
                                ? 'bg-[var(--lime)]'
                                : f.verdict === 'INLINE'
                                  ? 'bg-[var(--mint)]'
                                  : f.verdict === 'LAGGED'
                                    ? 'bg-[var(--vermilion)]'
                                    : 'bg-[var(--paper)]'
                            }`}
                          >
                            {f.verdict === 'BEAT'
                              ? '▲ BEAT BENCHMARK'
                              : f.verdict === 'INLINE'
                                ? '● NEAR BENCHMARK'
                                : f.verdict === 'LAGGED'
                                  ? '▼ LAGGED'
                                  : '○ NO DATA'}
                          </span>
                        </td>

                        <td className="py-3 px-3 font-sans text-xs">
                          <div className="space-y-1.5">
                            <div>{f.recommendation}</div>
                            {f.verdict === 'LAGGED' && f.activeSipScheduleId && (
                              <button
                                type="button"
                                disabled={pausingScheduleId === f.activeSipScheduleId}
                                onClick={() =>
                                  handlePauseLaggingSip(f.activeSipScheduleId!, f.schemeName)
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[10px] font-extrabold uppercase"
                              >
                                <PauseCircle className="w-3 h-3" />
                                {pausingScheduleId === f.activeSipScheduleId
                                  ? 'PAUSING...'
                                  : 'PAUSE SIP SCHEDULE'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* BAND 2B: REBALANCE DETAILS (YELLOW) */}
      {rebalanceDetails && (
        <section className="poster-band bg-[var(--yellow)] text-[var(--ink)] space-y-3 sm:space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 sm:gap-3">
            <div>
              <h2 className="poster-section-title">
                REBALANCE ({rebalanceDetails.rebalancing.year})
              </h2>
              <p className="hidden sm:block font-mono text-[11px] uppercase tabular-nums mt-0.5">
                {rebalanceDetails.rebalanceDates.length > 0
                  ? `ANNUAL BOUNDARIES: ${rebalanceDetails.rebalanceDates.slice(0, 3).join(', ')}${rebalanceDetails.rebalanceDates.length > 3 ? '…' : ''}`
                  : rebalanceDetails.endDate
                    ? `GOAL END: ${rebalanceDetails.endDate}`
                    : `TARGET DRIFT THRESHOLD: ±${activeGoal.rebalanceDriftThreshold ?? 5}%`}
              </p>
            </div>
            <span
              className={`font-mono text-xs sm:text-sm font-extrabold uppercase ${
                rebalanceDetails.rebalancing.driftAlert
                  ? 'text-[var(--loss)]'
                  : 'text-[var(--gain)]'
              }`}
            >
              {rebalanceDetails.rebalancing.driftAlert
                ? `▼ ${rebalanceDetails.rebalancing.driftPercent.toFixed(1)}% DRIFT`
                : '▲ ALIGNED'}
            </span>
          </div>

          {/* Target vs Actual Horizontal Mix Strips */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-5">
            <div>
              <div className="flex justify-between font-mono text-[10px] sm:text-xs uppercase mb-1 tabular-nums">
                <span>TARGET MIX</span>
                <strong>
                  {rebalanceDetails.rebalancing.targetEquityPercent}% EQ /{' '}
                  {rebalanceDetails.rebalancing.targetDebtPercent}% DT
                </strong>
              </div>
              <div className="h-7 sm:h-9 w-full border-[3px] border-[var(--ink)] flex bg-[var(--paper)]">
                {rebalanceDetails.rebalancing.targetEquityPercent > 0 && (
                  <div
                    className="h-full bg-[var(--vermilion)] flex items-center px-2 font-mono text-[10px] sm:text-xs font-medium overflow-hidden"
                    style={{ width: `${rebalanceDetails.rebalancing.targetEquityPercent}%` }}
                  >
                    {rebalanceDetails.rebalancing.targetEquityPercent >= 18
                      ? `${rebalanceDetails.rebalancing.targetEquityPercent}% EQ`
                      : ''}
                  </div>
                )}
                {rebalanceDetails.rebalancing.targetDebtPercent > 0 && (
                  <div
                    className={`h-full bg-[var(--lilac)] flex items-center justify-end px-2 font-mono text-[10px] sm:text-xs font-medium overflow-hidden ${
                      rebalanceDetails.rebalancing.targetEquityPercent > 0
                        ? 'border-l-[3px] border-[var(--ink)]'
                        : ''
                    }`}
                    style={{ width: `${rebalanceDetails.rebalancing.targetDebtPercent}%` }}
                  >
                    {rebalanceDetails.rebalancing.targetDebtPercent >= 18
                      ? `${rebalanceDetails.rebalancing.targetDebtPercent}% DT`
                      : ''}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="flex justify-between font-mono text-[10px] sm:text-xs uppercase mb-1 tabular-nums">
                <span>
                  ACTUAL · {formatINR(rebalanceDetails.rebalancing.actualCorpus, currencyFormat)}
                </span>
                <strong>
                  {rebalanceDetails.rebalancing.actualEquityPercent.toFixed(1)}% EQ /{' '}
                  {rebalanceDetails.rebalancing.actualDebtPercent.toFixed(1)}% DT
                </strong>
              </div>
              <div className="h-7 sm:h-9 w-full border-[3px] border-[var(--ink)] flex bg-[var(--paper)]">
                {rebalanceDetails.rebalancing.actualEquityPercent > 0 && (
                  <div
                    className="h-full bg-[var(--vermilion)] flex items-center px-2 font-mono text-[10px] sm:text-xs font-medium overflow-hidden"
                    style={{ width: `${rebalanceDetails.rebalancing.actualEquityPercent}%` }}
                  >
                    {rebalanceDetails.rebalancing.actualEquityPercent >= 18
                      ? `${rebalanceDetails.rebalancing.actualEquityPercent.toFixed(0)}% EQ`
                      : ''}
                  </div>
                )}
                {rebalanceDetails.rebalancing.actualDebtPercent > 0 && (
                  <div
                    className={`h-full bg-[var(--lilac)] flex items-center justify-end px-2 font-mono text-[10px] sm:text-xs font-medium overflow-hidden ${
                      rebalanceDetails.rebalancing.actualEquityPercent > 0
                        ? 'border-l-[3px] border-[var(--ink)]'
                        : ''
                    }`}
                    style={{ width: `${rebalanceDetails.rebalancing.actualDebtPercent}%` }}
                  >
                    {rebalanceDetails.rebalancing.actualDebtPercent >= 18
                      ? `${rebalanceDetails.rebalancing.actualDebtPercent.toFixed(0)}% DT`
                      : ''}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Action / Status Callout */}
          <div className="p-2.5 sm:p-4 bg-[var(--paper)] border-[3px] border-[var(--ink)] font-mono text-[11px] sm:text-sm font-medium">
            {rebalanceDetails.rebalancing.driftAlert ? '▼ ACTION: ' : '▲ STATUS: '}
            {rebalanceDetails.rebalancing.actionSummary}
          </div>

          {/* Rebalance Amount + Inflow SIP Split */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-2.5 sm:gap-x-6 sm:gap-y-4">
            <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2">
              <span className="block font-mono text-[9px] sm:text-[11px] uppercase">
                EQUITY VS TARGET
              </span>
              <span
                className={`poster-stat-value text-lg sm:text-3xl ${
                  rebalanceDetails.rebalancing.equityDiffValue > 0
                    ? 'text-[var(--loss)]'
                    : rebalanceDetails.rebalancing.equityDiffValue < 0
                      ? 'text-[var(--gain)]'
                      : ''
                }`}
              >
                {rebalanceDetails.rebalancing.equityDiffValue >= 0 ? '+' : ''}
                {formatINR(rebalanceDetails.rebalancing.equityDiffValue, currencyFormat)}
              </span>
            </div>

            <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2">
              <span className="block font-mono text-[9px] sm:text-[11px] uppercase">
                DEBT VS TARGET
              </span>
              <span
                className={`poster-stat-value text-lg sm:text-3xl ${
                  rebalanceDetails.rebalancing.debtDiffValue > 0
                    ? 'text-[var(--loss)]'
                    : rebalanceDetails.rebalancing.debtDiffValue < 0
                      ? 'text-[var(--gain)]'
                      : ''
                }`}
              >
                {rebalanceDetails.rebalancing.debtDiffValue >= 0 ? '+' : ''}
                {formatINR(rebalanceDetails.rebalancing.debtDiffValue, currencyFormat)}
              </span>
            </div>

            <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2">
              <span className="block font-mono text-[9px] sm:text-[11px] uppercase">
                SIP → EQUITY/MO
              </span>
              <span className="poster-stat-value text-lg sm:text-3xl">
                {formatINR(rebalanceDetails.rebalancing.rebalancingEquityMonthlySip, currencyFormat)}
              </span>
            </div>

            <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2">
              <span className="block font-mono text-[9px] sm:text-[11px] uppercase">
                SIP → DEBT/MO
              </span>
              <span className="poster-stat-value text-lg sm:text-3xl">
                {formatINR(rebalanceDetails.rebalancing.rebalancingDebtMonthlySip, currencyFormat)}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* BAND 3: SIMPLE ONE-STEP FIX IN NEXT YEAR (MINT) */}
      <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
          <div>
            <h2 className="poster-section-title">
              FIX IT IN NEXT YEAR ({checkResult.nextYear})
            </h2>
            <p className="mt-1 font-mono text-xs uppercase tabular-nums">
              ADJUST {checkResult.nextYear} MONTHLY SIP &amp; EQUITY / DEBT SPLIT TO STAY ON TARGET FOR{' '}
              {activeGoal.targetYear}
            </p>
          </div>
          <span className="font-mono text-xs font-extrabold uppercase px-3 py-1 border-2 border-[var(--ink)] bg-[var(--paper)]">
            TARGET CORPUS {formatINR(checkResult.targetCorpusAtGoalYear, currencyFormat)}
          </span>
        </div>

        {!checkResult.hasNextYearInPlan ? (
          <div className="p-5 border-[3px] border-[var(--ink)] bg-[var(--paper)] font-mono text-xs uppercase flex flex-wrap items-center justify-between gap-3">
            <span>
              {checkResult.nextYear} IS IN WITHDRAWAL / POST-ACCUMULATION PHASE — NO NEW SIP ADJUSTMENTS SCHEDULED.
            </span>
            <button
              type="button"
              disabled={saving || saveLocked}
              onClick={handleSaveBenchmarksOnly}
              className="poster-btn-primary inline-flex items-center gap-1.5 px-4 text-xs uppercase"
            >
              <ActionButtonContent
                busy={saving || saveLocked}
                idleLabel={`SAVE ${checkYear} BENCHMARK CHECK`}
                busyLabel="SAVING..."
              />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 border-[3px] border-[var(--ink)] bg-[var(--paper)]">
            {/* Left: Recommended Catch-Up Summary */}
            <div className="lg:col-span-5 p-5 bg-[var(--lime)]/45 border-b-[3px] lg:border-b-0 lg:border-r-[3px] border-[var(--ink)] space-y-4 font-mono text-xs tabular-nums">
              <div className="font-extrabold uppercase flex items-center gap-2">
                <Target className="w-4 h-4 shrink-0" />
                RECOMMENDED {checkResult.nextYear} FIX
              </div>

              <div className="grid grid-cols-2 gap-3 border-t-2 border-[var(--ink)] pt-3">
                <div>
                  <div className="text-[10px] uppercase">CURRENT {checkResult.nextYear} SIP</div>
                  <div className="poster-display text-2xl mt-0.5">
                    {formatINR(checkResult.nextYearCurrentSip, 'FULL')}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase">CATCH-UP NEEDED</div>
                  <div className="poster-display text-2xl mt-0.5">
                    {formatINR(
                      fixPreview?.recommendedSipForRatio ?? checkResult.nextYearRecommendedSip,
                      'FULL'
                    )}
                  </div>
                </div>
              </div>

              {fixPreview && (
                <div className="border-t-2 border-[var(--ink)] pt-3 space-y-1.5">
                  <div className="text-[10px] uppercase font-bold">
                    {checkResult.nextYear} REBALANCE SIP SPLIT ({parsedNextEqPct}E / {parsedNextDtPct}D):
                  </div>
                  <div className="text-xs font-extrabold">
                    EQ {formatINR(fixPreview.eqSip, 'FULL')}/MO · DEBT{' '}
                    {formatINR(fixPreview.dtSip, 'FULL')}/MO
                  </div>
                  <div className="pt-2 text-xs">
                    MATURITY PREVIEW ({activeGoal.targetYear}):{' '}
                    <strong>{formatINR(fixPreview.projectedAtTarget, currencyFormat)}</strong> (
                    <span
                      className={
                        fixPreview.coveragePct >= 100 ? 'text-[var(--gain)] font-extrabold' : 'text-[var(--loss)] font-extrabold'
                      }
                    >
                      {fixPreview.coveragePct.toFixed(0)}% COVER
                    </span>
                    )
                  </div>
                </div>
              )}
            </div>

            {/* Right: Simple Fix Inputs & Apply Button */}
            <div className="lg:col-span-7 p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="next-year-sip-input"
                      className="font-mono text-[11px] font-extrabold uppercase"
                    >
                      {checkResult.nextYear} MONTHLY SIP (₹)
                    </label>
                    {fixPreview &&
                      parsedNextSip !== fixPreview.recommendedSipForRatio && (
                        <button
                          type="button"
                          onClick={() =>
                            setNextYearSipInput(String(fixPreview.recommendedSipForRatio))
                          }
                          className="font-mono text-[10px] font-extrabold underline uppercase"
                        >
                          USE {formatINR(fixPreview.recommendedSipForRatio, 'FULL')}
                        </button>
                      )}
                  </div>
                  <input
                    id="next-year-sip-input"
                    type="number"
                    min={0}
                    step={500}
                    value={nextYearSipInput}
                    onChange={(e) => setNextYearSipInput(e.target.value)}
                    className="poster-input w-full px-3 py-2 text-sm font-mono font-extrabold tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="next-year-eq-input"
                    className="block font-mono text-[11px] font-extrabold uppercase mb-1"
                  >
                    {checkResult.nextYear} EQUITY % (DEBT {parsedNextDtPct}%)
                  </label>
                  <input
                    id="next-year-eq-input"
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={nextYearEqPctInput}
                    onChange={(e) => setNextYearEqPctInput(e.target.value)}
                    className="poster-input w-full px-3 py-2 text-sm font-mono font-extrabold tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t-2 border-[var(--ink)]">
                <p className="font-mono text-[11px] uppercase">
                  SAVES {checkYear} BENCHMARKS, UPDATES {checkResult.nextYear}+ SIPS &amp; SYNCS LINKED SCHEDULES.
                </p>

                <button
                  type="button"
                  disabled={saving || saveLocked}
                  onClick={handleApplyNextYearFix}
                  className="poster-btn-primary inline-flex items-center gap-2 px-5 text-xs sm:text-sm uppercase whitespace-nowrap"
                >
                  <ActionButtonContent
                    busy={saving || saveLocked}
                    idleLabel={`FIX IN ${checkResult.nextYear} & SAVE`}
                    busyLabel="SAVING FIX..."
                    idleIcon={<Check className="w-4 h-4 stroke-[3]" />}
                  />
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
