import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  applyAllocationBlocksToGlidePath,
  buildDefaultGlidePath,
  calculateGoalProjection,
  computeBlendedReturn,
  extractAllocationBlocks,
  getStepUpForYear,
} from '../../shared/financeEngine.ts';
import { formatINR } from '../../shared/formatters.ts';
import type {
  AllocationBlock,
  CurrencyFormat,
  DashboardSummary,
  GlidePathEntry,
  GoalDoc,
  InvestmentDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import {
  CompactProgressRing,
  getGoalCategoryLabel,
  getGoalMotifKind,
  GoalIllustration,
  type GoalStatusKey,
} from './GoalVisuals.tsx';

interface GoalPlannerViewProps {
  goals: GoalDoc[];
  dashboard: DashboardSummary;
  investments: InvestmentDoc[];
  selectedGoalId: string | null;
  currencyFormat: CurrencyFormat;
  onSelectGoal: (goalId: string) => void;
  onBackToOverview: () => void;
  onOpenNewGoal: () => void;
  onRefresh: () => Promise<void>;
}

type JourneyChartMode = 'PORTFOLIO' | 'TARGET_VS_PROJECTED' | 'EQUITY_VS_DEBT';
type SheetTab = 'CALCULATOR' | 'ALLOCATION';

export function GoalPlannerView({
  goals,
  dashboard,
  investments,
  selectedGoalId,
  currencyFormat,
  onSelectGoal,
  onBackToOverview,
  onOpenNewGoal,
  onRefresh,
}: GoalPlannerViewProps) {
  const activeGoal = useMemo(
    () => goals.find((g) => g._id === selectedGoalId) ?? goals[0] ?? null,
    [goals, selectedGoalId]
  );

  const [draftGoal, setDraftGoal] = useState<GoalDoc | null>(activeGoal);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Interactive visual controls
  const [chartMode, setChartMode] = useState<JourneyChartMode>('TARGET_VS_PROJECTED');
  const [showSimulator, setShowSimulator] = useState(true);
  const [showGlideEditor, setShowGlideEditor] = useState(false);
  const [glideEditMode, setGlideEditMode] = useState<'BLOCKS' | 'YEARLY'>('BLOCKS');
  const [showStepUpEditor, setShowStepUpEditor] = useState(false);
  const [showSheetWorkbook, setShowSheetWorkbook] = useState(true);
  const [sheetTab, setSheetTab] = useState<SheetTab>('CALCULATOR');

  useEffect(() => {
    setDraftGoal(activeGoal ? JSON.parse(JSON.stringify(activeGoal)) : null);
    setHasUnsavedChanges(false);
    setSaveMessage(null);
  }, [activeGoal]);

  const goalSummary = useMemo(
    () => dashboard.goalSummaries.find((s) => s.goalId === draftGoal?._id),
    [dashboard.goalSummaries, draftGoal?._id]
  );

  const actualInflowsByYear = useMemo(() => {
    const map: Record<number, number> = {};
    if (!draftGoal) return map;
    for (const inv of investments) {
      if (inv.goalId !== draftGoal._id) continue;
      const y = Number(inv.date.slice(0, 4));
      if (Number.isFinite(y)) {
        map[y] = (map[y] ?? 0) + inv.amount;
      }
    }
    return map;
  }, [investments, draftGoal?._id]);

  const projection = useMemo(() => {
    if (!draftGoal) return null;
    return calculateGoalProjection({
      goal: draftGoal,
      actualAnnualInflowsByYear: actualInflowsByYear,
      actualEquityValue: goalSummary?.equityValue ?? 0,
      actualDebtValue: goalSummary?.debtValue ?? 0,
    });
  }, [draftGoal, actualInflowsByYear, goalSummary]);

  const allocationBlocks = useMemo(
    () => (draftGoal ? extractAllocationBlocks(draftGoal.glidePath) : []),
    [draftGoal?.glidePath]
  );

  const patchDraft = (patch: Partial<GoalDoc>) => {
    setDraftGoal((prev) => (prev ? { ...prev, ...patch } : prev));
    setHasUnsavedChanges(true);
    setSaveMessage(null);
  };

  const handleStepUpSlider = (newPercent: number) => {
    if (!draftGoal) return;
    const updatedSchedule =
      draftGoal.stepUpSchedule.length > 0
        ? draftGoal.stepUpSchedule.map((tier, idx) =>
            idx === 0 ? { ...tier, stepUpPercent: newPercent } : tier
          )
        : [{ fromYear: draftGoal.startYear, toYear: draftGoal.targetYear, stepUpPercent: newPercent }];
    patchDraft({ stepUpSchedule: updatedSchedule });
  };

  const handleEquityReturnSlider = (newEqRet: number) => {
    if (!draftGoal) return;
    patchDraft({
      equityReturnAssumption: newEqRet,
      glidePath: draftGoal.glidePath.map((entry) => ({
        ...entry,
        equityReturnPercent: newEqRet,
      })),
    });
  };

  const handleDebtReturnSlider = (newDebtRet: number) => {
    if (!draftGoal) return;
    patchDraft({
      debtReturnAssumption: newDebtRet,
      glidePath: draftGoal.glidePath.map((entry) => ({
        ...entry,
        debtReturnPercent: newDebtRet,
      })),
    });
  };

  const handleTargetYearSlider = (newTargetYear: number) => {
    if (!draftGoal) return;
    const safeTarget = Math.max(draftGoal.startYear + 1, newTargetYear);
    const updatedGlide = buildDefaultGlidePath({
      type: draftGoal.type,
      startYear: draftGoal.startYear,
      targetYear: safeTarget,
      currentAge: draftGoal.currentAge,
      retirementAge: draftGoal.currentAge
        ? draftGoal.currentAge + (safeTarget - draftGoal.startYear)
        : draftGoal.retirementAge,
      lifeExpectancy: draftGoal.lifeExpectancy,
      equityReturnAssumption: draftGoal.equityReturnAssumption,
      debtReturnAssumption: draftGoal.debtReturnAssumption,
    });
    patchDraft({
      targetYear: safeTarget,
      retirementAge: draftGoal.currentAge
        ? draftGoal.currentAge + (safeTarget - draftGoal.startYear)
        : draftGoal.retirementAge,
      glidePath: updatedGlide,
    });
  };

  const updateGlideRowByYear = (year: number, patch: Partial<GlidePathEntry>) => {
    if (!draftGoal) return;
    const idx = draftGoal.glidePath.findIndex((e) => e.year === year);
    if (idx === -1) return;
    const next = [...draftGoal.glidePath];
    const current = { ...next[idx], ...patch };
    if (patch.equityPercent !== undefined) {
      const clamped = Math.max(0, Math.min(100, Number(patch.equityPercent) || 0));
      current.equityPercent = clamped;
      current.debtPercent = 100 - clamped;
    }
    next[idx] = current;
    patchDraft({ glidePath: next });
  };

  const updateAllocationBlock = (blockIndex: number, patch: Partial<AllocationBlock>) => {
    if (!draftGoal) return;
    const updatedBlocks = allocationBlocks.map((b, i) =>
      i === blockIndex ? { ...b, ...patch } : b
    );
    const updatedGlide = applyAllocationBlocksToGlidePath(draftGoal.glidePath, updatedBlocks);
    patchDraft({ glidePath: updatedGlide });
  };

  const handleSyncLiveHoldingsToCurrentYear = () => {
    if (!draftGoal) return;
    const yr = new Date().getFullYear();
    const eqVal = Math.round(goalSummary?.equityValue ?? 0);
    const debtVal = Math.round(goalSummary?.debtValue ?? 0);
    updateGlideRowByYear(yr, {
      actualInvestedEquity: eqVal,
      actualInvestedDebt: debtVal,
    });
    setSaveMessage(
      `Synced live holdings (Eq ${formatINR(eqVal, 'FULL')} · Debt ${formatINR(debtVal, 'FULL')}) into ${yr} review row. Click Save Goal Plan to persist.`
    );
  };

  const handleRegenerateGlidePath = () => {
    if (!draftGoal) return;
    const generated = buildDefaultGlidePath({
      type: draftGoal.type,
      startYear: draftGoal.startYear,
      targetYear: draftGoal.targetYear,
      currentAge: draftGoal.currentAge,
      retirementAge: draftGoal.retirementAge,
      lifeExpectancy: draftGoal.lifeExpectancy,
      equityReturnAssumption: draftGoal.equityReturnAssumption,
      debtReturnAssumption: draftGoal.debtReturnAssumption,
    });
    patchDraft({ glidePath: generated });
  };

  const handleSaveGoal = async () => {
    if (!draftGoal) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      await api.updateGoal(draftGoal._id, draftGoal);
      setHasUnsavedChanges(false);
      setSaveMessage('Goal plan & annual review actuals saved to database');
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleResetChanges = () => {
    if (!activeGoal) return;
    setDraftGoal(JSON.parse(JSON.stringify(activeGoal)));
    setHasUnsavedChanges(false);
    setSaveMessage(null);
  };

  const handleDeleteGoal = async () => {
    if (!draftGoal || goals.length <= 1) return;
    await api.deleteGoal(draftGoal._id);
    await onRefresh();
    const fallback = goals.find((g) => g._id !== draftGoal._id);
    if (fallback) onSelectGoal(fallback._id);
  };

  if (!draftGoal || !projection) {
    return (
      <div className="rounded-3xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#121916] p-10 text-center">
        <p className="text-sm text-stone-600 dark:text-stone-400">No financial goals configured yet.</p>
        <button
          type="button"
          onClick={onOpenNewGoal}
          className="mt-4 min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-xl bg-[#14532D] text-white"
        >
          <Plus className="w-4 h-4" />
          Plan Your First Goal
        </button>
      </div>
    );
  }

  const currentYear = new Date().getFullYear();
  const targetCorpus =
    draftGoal.type === 'RETIREMENT'
      ? projection.requiredRetirementCorpus
      : projection.inflatedTargetAtGoalYear;
  const currentValue = goalSummary?.currentValue ?? draftGoal.startingCorpus;
  const netInvested = goalSummary?.netInvested ?? 0;
  const completionPercent =
    targetCorpus > 0 ? Math.min(100, Number(((currentValue / targetCorpus) * 100).toFixed(1))) : 0;
  const yearsRemaining = Math.max(0, draftGoal.targetYear - currentYear);
  const surplusOrShortfall = projection.projectedCorpusAtTarget - targetCorpus;
  const projectedCoverage = targetCorpus > 0 ? (projection.projectedCorpusAtTarget / targetCorpus) * 100 : 100;

  const status: GoalStatusKey =
    projection.depletionYear !== null || projectedCoverage < 93
      ? 'NEEDS_ATTENTION'
      : projectedCoverage >= 108 || completionPercent >= 100
        ? 'AHEAD'
        : 'ON_TRACK';

  const statusLabel =
    status === 'AHEAD'
      ? 'Ahead of Schedule'
      : status === 'NEEDS_ATTENTION'
        ? 'Needs Attention'
        : 'On Track';

  const motif = getGoalMotifKind(draftGoal.type, draftGoal.name);
  const primaryStepUp = draftGoal.stepUpSchedule[0]?.stepUpPercent ?? 0;

  const currentRow =
    projection.rows.find((r) => r.year === currentYear) ??
    projection.rows.find((r) => r.year > currentYear) ??
    projection.rows[0];
  const nextRow = projection.rows.find((r) => r.year === currentYear + 1);
  const currentMonthlySip = currentRow?.plannedMonthlySip ?? draftGoal.initialMonthlySip;
  const nextYearMonthlySip = nextRow?.plannedMonthlySip ?? currentMonthlySip;
  const nextYearStepUpPct = getStepUpForYear(draftGoal.stepUpSchedule, currentYear + 1);

  const accumulationRows = projection.rows.filter((r) => r.phase === 'ACCUMULATION');
  const totalPlannedInvestment = accumulationRows.reduce(
    (sum, r) => sum + r.plannedYearlySip,
    draftGoal.startingCorpus
  );

  // Lookup map from draftGoal.glidePath for inline editing
  const glideEntryByYear = new Map(draftGoal.glidePath.map((e) => [e.year, e]));

  // Chart data
  const journeyChartData = projection.rows.map((r) => ({
    year: String(r.year),
    projectedCorpus: r.actualOrAnchoredCorpus,
    targetTrajectory: r.minimumCorpusRequired,
    equityCorpus: r.expectedEquityCorpus,
    debtCorpus: r.expectedDebtCorpus,
    plannedMonthlySip: r.plannedMonthlySip,
    equityPercent: r.targetEquityPercent,
    debtPercent: r.targetDebtPercent,
    blendedReturn: r.blendedReturnPercent,
    phase: r.phase,
  }));

  const sipChartData = accumulationRows.map((r) => ({
    year: String(r.year),
    monthlySip: r.plannedMonthlySip,
    equitySip: r.targetEquityMonthlySip,
    debtSip: r.targetDebtMonthlySip,
  }));

  const firstEntry = draftGoal.glidePath[0];
  const midEntry = draftGoal.glidePath[Math.floor(draftGoal.glidePath.length / 2)];
  const targetEntry =
    draftGoal.glidePath.find((g) => g.year === draftGoal.targetYear) ??
    draftGoal.glidePath[draftGoal.glidePath.length - 1];

  const reb = projection.rebalancing;

  return (
    <div className="space-y-8 pb-8">
      {/* Top Breadcrumb + Goal Switcher + Save Actions */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackToOverview}
            className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            All Goals Overview
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={handleResetChanges}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset What-If
              </button>
            )}
            <button
              type="button"
              disabled={!hasUnsavedChanges || saving}
              onClick={handleSaveGoal}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-45 text-white transition-colors whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Goal Plan'}
            </button>
            <button
              type="button"
              onClick={onOpenNewGoal}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Goal
            </button>
          </div>
        </div>

        {/* Horizontal Goal Switcher Strip */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
          {goals.map((g) => {
            const selected = g._id === draftGoal._id;
            return (
              <button
                key={g._id}
                type="button"
                onClick={() => onSelectGoal(g._id)}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors border ${
                  selected
                    ? 'border-[#14532D] dark:border-emerald-500 bg-[#14532D] dark:bg-emerald-600 text-white'
                    : 'border-stone-200 dark:border-stone-800 bg-white dark:bg-[#121916] text-stone-700 dark:text-stone-300 hover:border-stone-300 dark:hover:border-stone-700'
                }`}
              >
                {g.name} · {g.targetYear}
              </button>
            );
          })}
        </div>
      </div>

      {saveMessage && (
        <div className="px-4 py-3 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center gap-2 text-xs font-medium text-[#14532D] dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {saveMessage}
        </div>
      )}

      {/* A. GOAL SUMMARY HERO */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <GoalIllustration motif={motif} size={58} />
            <div>
              <p className="text-[11px] uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400 font-medium">
                {getGoalCategoryLabel(motif)} · Target {draftGoal.targetYear} ·{' '}
                {yearsRemaining === 0 ? 'Due this year' : `${yearsRemaining} years remaining`} ·{' '}
                {draftGoal.inflationRate}% inflation
              </p>
              <h1 className="mt-1 text-2xl sm:text-3xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
                {draftGoal.name}
              </h1>
              <p
                className={`mt-1 text-sm font-medium ${
                  status === 'NEEDS_ATTENTION'
                    ? 'text-amber-700 dark:text-amber-400'
                    : status === 'AHEAD'
                      ? 'text-[#14532D] dark:text-emerald-400'
                      : 'text-[#0F766E] dark:text-teal-400'
                }`}
              >
                {statusLabel}
                {projection.depletionYear !== null && (
                  <span> · Corpus depletes in {projection.depletionYear}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 self-start sm:self-center">
            <CompactProgressRing percent={completionPercent} status={status} size={66} strokeWidth={6} />
            <div className="text-xs">
              <p className="text-stone-500 dark:text-stone-400">Funded Today</p>
              <p className="font-mono font-semibold text-base text-stone-900 dark:text-stone-100 tabular-nums">
                {completionPercent.toFixed(1)}%
              </p>
              <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                {projectedCoverage.toFixed(0)}% projected
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-x-6 gap-y-5 pt-5 border-t border-stone-200/80 dark:border-stone-800">
          <div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              {draftGoal.type === 'RETIREMENT' ? 'Required Corpus' : 'Inflated Target'}
            </p>
            <p className="mt-1 text-lg sm:text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {formatINR(targetCorpus, currencyFormat)}
            </p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
              {formatINR(draftGoal.baseTargetNeed, currencyFormat)} today
            </p>
          </div>

          <div>
            <p className="text-xs text-stone-500 dark:text-stone-400">Current Portfolio</p>
            <p className="mt-1 text-lg sm:text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {formatINR(currentValue, currencyFormat)}
            </p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
              {formatINR(netInvested, currencyFormat)} invested
            </p>
          </div>

          <div>
            <p className="text-xs text-stone-500 dark:text-stone-400">Projected Future Value</p>
            <p className="mt-1 text-lg sm:text-xl font-mono font-semibold tabular-nums text-[#14532D] dark:text-emerald-400">
              {formatINR(projection.projectedCorpusAtTarget, currencyFormat)}
            </p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
              by {draftGoal.targetYear}
            </p>
          </div>

          <div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              {surplusOrShortfall >= 0 ? 'Expected Surplus' : 'Expected Shortfall'}
            </p>
            <p
              className={`mt-1 text-lg sm:text-xl font-mono font-semibold tabular-nums ${
                surplusOrShortfall >= 0
                  ? 'text-[#0F766E] dark:text-teal-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {formatINR(Math.abs(surplusOrShortfall), currencyFormat)}
            </p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              {surplusOrShortfall >= 0 ? 'Above inflated goal' : 'Actionable via SIP'}
            </p>
          </div>

          <div className="col-span-2 lg:col-span-1">
            <p className="text-xs text-stone-500 dark:text-stone-400">Monthly SIP vs Min Req</p>
            <p className="mt-1 text-lg sm:text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
              {formatINR(currentMonthlySip, 'FULL')}
            </p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
              Min req: {formatINR(currentRow?.minMonthlySipRequired ?? projection.minStartingMonthlySipRequired, 'FULL')}/mo
            </p>
          </div>
        </div>
      </section>

      {/* B. WEALTH JOURNEY CHART + LIVE WHAT-IF SIMULATOR */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#14532D] dark:text-emerald-400">
              Wealth Trajectory
            </p>
            <h2 className="mt-1 text-xl font-display font-semibold text-stone-900 dark:text-stone-50">
              Year-by-Year Wealth Journey
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800">
              {(
                [
                  { id: 'PORTFOLIO', label: 'Portfolio Value' },
                  { id: 'TARGET_VS_PROJECTED', label: 'Target vs Projected' },
                  { id: 'EQUITY_VS_DEBT', label: 'Equity vs Debt' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setChartMode(mode.id)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    chartMode === mode.id
                      ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowSimulator((v) => !v)}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                showSimulator
                  ? 'border-[#14532D] dark:border-emerald-600 bg-[#EEF5F0] dark:bg-emerald-950/40 text-[#14532D] dark:text-emerald-300'
                  : 'border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              What-If
            </button>
          </div>
        </div>

        {/* Main Interactive Wealth Chart */}
        <div className="h-72 sm:h-80 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartMode === 'PORTFOLIO' ? (
              <AreaChart data={journeyChartData} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="portfolioFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#14532D" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#14532D" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 11, fill: '#78716C' }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip
                  formatter={(v) => formatINR(Number(v ?? 0), currencyFormat)}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid rgba(168,162,158,0.28)',
                    fontSize: '12px',
                  }}
                />
                <ReferenceLine
                  x={String(draftGoal.targetYear)}
                  stroke="#B88E3F"
                  strokeDasharray="4 4"
                  label={{ value: `Goal ${draftGoal.targetYear}`, fill: '#B88E3F', fontSize: 11, position: 'insideTopRight' }}
                />
                <Area
                  type="monotone"
                  dataKey="projectedCorpus"
                  name="Projected Portfolio Value"
                  stroke="#14532D"
                  strokeWidth={2.5}
                  fill="url(#portfolioFill)"
                />
              </AreaChart>
            ) : chartMode === 'TARGET_VS_PROJECTED' ? (
              <LineChart data={journeyChartData} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 11, fill: '#78716C' }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip
                  formatter={(v) => formatINR(Number(v ?? 0), currencyFormat)}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid rgba(168,162,158,0.28)',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <ReferenceLine
                  x={String(draftGoal.targetYear)}
                  stroke="#B88E3F"
                  strokeDasharray="4 4"
                  label={{ value: `${draftGoal.targetYear}`, fill: '#B88E3F', fontSize: 11 }}
                />
                <Line
                  type="monotone"
                  dataKey="projectedCorpus"
                  name="Actual / Projected Corpus"
                  stroke="#14532D"
                  strokeWidth={2.6}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="targetTrajectory"
                  name="Min Corpus Required"
                  stroke="#B88E3F"
                  strokeWidth={2.2}
                  strokeDasharray="6 4"
                  dot={false}
                />
              </LineChart>
            ) : (
              <AreaChart data={journeyChartData} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 11, fill: '#78716C' }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip
                  formatter={(v) => formatINR(Number(v ?? 0), currencyFormat)}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid rgba(168,162,158,0.28)',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Area
                  type="monotone"
                  dataKey="equityCorpus"
                  stackId="1"
                  name="Expected Equity Corpus"
                  stroke="#14532D"
                  fill="#14532D"
                  fillOpacity={0.26}
                />
                <Area
                  type="monotone"
                  dataKey="debtCorpus"
                  stackId="1"
                  name="Expected Debt Corpus"
                  stroke="#B88E3F"
                  fill="#B88E3F"
                  fillOpacity={0.26}
                />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </div>

        {/* Live What-If Simulator Sliders */}
        {showSimulator && (
          <div className="pt-5 border-t border-stone-200/80 dark:border-stone-800 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#8F6B28] dark:text-amber-400" />
                Live Scenario Simulator — adjust sliders to test impact before saving
              </p>
              {hasUnsavedChanges && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  Unsaved simulation active
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5 text-xs">
              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="text-stone-600 dark:text-stone-400">Starting SIP</span>
                  <span className="font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {formatINR(draftGoal.initialMonthlySip, 'FULL')}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(150000, draftGoal.initialMonthlySip * 2)}
                  step={1000}
                  value={draftGoal.initialMonthlySip}
                  onChange={(e) => patchDraft({ initialMonthlySip: Number(e.target.value) })}
                  className="w-full wealth-slider"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="text-stone-600 dark:text-stone-400">Tier 1 Step-Up</span>
                  <span className="font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {primaryStepUp}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={20}
                  step={1}
                  value={primaryStepUp}
                  onChange={(e) => handleStepUpSlider(Number(e.target.value))}
                  className="w-full wealth-slider"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="text-stone-600 dark:text-stone-400">Equity Return</span>
                  <span className="font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {draftGoal.equityReturnAssumption.toFixed(1)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={7}
                  max={15}
                  step={0.5}
                  value={draftGoal.equityReturnAssumption}
                  onChange={(e) => handleEquityReturnSlider(Number(e.target.value))}
                  className="w-full wealth-slider"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="text-stone-600 dark:text-stone-400">Inflation Rate</span>
                  <span className="font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {draftGoal.inflationRate.toFixed(1)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={14}
                  step={0.5}
                  value={draftGoal.inflationRate}
                  onChange={(e) => patchDraft({ inflationRate: Number(e.target.value) })}
                  className="w-full wealth-slider"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="text-stone-600 dark:text-stone-400">Target Year</span>
                  <span className="font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {draftGoal.targetYear}
                  </span>
                </div>
                <input
                  type="range"
                  min={draftGoal.startYear + 1}
                  max={draftGoal.startYear + 35}
                  step={1}
                  value={Math.min(draftGoal.startYear + 35, draftGoal.targetYear)}
                  onChange={(e) => handleTargetYearSlider(Number(e.target.value))}
                  className="w-full wealth-slider"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* C. EQUITY-TO-DEBT GLIDE PATH (Multi-Block + Year-by-Year Editor) */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#0F766E] dark:text-teal-400">
              Risk Protection Curve
            </p>
            <h2 className="mt-1 text-xl font-display font-semibold text-stone-900 dark:text-stone-50">
              Equity-to-Debt Glide Path
            </h2>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400 max-w-2xl">
              Multi-block step-down allocation from growth Equity into capital-preserving Debt, feeding its blended Portfolio Return % directly into your Goal Calculator.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowGlideEditor((v) => !v)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5" />
            {showGlideEditor ? 'Close Glide Editor' : 'Customize Glide Blocks'}
            {showGlideEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Plain-English 3-Phase Narrative */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-[#FAF9F6] dark:bg-[#0E1412] border border-stone-200/70 dark:border-stone-800/80 p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#14532D] dark:text-emerald-400">
              1 · Early Growth ({firstEntry?.year})
            </p>
            <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
              {firstEntry?.equityPercent ?? 0}% Equity / {firstEntry?.debtPercent ?? 100}% Debt
            </p>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              Maximizes compounding while your horizon has room to absorb market volatility.
            </p>
          </div>

          <div className="rounded-2xl bg-[#FAF9F6] dark:bg-[#0E1412] border border-stone-200/70 dark:border-stone-800/80 p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#0F766E] dark:text-teal-400">
              2 · Mid-Journey Transition ({midEntry?.year})
            </p>
            <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
              {midEntry?.equityPercent ?? 0}% Equity / {midEntry?.debtPercent ?? 100}% Debt
            </p>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              Steps down in disciplined 5–10% blocks so gains lock in steadily over time.
            </p>
          </div>

          <div className="rounded-2xl bg-[#FAF9F6] dark:bg-[#0E1412] border border-stone-200/70 dark:border-stone-800/80 p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#8F6B28] dark:text-amber-400">
              3 · Goal Readiness ({targetEntry?.year})
            </p>
            <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
              {targetEntry?.equityPercent ?? 0}% Equity / {targetEntry?.debtPercent ?? 100}% Debt
            </p>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              {draftGoal.type === 'RETIREMENT'
                ? 'Starts drawdown at a balanced bucket, stepping down to 0% equity in late retirement.'
                : 'Preserves accumulated capital in fixed income ahead of your goal withdrawal.'}
            </p>
          </div>
        </div>

        {/* Glide Path Stepped Area Chart */}
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={journeyChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
              <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fontSize: 11, fill: '#78716C' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                formatter={(v) => `${v}%`}
                contentStyle={{
                  borderRadius: '14px',
                  border: '1px solid rgba(168,162,158,0.28)',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Area
                type="stepAfter"
                dataKey="equityPercent"
                stackId="1"
                name="Target Equity %"
                stroke="#14532D"
                fill="#14532D"
                fillOpacity={0.28}
              />
              <Area
                type="stepAfter"
                dataKey="debtPercent"
                stackId="1"
                name="Target Debt %"
                stroke="#B88E3F"
                fill="#B88E3F"
                fillOpacity={0.25}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Expandable Glide Editor: By Multi-Year Blocks OR Year-by-Year */}
        {showGlideEditor && (
          <div className="pt-4 border-t border-stone-200/80 dark:border-stone-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800">
                <button
                  type="button"
                  onClick={() => setGlideEditMode('BLOCKS')}
                  className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg transition-colors ${
                    glideEditMode === 'BLOCKS'
                      ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  Edit by Phase Blocks ({allocationBlocks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setGlideEditMode('YEARLY')}
                  className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg transition-colors ${
                    glideEditMode === 'YEARLY'
                      ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  Edit Individual Years ({draftGoal.glidePath.length})
                </button>
              </div>

              <button
                type="button"
                onClick={handleRegenerateGlidePath}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Auto-Generate Default Glide
              </button>
            </div>

            {glideEditMode === 'BLOCKS' ? (
              <div className="overflow-x-auto rounded-2xl border border-stone-200 dark:border-stone-800">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] text-stone-500">
                      <th className="py-2.5 px-4 font-medium">Year Range</th>
                      <th className="py-2.5 px-3 font-medium">Equity %</th>
                      <th className="py-2.5 px-3 font-medium text-right">Debt %</th>
                      <th className="py-2.5 px-3 font-medium">Eq Return %</th>
                      <th className="py-2.5 px-3 font-medium">Debt Return %</th>
                      <th className="py-2.5 px-4 font-medium text-right">Portfolio Return %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800 font-mono tabular-nums">
                    {allocationBlocks.map((b, idx) => {
                      const debtPct = 100 - b.equityPercent;
                      const blended = computeBlendedReturn(
                        b.equityPercent,
                        debtPct,
                        b.equityReturnPercent,
                        b.debtReturnPercent
                      );
                      return (
                        <tr key={`${b.fromYear}-${b.toYear}-${idx}`}>
                          <td className="py-2 px-4 font-semibold text-stone-900 dark:text-stone-100 whitespace-nowrap">
                            {b.fromYear} – {b.toYear}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={5}
                              value={b.equityPercent}
                              onChange={(e) =>
                                updateAllocationBlock(idx, {
                                  equityPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                })
                              }
                              className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right text-stone-600 dark:text-stone-400">
                            {debtPct}%
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step={0.5}
                              value={b.equityReturnPercent}
                              onChange={(e) =>
                                updateAllocationBlock(idx, {
                                  equityReturnPercent: Number(e.target.value) || 0,
                                })
                              }
                              className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step={0.25}
                              value={b.debtReturnPercent}
                              onChange={(e) =>
                                updateAllocationBlock(idx, {
                                  debtReturnPercent: Number(e.target.value) || 0,
                                })
                              }
                              className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-4 text-right font-semibold text-[#14532D] dark:text-emerald-400">
                            {blended.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-80 rounded-2xl border border-stone-200 dark:border-stone-800">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#FAF9F6] dark:bg-[#0E1412] z-10">
                    <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                      <th className="py-2.5 px-4 font-medium">Year</th>
                      <th className="py-2.5 px-3 font-medium">Equity %</th>
                      <th className="py-2.5 px-3 font-medium text-right">Debt %</th>
                      <th className="py-2.5 px-3 font-medium">Eq Ret %</th>
                      <th className="py-2.5 px-3 font-medium">Debt Ret %</th>
                      <th className="py-2.5 px-3 font-medium text-right">Portfolio %</th>
                      <th className="py-2.5 px-4 font-medium">SIP Override (₹/mo)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800 font-mono tabular-nums">
                    {draftGoal.glidePath.map((entry) => {
                      const blended = computeBlendedReturn(
                        entry.equityPercent,
                        entry.debtPercent,
                        entry.equityReturnPercent,
                        entry.debtReturnPercent
                      );
                      return (
                        <tr key={entry.year}>
                          <td className="py-2 px-4 font-semibold text-stone-900 dark:text-stone-100 whitespace-nowrap">
                            {entry.year}
                            {entry.age !== undefined ? ` (Age ${entry.age})` : ''}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={entry.equityPercent}
                              onChange={(e) =>
                                updateGlideRowByYear(entry.year, {
                                  equityPercent: Number(e.target.value),
                                })
                              }
                              className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right text-stone-600 dark:text-stone-400">
                            {entry.debtPercent}%
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step="0.5"
                              value={entry.equityReturnPercent}
                              onChange={(e) =>
                                updateGlideRowByYear(entry.year, {
                                  equityReturnPercent: Number(e.target.value),
                                })
                              }
                              className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step="0.25"
                              value={entry.debtReturnPercent}
                              onChange={(e) =>
                                updateGlideRowByYear(entry.year, {
                                  debtReturnPercent: Number(e.target.value),
                                })
                              }
                              className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-[#14532D] dark:text-emerald-400">
                            {blended.toFixed(1)}%
                          </td>
                          <td className="py-2 px-4">
                            <input
                              type="number"
                              placeholder="Ledger"
                              value={entry.actualMonthlySipOverride ?? ''}
                              onChange={(e) =>
                                updateGlideRowByYear(entry.year, {
                                  actualMonthlySipOverride:
                                    e.target.value === '' ? null : Number(e.target.value),
                                })
                              }
                              className="w-24 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* D. SIP STRATEGY & E. ANNUAL REBALANCING (2-Column Balanced Editorial Grid) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* D. SIP STRATEGY */}
        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-7 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#14532D] dark:text-emerald-400">
                  Contribution Plan
                </p>
                <h2 className="mt-1 text-xl font-display font-semibold text-stone-900 dark:text-stone-50">
                  SIP Step-Up Strategy
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowStepUpEditor((v) => !v)}
                className="min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap"
              >
                {showStepUpEditor ? 'Done Editing' : 'Edit Tiers & Params'}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <p className="text-xs text-stone-500 dark:text-stone-400">Current Monthly SIP</p>
                <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
                  {formatINR(currentMonthlySip, 'FULL')}
                </p>
              </div>
              <div>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Next Year ({currentYear + 1})
                </p>
                <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#14532D] dark:text-emerald-400">
                  {formatINR(nextYearMonthlySip, 'FULL')}
                </p>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                  +{nextYearStepUpPct}% step-up
                </p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-xs text-stone-500 dark:text-stone-400">Total Planned Invested</p>
                <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
                  {formatINR(totalPlannedInvestment, currencyFormat)}
                </p>
                <p className="text-[11px] text-[#0F766E] dark:text-teal-400 tabular-nums">
                  → {formatINR(projection.projectedCorpusAtTarget, currencyFormat)} corpus
                </p>
              </div>
            </div>

            {/* SIP Step-Up Visual Chart */}
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sipChartData} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                  <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 0 })}
                    tick={{ fontSize: 11, fill: '#78716C' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(v) => `${formatINR(Number(v ?? 0), 'FULL')}/mo`}
                    contentStyle={{
                      borderRadius: '14px',
                      border: '1px solid rgba(168,162,158,0.28)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="equitySip" stackId="sip" name="Equity SIP" fill="#14532D" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="debtSip" stackId="sip" name="Debt SIP" fill="#B88E3F" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Expandable Tiered Step-Up & Parameters Editor */}
          {showStepUpEditor && (
            <div className="pt-5 border-t border-stone-200/80 dark:border-stone-800 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    Goal Name
                  </label>
                  <input
                    type="text"
                    value={draftGoal.name}
                    onChange={(e) => patchDraft({ name: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    {draftGoal.type === 'RETIREMENT' ? 'Base Yearly Expense (₹)' : 'Base Cost Today (₹)'}
                  </label>
                  <input
                    type="number"
                    value={draftGoal.baseTargetNeed}
                    onChange={(e) => patchDraft({ baseTargetNeed: Number(e.target.value) })}
                    className="w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    Debt Return (%)
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    value={draftGoal.debtReturnAssumption}
                    onChange={(e) => handleDebtReturnSlider(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    Starting Corpus (₹)
                  </label>
                  <input
                    type="number"
                    value={draftGoal.startingCorpus}
                    onChange={(e) => patchDraft({ startingCorpus: Number(e.target.value) })}
                    className="w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-stone-700 dark:text-stone-300 mb-1">
                    Rebalance Drift Alert (%)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={draftGoal.rebalanceDriftThreshold}
                    onChange={(e) => patchDraft({ rebalanceDriftThreshold: Number(e.target.value) })}
                    className="w-full min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-stone-800 dark:text-stone-200">
                    Tiered Step-Up Schedule
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const lastTo =
                        draftGoal.stepUpSchedule[draftGoal.stepUpSchedule.length - 1]?.toYear ??
                        draftGoal.startYear;
                      patchDraft({
                        stepUpSchedule: [
                          ...draftGoal.stepUpSchedule,
                          {
                            fromYear: Math.min(draftGoal.targetYear, lastTo + 1),
                            toYear: draftGoal.targetYear,
                            stepUpPercent: 5,
                          },
                        ],
                      });
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] dark:text-emerald-400 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Tier
                  </button>
                </div>

                {draftGoal.stepUpSchedule.map((tier, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="number"
                      aria-label="Tier start year"
                      value={tier.fromYear}
                      onChange={(e) => {
                        const next = [...draftGoal.stepUpSchedule];
                        next[idx] = { ...tier, fromYear: Number(e.target.value) };
                        patchDraft({ stepUpSchedule: next });
                      }}
                      className="col-span-4 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1.5 font-mono"
                    />
                    <input
                      type="number"
                      aria-label="Tier end year"
                      value={tier.toYear}
                      onChange={(e) => {
                        const next = [...draftGoal.stepUpSchedule];
                        next[idx] = { ...tier, toYear: Number(e.target.value) };
                        patchDraft({ stepUpSchedule: next });
                      }}
                      className="col-span-4 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1.5 font-mono"
                    />
                    <input
                      type="number"
                      aria-label="Tier step-up percent"
                      value={tier.stepUpPercent}
                      onChange={(e) => {
                        const next = [...draftGoal.stepUpSchedule];
                        next[idx] = { ...tier, stepUpPercent: Number(e.target.value) };
                        patchDraft({ stepUpSchedule: next });
                      }}
                      className="col-span-3 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1.5 font-mono"
                    />
                    <div className="col-span-1 flex justify-end">
                      {draftGoal.stepUpSchedule.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            patchDraft({
                              stepUpSchedule: draftGoal.stepUpSchedule.filter((_, i) => i !== idx),
                            })
                          }
                          className="p-1 text-stone-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {goals.length > 1 && (
                <div className="pt-3 border-t border-stone-200/80 dark:border-stone-800 flex items-center justify-between">
                  <span className="text-stone-500 dark:text-stone-400">Delete this goal plan</span>
                  <button
                    type="button"
                    onClick={handleDeleteGoal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Goal
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* E. ANNUAL REBALANCING */}
        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-7 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#8F6B28] dark:text-amber-400">
                  Portfolio Discipline ({reb.year})
                </p>
                <h2 className="mt-1 text-xl font-display font-semibold text-stone-900 dark:text-stone-50">
                  Annual Rebalancing
                </h2>
              </div>
              <span
                className={`text-xs font-semibold tabular-nums ${
                  reb.driftAlert
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-[#14532D] dark:text-emerald-400'
                }`}
              >
                {reb.driftAlert ? `${reb.driftPercent.toFixed(1)}% Drift` : 'Aligned'}
              </span>
            </div>

            {/* Visual Target vs Actual Equity/Debt Comparison */}
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-xs mb-1.5 tabular-nums">
                  <span className="font-medium text-stone-700 dark:text-stone-300">
                    Target Allocation ({reb.year})
                  </span>
                  <span className="font-mono text-stone-600 dark:text-stone-400">
                    Equity {reb.targetEquityPercent}% · Debt {reb.targetDebtPercent}%
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden flex">
                  <div
                    className="h-full bg-[#14532D]/85 dark:bg-emerald-500/85 transition-all"
                    style={{ width: `${reb.targetEquityPercent}%` }}
                  />
                  <div
                    className="h-full bg-[#B88E3F]/80 transition-all"
                    style={{ width: `${reb.targetDebtPercent}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5 tabular-nums">
                  <span className="font-medium text-stone-700 dark:text-stone-300">
                    Actual Holdings ({formatINR(reb.actualCorpus, currencyFormat)})
                  </span>
                  <span className="font-mono text-stone-600 dark:text-stone-400">
                    Equity {reb.actualEquityPercent.toFixed(1)}% · Debt {reb.actualDebtPercent.toFixed(1)}%
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden flex">
                  <div
                    className={`h-full transition-all ${
                      reb.driftAlert ? 'bg-amber-500' : 'bg-[#0F766E] dark:bg-teal-400'
                    }`}
                    style={{ width: `${reb.actualEquityPercent}%` }}
                  />
                  <div
                    className="h-full bg-stone-400/70 dark:bg-stone-600 transition-all"
                    style={{ width: `${reb.actualDebtPercent}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Corpus Rebalancing Recommendation */}
            <div
              className={`rounded-2xl p-4 border ${
                reb.driftAlert
                  ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25'
                  : 'border-stone-200/80 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {reb.driftAlert ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#14532D] dark:text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div className="text-xs leading-relaxed">
                  <p className="font-semibold text-stone-900 dark:text-stone-100">
                    Corpus Rebalancing Guidance
                  </p>
                  <p className="mt-1 text-stone-700 dark:text-stone-300">{reb.actionSummary}</p>
                </div>
              </div>
            </div>

            {/* Tax-Efficient Inflow Rebalancing */}
            <div className="rounded-2xl p-4 border border-stone-200/80 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] space-y-3">
              <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                Tax-Efficient Inflow Split (Next 12 Monthly SIPs)
              </p>
              <div className="grid grid-cols-2 gap-3 tabular-nums">
                <div className="p-3 rounded-xl bg-white dark:bg-[#131B18] border border-stone-200/70 dark:border-stone-800">
                  <span className="text-[11px] text-stone-500 dark:text-stone-400">Equity SIP</span>
                  <p className="mt-0.5 text-base font-mono font-semibold text-[#14532D] dark:text-emerald-400">
                    {formatINR(reb.rebalancingEquityMonthlySip, 'FULL')}/mo
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-white dark:bg-[#131B18] border border-stone-200/70 dark:border-stone-800">
                  <span className="text-[11px] text-stone-500 dark:text-stone-400">Debt SIP</span>
                  <p className="mt-0.5 text-base font-mono font-semibold text-[#8F6B28] dark:text-amber-300">
                    {formatINR(reb.rebalancingDebtMonthlySip, 'FULL')}/mo
                  </p>
                </div>
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                {reb.inflowAdvice}
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* F. TWO-SHEET GOAL CALCULATOR & ASSET ALLOCATION REBALANCING LEDGER */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] overflow-hidden">
        <div className="px-6 py-5 border-b border-stone-200/80 dark:border-stone-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setShowSheetWorkbook((v) => !v)}
            className="flex items-start gap-3 text-left"
          >
            <Table2 className="w-5 h-5 text-[#14532D] dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base sm:text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                Year-by-Year Goal Plan & Asset Allocation Sheet
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
                Linked 2-sheet engine ({projection.rows[0]?.year} –{' '}
                {projection.rows[projection.rows.length - 1]?.year}) · Edit actual yearly SIPs & record invested Equity/Debt balances for annual rebalancing
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {showSheetWorkbook && (
              <>
                <div className="inline-flex items-center p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800">
                  <button
                    type="button"
                    onClick={() => setSheetTab('CALCULATOR')}
                    className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      sheetTab === 'CALCULATOR'
                        ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-50 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    1 · Goal Calculator
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheetTab('ALLOCATION')}
                    className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      sheetTab === 'ALLOCATION'
                        ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-50 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    2 · Asset Allocation & Rebalancing
                  </button>
                </div>

                {sheetTab === 'ALLOCATION' && (
                  <button
                    type="button"
                    onClick={handleSyncLiveHoldingsToCurrentYear}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl border border-[#14532D]/30 dark:border-emerald-700/60 bg-[#EEF5F0] dark:bg-emerald-950/40 text-[#14532D] dark:text-emerald-300 hover:bg-[#E1EFE6] transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync {currentYear} Holdings
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setShowSheetWorkbook((v) => !v)}
              className="min-h-[36px] px-2.5 text-xs font-medium text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 inline-flex items-center gap-1"
            >
              {showSheetWorkbook ? 'Collapse' : 'Expand'}
              {showSheetWorkbook ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {showSheetWorkbook && (
          <div className="overflow-x-auto max-h-[540px]">
            {sheetTab === 'CALCULATOR' ? (
              /* SHEET 1: RETIREMENT / GOAL CALCULATOR */
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#FAF9F6] dark:bg-[#0E1412] border-b border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400">
                  <tr>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">
                      {draftGoal.currentAge !== undefined ? 'Age · Year' : 'Year'}
                    </th>
                    <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">
                      {draftGoal.type === 'RETIREMENT' ? 'Yearly Expense' : 'Inflated Target'}
                    </th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Step-Up</th>
                    <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Min Monthly SIP</th>
                    <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Actual SIP (Input)</th>
                    <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Expected Ret %</th>
                    <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Min Corpus Req.</th>
                    <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">
                      {draftGoal.type === 'RETIREMENT' ? 'Actual / Drawdown Corpus' : 'Actual / Projected'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80 font-mono tabular-nums">
                  {projection.rows.map((row) => {
                    const entry = glideEntryByYear.get(row.year);
                    const isDrawdown = row.phase === 'DRAWDOWN';
                    const isRetStart = draftGoal.type === 'RETIREMENT' && row.year === draftGoal.targetYear;
                    return (
                      <tr
                        key={row.year}
                        className={
                          row.isDepleted
                            ? 'bg-rose-50/90 dark:bg-rose-950/35'
                            : isDrawdown
                              ? 'bg-[#EEF5F0]/55 dark:bg-emerald-950/20'
                              : row.isCurrentYear
                                ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                : 'hover:bg-stone-50/60 dark:hover:bg-stone-900/30'
                        }
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap font-semibold text-stone-900 dark:text-stone-100">
                          {row.age !== undefined ? `${row.age} · ` : ''}
                          {row.year}
                          {isRetStart && (
                            <span className="ml-2 font-sans text-[10px] font-semibold uppercase tracking-wider text-[#14532D] dark:text-emerald-400">
                              Retirement
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right text-stone-700 dark:text-stone-300 whitespace-nowrap">
                          {formatINR(row.inflatedTargetNeed, currencyFormat)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right text-[#0F766E] dark:text-teal-400 whitespace-nowrap">
                          {row.stepUpPercent > 0 ? `${row.stepUpPercent.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-stone-800 dark:text-stone-200 whitespace-nowrap">
                          {row.minMonthlySipRequired > 0
                            ? formatINR(row.minMonthlySipRequired, 'FULL')
                            : '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {!isDrawdown ? (
                            <input
                              type="number"
                              step={500}
                              aria-label={`Actual monthly SIP for ${row.year}`}
                              placeholder={
                                row.actualMonthlySip > 0
                                  ? String(row.actualMonthlySip)
                                  : String(row.plannedMonthlySip)
                              }
                              value={entry?.actualMonthlySipOverride ?? ''}
                              onChange={(e) =>
                                updateGlideRowByYear(row.year, {
                                  actualMonthlySipOverride:
                                    e.target.value === '' ? null : Number(e.target.value),
                                })
                              }
                              className="w-24 rounded-lg border border-stone-300/90 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right text-xs text-[#14532D] dark:text-emerald-300 font-semibold"
                            />
                          ) : (
                            <span className="text-stone-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-[#14532D] dark:text-emerald-400 whitespace-nowrap">
                          {row.blendedReturnPercent.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right text-stone-600 dark:text-stone-400 whitespace-nowrap">
                          {formatINR(row.minimumCorpusRequired, currencyFormat)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-semibold whitespace-nowrap ${
                            row.isDepleted
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-stone-900 dark:text-stone-100'
                          }`}
                        >
                          {formatINR(row.actualOrAnchoredCorpus, currencyFormat)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              /* SHEET 2: ASSET ALLOCATION & YEAR-BY-YEAR REBALANCING */
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#FAF9F6] dark:bg-[#0E1412] border-b border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400">
                  <tr>
                    <th className="py-3 px-3 font-semibold whitespace-nowrap">
                      {draftGoal.currentAge !== undefined ? 'Age · Yr' : 'Year'}
                    </th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Expected Total</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Exp. Equity</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Exp. Debt</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Inv. Equity (₹)</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Inv. Debt (₹)</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Actual Split</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Eq / Debt Diff</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Monthly SIP</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Target Split</th>
                    <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap">Eq / Debt SIP</th>
                    <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Eq/Dt/Port %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80 font-mono tabular-nums">
                  {projection.rows.map((row) => {
                    const entry = glideEntryByYear.get(row.year);
                    return (
                      <tr
                        key={row.year}
                        className={
                          row.isCurrentYear
                            ? 'bg-amber-50/50 dark:bg-amber-950/20'
                            : row.phase === 'DRAWDOWN'
                              ? 'bg-[#EEF5F0]/40 dark:bg-emerald-950/15'
                              : 'hover:bg-stone-50/60 dark:hover:bg-stone-900/30'
                        }
                      >
                        <td className="py-2 px-3 whitespace-nowrap font-semibold text-stone-900 dark:text-stone-100">
                          {row.age !== undefined ? `${row.age} · ` : ''}
                          {row.year}
                        </td>
                        <td className="py-2 px-2.5 text-right text-stone-800 dark:text-stone-200 whitespace-nowrap">
                          {formatINR(row.expectedTotalCorpus, currencyFormat)}
                        </td>
                        <td className="py-2 px-2.5 text-right text-stone-600 dark:text-stone-400 whitespace-nowrap">
                          {formatINR(row.expectedEquityCorpus, currencyFormat)}
                        </td>
                        <td className="py-2 px-2.5 text-right text-stone-600 dark:text-stone-400 whitespace-nowrap">
                          {formatINR(row.expectedDebtCorpus, currencyFormat)}
                        </td>
                        <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                          <input
                            type="number"
                            aria-label={`Invested equity corpus for ${row.year}`}
                            placeholder={
                              row.investedEquityCorpus !== null
                                ? String(row.investedEquityCorpus)
                                : '—'
                            }
                            value={entry?.actualInvestedEquity ?? ''}
                            onChange={(e) =>
                              updateGlideRowByYear(row.year, {
                                actualInvestedEquity:
                                  e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            className="w-24 rounded-lg border border-stone-300/90 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                          <input
                            type="number"
                            aria-label={`Invested debt corpus for ${row.year}`}
                            placeholder={
                              row.investedDebtCorpus !== null
                                ? String(row.investedDebtCorpus)
                                : '—'
                            }
                            value={entry?.actualInvestedDebt ?? ''}
                            onChange={(e) =>
                              updateGlideRowByYear(row.year, {
                                actualInvestedDebt:
                                  e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            className="w-24 rounded-lg border border-stone-300/90 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {row.investedEquityPercent !== null && row.investedDebtPercent !== null ? (
                            <span className="text-stone-800 dark:text-stone-200">
                              {row.investedEquityPercent.toFixed(1)}% / {row.investedDebtPercent.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-stone-400">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {row.equityCorpusDiff !== null && row.debtCorpusDiff !== null ? (
                            <div className="leading-tight">
                              <span
                                className={
                                  row.equityCorpusDiff >= 0
                                    ? 'text-[#14532D] dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }
                              >
                                E {formatINR(row.equityCorpusDiff, 'COMPACT', { signed: true })}
                              </span>
                              <span className="text-stone-400 mx-1">·</span>
                              <span
                                className={
                                  row.debtCorpusDiff >= 0
                                    ? 'text-[#0F766E] dark:text-teal-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }
                              >
                                D {formatINR(row.debtCorpusDiff, 'COMPACT', { signed: true })}
                              </span>
                            </div>
                          ) : (
                            <span className="text-stone-400">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right font-semibold text-stone-900 dark:text-stone-100 whitespace-nowrap">
                          {row.plannedMonthlySip > 0 ? formatINR(row.plannedMonthlySip, 'FULL') : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right text-stone-700 dark:text-stone-300 whitespace-nowrap">
                          {row.targetEquityPercent}% / {row.targetDebtPercent}%
                        </td>
                        <td className="py-2 px-2.5 text-right text-stone-700 dark:text-stone-300 whitespace-nowrap">
                          {row.plannedMonthlySip > 0
                            ? `${formatINR(row.targetEquityMonthlySip, 'FULL')} / ${formatINR(row.targetDebtMonthlySip, 'FULL')}`
                            : '—'}
                        </td>
                        <td className="py-2 px-3 text-right text-[#14532D] dark:text-emerald-400 font-semibold whitespace-nowrap">
                          {row.equityReturnPercent}% / {row.debtReturnPercent}% /{' '}
                          {row.blendedReturnPercent.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
