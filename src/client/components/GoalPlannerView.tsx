import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  History,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  SlidersHorizontal,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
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
  aggregateGoalPeriodBreakdown,
  analyzeGoalSipAlignment,
  applyAllocationBlocksToGlidePath,
  applySipModificationToGoal,
  buildDefaultGlidePath,
  buildDefaultStepUpSchedule,
  buildGoalMonthlySchedule,
  calculateDurationMonthsFromDates,
  calculateGoalEndDate,
  calculateGoalProjection,
  computeBlendedReturn,
  doesSipContinueDuringDrawdown,
  extractAllocationBlocks,
  getEffectiveGoalCoverage,
  getStepUpForYear,
  isEquityFundType,
  isExecutedInvestment,
  reconstructOriginalGoal,
  resolveCurrentYearActualSip,
  resolveGoalTimeline,
  solveRequiredMonthlySipFromCurrentCorpus,
} from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  AllocationBlock,
  CurrencyFormat,
  DashboardSummary,
  FundType,
  FundingStrategy,
  GlidePathEntry,
  GoalDoc,
  GoalLifecycleStatus,
  InvestmentDoc,
  SipScheduleDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import {
  CompactProgressRing,
  getGoalCategoryLabel,
  getGoalMotifKind,
  GoalIllustration,
  type GoalStatusKey,
} from './GoalVisuals.tsx';
import { SipModifyModal } from './SipModifyModal.tsx';
import { ActionButtonContent, useSubmitLock } from '../loadingUX.tsx';

interface GoalPlannerViewProps {
  goals: GoalDoc[];
  dashboard: DashboardSummary;
  investments: InvestmentDoc[];
  sipSchedules?: SipScheduleDoc[];
  selectedGoalId: string | null;
  currencyFormat: CurrencyFormat;
  onSelectGoal: (goalId: string) => void;
  onBackToOverview: () => void;
  onOpenNewGoal: () => void;
  onAddLumpSum?: (goalId: string) => void;
  onNavigateSips?: () => void;
  onNavigateGoalCheck?: () => void;
  onRefresh: () => Promise<void>;
}

type JourneyChartMode = 'PORTFOLIO' | 'TARGET_VS_PROJECTED' | 'EQUITY_VS_DEBT';
type SheetTab = 'CALCULATOR' | 'ALLOCATION' | 'SCHEDULE';

export function GoalPlannerView({
  goals,
  dashboard,
  investments,
  sipSchedules = [],
  selectedGoalId,
  currencyFormat,
  onSelectGoal,
  onBackToOverview,
  onOpenNewGoal,
  onAddLumpSum,
  onNavigateSips,
  onNavigateGoalCheck,
  onRefresh,
}: GoalPlannerViewProps) {
  const activeGoal = useMemo(
    () => goals.find((g) => g._id === selectedGoalId) ?? goals[0] ?? null,
    [goals, selectedGoalId]
  );

  const [draftGoal, setDraftGoal] = useState<GoalDoc | null>(activeGoal);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const { isLocked: saveLocked, runLocked: runSaveLocked } = useSubmitLock();
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [chartMode, setChartMode] = useState<JourneyChartMode>('TARGET_VS_PROJECTED');
  const [showOriginalOverlay, setShowOriginalOverlay] = useState(true);
  const [sipModalOpen, setSipModalOpen] = useState(false);
  const [activeSectionTab, setActiveSectionTab] = useState<'summary' | 'funds' | 'glide' | 'yearly'>('summary');
  const [showSimulator, setShowSimulator] = useState(false);
  const [showGlideEditor, setShowGlideEditor] = useState(false);
  const [glideEditMode, setGlideEditMode] = useState<'BLOCKS' | 'YEARLY'>('BLOCKS');
  const [autoAlignSipOnRatioChange, setAutoAlignSipOnRatioChange] = useState(true);
  const [showStepUpEditor, setShowStepUpEditor] = useState(false);
  const [showSheetWorkbook, setShowSheetWorkbook] = useState(true);
  const [sheetTab, setSheetTab] = useState<SheetTab>('CALCULATOR');
  const [applyingSipRebalance, setApplyingSipRebalance] = useState(false);
  const { isLocked: sipRebalanceLocked, runLocked: runSipRebalanceLocked } = useSubmitLock();
  const [sipRebalanceMessage, setSipRebalanceMessage] = useState<string | null>(null);
  const [deletingHoldingKey, setDeletingHoldingKey] = useState<string | null>(null);

  const handleDeleteGoalHolding = async (holding: {
    key: string;
    goalId: string;
    schemeName: string;
    folioNumber: string;
  }) => {
    if (deletingHoldingKey) return;
    if (typeof window !== 'undefined') {
      const ok = window.confirm(
        `Delete all investments for "${holding.schemeName}" (${holding.folioNumber}) from this goal and realign totals across all pages?`
      );
      if (!ok) return;
    }
    setDeletingHoldingKey(holding.key);
    try {
      const res = await api.deleteHolding({
        goalId: holding.goalId,
        schemeName: holding.schemeName,
        folioNumber: holding.folioNumber,
      });
      await onRefresh();
      setSaveMessage(
        `Deleted ${holding.schemeName} (${res.deletedInvestments} txns removed) & realigned goal`
      );
    } catch (err) {
      setSaveMessage(
        err instanceof Error ? `Delete failed: ${err.message}` : 'Unable to delete investment'
      );
    } finally {
      setDeletingHoldingKey(null);
    }
  };

  useEffect(() => {
    setDraftGoal(activeGoal ? JSON.parse(JSON.stringify(activeGoal)) : null);
    setHasUnsavedChanges(false);
    setSaveMessage(null);
    setSipRebalanceMessage(null);
  }, [activeGoal]);

  const goalSummary = useMemo(
    () => dashboard.goalSummaries.find((s) => s.goalId === draftGoal?._id),
    [dashboard.goalSummaries, draftGoal?._id]
  );

  const periodBreakdown = useMemo(() => {
    if (!draftGoal) return null;
    return aggregateGoalPeriodBreakdown(draftGoal, investments, draftGoal._id);
  }, [investments, draftGoal]);

  const actualInflowsByYear = useMemo(
    () => periodBreakdown?.totalInflowsByYear ?? {},
    [periodBreakdown]
  );

  const resolvedTimeline = useMemo(
    () =>
      draftGoal
        ? resolveGoalTimeline({
            type: draftGoal.type,
            startDate: draftGoal.startDate,
            endDate: draftGoal.endDate,
            durationMonths: draftGoal.durationMonths,
            durationYears: draftGoal.durationYears,
            startYear: draftGoal.startYear,
            targetYear: draftGoal.targetYear,
            currentAge: draftGoal.currentAge,
            lifeExpectancy: draftGoal.lifeExpectancy,
            payoutDurationYears: draftGoal.payoutDurationYears ?? 1,
            sipControl: draftGoal.sipControl,
          })
        : null,
    [draftGoal]
  );

  const projection = useMemo(() => {
    if (!draftGoal) return null;
    return calculateGoalProjection({
      goal: draftGoal,
      actualAnnualInflowsByYear: actualInflowsByYear,
      actualEquityValue: goalSummary?.equityValue ?? 0,
      actualDebtValue: goalSummary?.debtValue ?? 0,
      lumpSumAddedByYear: periodBreakdown?.lumpSumAddedByYear,
      preStartLumpSumByYear: periodBreakdown?.preStartLumpSumByYear,
    });
  }, [draftGoal, actualInflowsByYear, goalSummary, periodBreakdown]);

  const currentYearActualSip = useMemo(() => {
    if (!draftGoal || !projection || !periodBreakdown) return null;
    return resolveCurrentYearActualSip({
      goal: draftGoal,
      rows: projection.rows,
      sipSchedules,
      periodBreakdown,
    });
  }, [draftGoal, projection, sipSchedules, periodBreakdown]);

  const monthlySchedule = useMemo(() => {
    if (!draftGoal || !projection) return [];
    return buildGoalMonthlySchedule(draftGoal, projection);
  }, [draftGoal, projection]);

  const sipAlignment = useMemo(() => {
    if (!draftGoal || !projection) return null;
    return analyzeGoalSipAlignment({
      goal: draftGoal,
      projection,
      sipSchedules,
      holdings: dashboard.holdings,
    });
  }, [draftGoal, projection, sipSchedules, dashboard.holdings]);

  const sipTargetSolver = useMemo(() => {
    if (!draftGoal) return null;
    return solveRequiredMonthlySipFromCurrentCorpus({
      goal: draftGoal,
      actualAnnualInflowsByYear: actualInflowsByYear,
      actualEquityValue: goalSummary?.equityValue ?? 0,
      actualDebtValue: goalSummary?.debtValue ?? 0,
    });
  }, [draftGoal, actualInflowsByYear, goalSummary]);

  const originalProjection = useMemo(() => {
    if (!draftGoal?.originalPlan) return null;
    const origGoal = reconstructOriginalGoal(draftGoal);
    return calculateGoalProjection({
      goal: origGoal,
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

  const handleTimelineChange = (params: {
    nextStartDate: string;
    nextDurationMonths: number;
    explicitEndDate?: string;
    nextSipDay?: number;
  }) => {
    if (!draftGoal) return;
    const { nextStartDate, nextDurationMonths, explicitEndDate, nextSipDay } = params;
    const safeMonths = Math.max(1, Math.round(nextDurationMonths));
    const safeEndDate =
      explicitEndDate && explicitEndDate >= nextStartDate
        ? explicitEndDate
        : calculateGoalEndDate(nextStartDate, safeMonths);
    const nextStartYear = Number(nextStartDate.slice(0, 4)) || draftGoal.startYear;
    const nextTargetYear = Number(safeEndDate.slice(0, 4)) || nextStartYear;
    const nextTimeline = resolveGoalTimeline({
      type: draftGoal.type,
      startDate: nextStartDate,
      endDate: safeEndDate,
      durationMonths: safeMonths,
      durationYears: Number((safeMonths / 12).toFixed(2)),
      startYear: nextStartYear,
      targetYear: nextTargetYear,
      currentAge: draftGoal.currentAge,
      lifeExpectancy: draftGoal.lifeExpectancy,
      payoutDurationYears: draftGoal.payoutDurationYears ?? 1,
      sipControl: draftGoal.sipControl,
    });

    const existingByYear = new Map(draftGoal.glidePath.map((g) => [g.year, g]));
    const updatedGlide = buildDefaultGlidePath({
      type: draftGoal.type,
      startYear: nextStartYear,
      targetYear: nextTargetYear,
      startDate: nextTimeline.startDate,
      endDate: nextTimeline.endDate,
      durationMonths: nextTimeline.durationMonths,
      durationYears: nextTimeline.durationYears,
      currentAge: draftGoal.currentAge,
      retirementAge: draftGoal.currentAge
        ? draftGoal.currentAge + Math.max(1, nextTimeline.periods.length)
        : draftGoal.retirementAge,
      lifeExpectancy: draftGoal.lifeExpectancy,
      payoutDurationYears: draftGoal.payoutDurationYears ?? 1,
      equityReturnAssumption: draftGoal.equityReturnAssumption,
      debtReturnAssumption: draftGoal.debtReturnAssumption,
    }).map((entry) => {
      const prev = existingByYear.get(entry.year);
      if (!prev) return entry;
      return {
        ...entry,
        actualMonthlySipOverride: prev.actualMonthlySipOverride ?? null,
        actualInvestedEquity: prev.actualInvestedEquity ?? null,
        actualInvestedDebt: prev.actualInvestedDebt ?? null,
      };
    });

    const accumLastYear =
      nextTimeline.periods[nextTimeline.periods.length - 1]?.year ?? nextTargetYear;
    const stepUpLastYear =
      doesSipContinueDuringDrawdown(draftGoal.type, draftGoal.payoutDurationYears ?? 1) &&
      nextTimeline.drawdownPeriods.length > 0
        ? nextTimeline.drawdownPeriods[nextTimeline.drawdownPeriods.length - 1].year
        : accumLastYear;
    const updatedStepUps =
      draftGoal.stepUpSchedule.length === 1
        ? [{ ...draftGoal.stepUpSchedule[0], fromYear: nextStartYear, toYear: stepUpLastYear }]
        : buildDefaultStepUpSchedule(
            draftGoal.type,
            nextStartYear,
            stepUpLastYear,
            draftGoal.stepUpSchedule[0]?.stepUpPercent
          );

    const parsedDay = Math.max(1, Math.min(28, Number(nextStartDate.slice(8, 10)) || 5));
    const currentDay = draftGoal.sipControl?.sipDayOfMonth;
    const oldStartDay = draftGoal.startDate
      ? Math.max(1, Math.min(28, Number(draftGoal.startDate.slice(8, 10)) || 5))
      : null;
    const effectiveSipDay =
      nextSipDay !== undefined
        ? Math.max(1, Math.min(28, Math.round(nextSipDay) || parsedDay))
        : oldStartDay !== null && currentDay === oldStartDay
          ? parsedDay
          : Math.max(1, Math.min(28, Number(currentDay ?? parsedDay)));

    patchDraft({
      startDate: nextTimeline.startDate,
      endDate: nextTimeline.endDate,
      durationMonths: nextTimeline.durationMonths,
      durationYears: nextTimeline.durationYears,
      startYear: nextStartYear,
      targetYear: nextTargetYear,
      retirementAge: draftGoal.currentAge
        ? draftGoal.currentAge + Math.max(1, nextTimeline.periods.length)
        : draftGoal.retirementAge,
      glidePath: updatedGlide,
      stepUpSchedule: updatedStepUps,
      sipControl: {
        status: draftGoal.sipControl?.status ?? 'ACTIVE',
        currentMonthlySip: draftGoal.sipControl?.currentMonthlySip ?? draftGoal.initialMonthlySip,
        sipDayOfMonth: effectiveSipDay,
        effectiveFromDate: nextTimeline.startDate,
        pausedFrom: draftGoal.sipControl?.pausedFrom ?? null,
        pausedUntil: draftGoal.sipControl?.pausedUntil ?? null,
        skippedMonths: draftGoal.sipControl?.skippedMonths ?? [],
      },
    });
  };

  const handleTargetYearSlider = (newTargetYear: number) => {
    if (!draftGoal) return;
    if (draftGoal.startDate && resolvedTimeline?.isTimelineAnchored) {
      const startYr = Number(draftGoal.startDate.slice(0, 4)) || draftGoal.startYear;
      const yearsCount = Math.max(1, newTargetYear - startYr + 1);
      handleTimelineChange({
        nextStartDate: draftGoal.startDate,
        nextDurationMonths: yearsCount * 12,
      });
      return;
    }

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
      payoutDurationYears: draftGoal.payoutDurationYears ?? 1,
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

  const handlePayoutDurationChange = (yrs: number) => {
    if (!draftGoal || draftGoal.type === 'RETIREMENT') return;
    const safeYrs = Math.max(1, Math.min(10, Math.round(yrs)));
    const updatedGlide = buildDefaultGlidePath({
      type: draftGoal.type,
      startYear: draftGoal.startYear,
      targetYear: draftGoal.targetYear,
      startDate: draftGoal.startDate,
      endDate: draftGoal.endDate,
      durationMonths: draftGoal.durationMonths,
      durationYears: draftGoal.durationYears,
      payoutDurationYears: safeYrs,
      equityReturnAssumption: draftGoal.equityReturnAssumption,
      debtReturnAssumption: draftGoal.debtReturnAssumption,
    });
    const nextStepUpLastYear = doesSipContinueDuringDrawdown(draftGoal.type, safeYrs)
      ? draftGoal.targetYear + safeYrs
      : draftGoal.targetYear;
    const updatedStepUps =
      draftGoal.stepUpSchedule.length === 1
        ? [
            {
              ...draftGoal.stepUpSchedule[0],
              toYear: nextStepUpLastYear,
            },
          ]
        : draftGoal.stepUpSchedule;
    patchDraft({
      payoutDurationYears: safeYrs,
      glidePath: updatedGlide,
      stepUpSchedule: updatedStepUps,
    });
  };

  const alignGoalSipToTargetWithStepUp = (
    candidateGoal: GoalDoc,
    messagePrefix?: string,
    persistNow = false
  ) => {
    const solved = solveRequiredMonthlySipFromCurrentCorpus({
      goal: candidateGoal,
      actualAnnualInflowsByYear: actualInflowsByYear,
      actualEquityValue: goalSummary?.equityValue ?? 0,
      actualDebtValue: goalSummary?.debtValue ?? 0,
    });
    const aligned = applySipModificationToGoal(candidateGoal, {
      action: 'MODIFY',
      newMonthlySip: solved.recommendedMonthlySip,
      effectiveDate: solved.effectiveDate,
      applyForwardYears: true,
    });
    const stepUpText =
      aligned.stepUpSchedule.length > 0
        ? aligned.stepUpSchedule.map((t) => `${t.stepUpPercent}%`).join('/')
        : '0%';
    setDraftGoal(aligned);

    if (persistNow) {
      runSaveLocked(async () => {
        setSaving(true);
        try {
          await api.updateGoal(aligned._id, aligned);
          setHasUnsavedChanges(false);
          setSaveMessage(
            `SIP aligned & saved to ${formatINR(
              solved.recommendedMonthlySip,
              'FULL'
            )}/mo (${stepUpText} step-up)`
          );
          await onRefresh();
        } catch (err) {
          setHasUnsavedChanges(true);
          setSaveMessage(
            err instanceof Error
              ? `Align save failed: ${err.message}`
              : 'Unable to save aligned SIP'
          );
        } finally {
          setSaving(false);
        }
      });
      return;
    }

    setHasUnsavedChanges(true);
    setSaveMessage(
      `${messagePrefix ? `${messagePrefix} · ` : ''}SIP aligned to ${formatINR(
        solved.recommendedMonthlySip,
        'FULL'
      )}/mo (${stepUpText} step-up) · Save to commit`
    );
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
    const isAllocationOrReturnChange =
      patch.equityPercent !== undefined ||
      patch.equityReturnPercent !== undefined ||
      patch.debtReturnPercent !== undefined;
    if (isAllocationOrReturnChange && autoAlignSipOnRatioChange) {
      alignGoalSipToTargetWithStepUp(
        { ...draftGoal, glidePath: next },
        `${year} Eq/Debt adjusted`
      );
    } else {
      patchDraft({ glidePath: next });
    }
  };

  const updateAllocationBlock = (blockIndex: number, patch: Partial<AllocationBlock>) => {
    if (!draftGoal) return;
    const updatedBlocks = allocationBlocks.map((b, i) =>
      i === blockIndex ? { ...b, ...patch } : b
    );
    const updatedGlide = applyAllocationBlocksToGlidePath(draftGoal.glidePath, updatedBlocks);
    if (autoAlignSipOnRatioChange) {
      const blk = updatedBlocks[blockIndex];
      alignGoalSipToTargetWithStepUp(
        { ...draftGoal, glidePath: updatedGlide },
        blk ? `${blk.fromYear}–${blk.toYear} (${blk.equityPercent}E/${100 - blk.equityPercent}D)` : 'Ratio adjusted'
      );
    } else {
      patchDraft({ glidePath: updatedGlide });
    }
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
    setSaveMessage(`${yr} holdings synced · Save to commit`);
  };

  const handleRegenerateGlidePath = () => {
    if (!draftGoal) return;
    const generated = buildDefaultGlidePath({
      type: draftGoal.type,
      startYear: draftGoal.startYear,
      targetYear: draftGoal.targetYear,
      startDate: draftGoal.startDate,
      endDate: draftGoal.endDate,
      durationMonths: draftGoal.durationMonths,
      durationYears: draftGoal.durationYears,
      currentAge: draftGoal.currentAge,
      retirementAge: draftGoal.retirementAge,
      lifeExpectancy: draftGoal.lifeExpectancy,
      payoutDurationYears: draftGoal.payoutDurationYears ?? 1,
      equityReturnAssumption: draftGoal.equityReturnAssumption,
      debtReturnAssumption: draftGoal.debtReturnAssumption,
    });
    if (autoAlignSipOnRatioChange) {
      alignGoalSipToTargetWithStepUp(
        { ...draftGoal, glidePath: generated },
        'Glide path reset'
      );
    } else {
      patchDraft({ glidePath: generated });
    }
  };

  const handleSaveGoal = () =>
    runSaveLocked(async () => {
      if (!draftGoal) return;
      setSaving(true);
      setSaveMessage(null);
      try {
        await api.updateGoal(draftGoal._id, draftGoal);
        setHasUnsavedChanges(false);
        setSaveMessage('Saved');
        await onRefresh();
      } catch (err) {
        setSaveMessage(
          err instanceof Error ? `Save failed: ${err.message}` : 'Unable to save goal changes'
        );
      } finally {
        setSaving(false);
      }
    });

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
      <div className="poster-band bg-[var(--paper)] text-[var(--ink)] text-center py-16">
        <p className="poster-section-title">NO FINANCIAL GOALS YET</p>
        <button
          type="button"
          onClick={onOpenNewGoal}
          className="mt-5 poster-btn-primary inline-flex items-center gap-2 px-5 text-sm uppercase"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          PLAN YOUR FIRST GOAL
        </button>
      </div>
    );
  }

  const handleApplySipRebalance = async () => {
    if (!draftGoal || !sipAlignment || sipAlignment.alignmentStatus !== 'NEEDS_ADJUSTMENT') return;
    setApplyingSipRebalance(true);
    setSipRebalanceMessage(null);
    try {
      for (const row of sipAlignment.scheduleRows) {
        if (row.deltaMonthlyAmount === 0) continue;
        const mult = row.frequency === 'YEARLY' ? 12 : row.frequency === 'QUARTERLY' ? 3 : 1;
        if (row.suggestedMonthlyAmount <= 0) {
          await api.updateSipSchedule(row.scheduleId, { status: 'PAUSED' });
        } else {
          await api.updateSipSchedule(row.scheduleId, {
            status: 'ACTIVE',
            amount: Math.max(100, Math.round(row.suggestedMonthlyAmount * mult)),
          });
        }
      }

      if (sipAlignment.missingAssetLeg) {
        const missingAsset = sipAlignment.missingAssetLeg;
        const neededMonthly =
          missingAsset === 'DEBT'
            ? sipAlignment.recommendedDebtMonthly
            : sipAlignment.recommendedEquityMonthly;
        if (neededMonthly > 0) {
          const matchedHolding = dashboard.holdings.find(
            (h) =>
              h.goalId === draftGoal._id &&
              h.status === 'ACTIVE' &&
              h.assetClass === missingAsset
          );
          const todayDate = new Date().toISOString().slice(0, 10);
          const schedStart =
            draftGoal.startDate && draftGoal.startDate > todayDate
              ? draftGoal.startDate
              : todayDate;
          const schedEnd =
            resolvedTimeline?.sipEndDate ??
            resolvedTimeline?.endDate ??
            draftGoal.endDate ??
            `${draftGoal.targetYear}-12-31`;
          const schemeName =
            matchedHolding?.schemeName ??
            `${draftGoal.name} ${missingAsset === 'DEBT' ? 'Debt' : 'Equity'} Rebalance SIP`;
          await api.createSipSchedule({
            goalId: draftGoal._id,
            assetAllocation: missingAsset,
            fundType: (matchedHolding?.fundType ?? missingAsset) as FundType,
            portfolioName: schemeName,
            schemeName,
            fundHouse: matchedHolding?.fundHouse ?? 'Goal Rebalance SIP',
            folioNumber: matchedHolding?.folioNumber ?? 'REBALANCE-SIP',
            amount: neededMonthly,
            dayOfMonth: draftGoal.sipControl?.sipDayOfMonth ?? 5,
            startDate: schedStart,
            endDate: schedEnd >= schedStart ? schedEnd : null,
            frequency: 'MONTHLY',
            isGoalTimelineLinked: true,
            notes: `Added to rebalance ${missingAsset} allocation over ${sipAlignment.rebalanceHorizonMonths}M`,
          });
        }
      }

      await onRefresh();
      setSipRebalanceMessage(
        `Applied rebalanced SIP split: ${formatINR(sipAlignment.recommendedEquityMonthly, 'FULL')}/mo Equity + ${formatINR(sipAlignment.recommendedDebtMonthly, 'FULL')}/mo Debt.`
      );
    } catch (err) {
      setSipRebalanceMessage(
        err instanceof Error ? err.message : 'Unable to update automated SIP schedules.'
      );
    } finally {
      setApplyingSipRebalance(false);
    }
  };

  const currentYear = new Date().getFullYear();
  const todayIso = new Date().toISOString().slice(0, 10);
  const targetCorpus =
    draftGoal.type === 'RETIREMENT'
      ? projection.requiredRetirementCorpus
      : projection.inflatedTargetAtGoalYear;
  const currentValue = goalSummary?.currentValue ?? draftGoal.startingCorpus;
  const netInvested = goalSummary?.netInvested ?? 0;
  const completionPercent =
    targetCorpus > 0 ? Math.min(100, Number(((currentValue / targetCorpus) * 100).toFixed(1))) : 0;
  const effectiveCoverage = getEffectiveGoalCoverage(projection);
  const yearsRemaining = Math.max(0, draftGoal.targetYear - currentYear);
  const surplusOrShortfall = effectiveCoverage.surplusOrShortfall;
  const projectedCoverage = effectiveCoverage.coveragePercent;

  const isCompletedCustomSavings =
    draftGoal.type === 'CUSTOM' &&
    Boolean(draftGoal.isCompletedSavings) &&
    draftGoal.initialMonthlySip === 0 &&
    (currentValue >= draftGoal.baseTargetNeed ||
      draftGoal.startingCorpus >= draftGoal.baseTargetNeed ||
      projectedCoverage >= 100);

  const status: GoalStatusKey = isCompletedCustomSavings
    ? projectedCoverage >= 108 || completionPercent >= 100
      ? 'AHEAD'
      : 'ON_TRACK'
    : projection.depletionYear !== null || projectedCoverage < 93
      ? 'NEEDS_ATTENTION'
      : projectedCoverage >= 108 || completionPercent >= 100
        ? 'AHEAD'
        : 'ON_TRACK';

  const statusLabel = isCompletedCustomSavings
    ? 'COMPLETED SAVINGS'
    : status === 'AHEAD'
      ? 'AHEAD OF SCHEDULE'
      : status === 'NEEDS_ATTENTION'
        ? 'NEEDS ATTENTION'
        : 'ON TRACK';

  const motif = getGoalMotifKind(draftGoal.type, draftGoal.name);
  const primaryStepUp = draftGoal.stepUpSchedule[0]?.stepUpPercent ?? 0;

  const currentRow =
    projection.rows.find((r) =>
      r.periodStartDate && r.periodEndDate
        ? todayIso >= r.periodStartDate && todayIso <= r.periodEndDate
        : r.year === currentYear
    ) ??
    projection.rows.find((r) =>
      r.periodStartDate ? r.periodStartDate >= todayIso : r.year >= currentYear
    ) ??
    projection.rows[0];
  const currentRowIdx = currentRow
    ? projection.rows.findIndex((r) => r.year === currentRow.year)
    : -1;
  const nextRow =
    currentRowIdx >= 0 && currentRowIdx + 1 < projection.rows.length
      ? projection.rows[currentRowIdx + 1]
      : undefined;
  const currentMonthlySip = currentRow?.plannedMonthlySip ?? draftGoal.initialMonthlySip;
  const nextYearMonthlySip = nextRow?.plannedMonthlySip ?? currentMonthlySip;
  const nextYearStepUpPct = nextRow
    ? getStepUpForYear(draftGoal.stepUpSchedule, nextRow.year)
    : getStepUpForYear(draftGoal.stepUpSchedule, (currentRow?.year ?? currentYear) + 1);

  const accumulationRows = projection.rows.filter((r) => r.phase === 'ACCUMULATION');
  const sipActiveRows = projection.rows.filter(
    (r) => r.phase === 'ACCUMULATION' || projection.sipContinuesDuringDrawdown
  );
  const totalPlannedInvestment = sipActiveRows.reduce(
    (sum, r) => sum + r.plannedYearlySip,
    draftGoal.startingCorpus
  );

  const glideEntryByYear = new Map(draftGoal.glidePath.map((e) => [e.year, e]));

  const originalCorpusByYear = new Map(
    (originalProjection?.rows ?? []).map((r) => [r.year, r.actualOrAnchoredCorpus])
  );
  const hasPlanRevisions = (draftGoal.planVersions?.length ?? 0) > 1;

  const firstPlanYear = projection.rows[0]?.year ?? draftGoal.startYear;
  const prePlanHistory = (() => {
    const executedForGoal = investments.filter(
      (inv) => inv.goalId === draftGoal._id && isExecutedInvestment(inv)
    );
    const earliestTxDate =
      executedForGoal.length > 0
        ? executedForGoal.reduce(
            (min, inv) => (inv.date < min ? inv.date : min),
            executedForGoal[0].date
          )
        : null;
    const byYear = new Map<
      number,
      { total: number; eq: number; dt: number; months: Set<string> }
    >();
    for (const inv of executedForGoal) {
      const yr = Number(inv.date.slice(0, 4));
      if (!Number.isFinite(yr) || yr >= firstPlanYear) continue;
      const cur = byYear.get(yr) ?? { total: 0, eq: 0, dt: 0, months: new Set<string>() };
      cur.total += inv.amount;
      if (isEquityFundType(inv.fundType)) cur.eq += inv.amount;
      else cur.dt += inv.amount;
      cur.months.add(inv.date.slice(0, 7));
      byYear.set(yr, cur);
    }
    const years = Array.from(byYear.keys()).sort((a, b) => a - b);
    let cumEq = 0;
    let cumDt = 0;
    const points = years.map((yr) => {
      const bucket = byYear.get(yr)!;
      cumEq += bucket.eq;
      cumDt += bucket.dt;
      const cumTotal = cumEq + cumDt;
      const eqPct = cumTotal > 0 ? Math.round((cumEq / cumTotal) * 100) : 0;
      const activeMonths = Math.max(1, bucket.months.size);
      const monthlySip = Math.round(bucket.total / activeMonths);
      const eqSip = Math.round(bucket.eq / activeMonths);
      const dtSip = Math.max(0, monthlySip - eqSip);
      return {
        year: String(yr),
        projectedCorpus: Math.round(cumTotal),
        originalCorpus: null as number | null,
        targetTrajectory: null as number | null,
        equityCorpus: Math.round(cumEq),
        debtCorpus: Math.round(cumDt),
        plannedMonthlySip: monthlySip,
        equityPercent: eqPct,
        debtPercent: 100 - eqPct,
        blendedReturn: 0,
        phase: 'ACCUMULATION' as const,
        sipPoint: {
          year: String(yr),
          monthlySip,
          equitySip: eqSip,
          debtSip: dtSip,
        },
      };
    });
    return { earliestTxDate, points };
  })();

  const journeyChartData = [
    ...prePlanHistory.points.map(({ sipPoint: _sip, ...pt }) => pt),
    ...projection.rows.map((r) => ({
      year: String(r.year),
      projectedCorpus: r.actualOrAnchoredCorpus,
      originalCorpus: originalCorpusByYear.get(r.year) ?? null,
      targetTrajectory: r.minimumCorpusRequired,
      equityCorpus: r.expectedEquityCorpus,
      debtCorpus: r.expectedDebtCorpus,
      plannedMonthlySip: r.plannedMonthlySip,
      equityPercent: r.targetEquityPercent,
      debtPercent: r.targetDebtPercent,
      blendedReturn: r.blendedReturnPercent,
      phase: r.phase,
    })),
  ];

  const sipChartData = [
    ...prePlanHistory.points.map((pt) => pt.sipPoint),
    ...accumulationRows.map((r) => ({
      year: String(r.year),
      monthlySip: r.plannedMonthlySip,
      equitySip: r.targetEquityMonthlySip,
      debtSip: r.targetDebtMonthlySip,
    })),
  ];
  const hasMultiYearSpend =
    draftGoal.type === 'RETIREMENT' || (draftGoal.payoutDurationYears ?? 1) > 1;
  const drawdownRows = hasMultiYearSpend
    ? projection.rows.filter((row) => row.phase === 'DRAWDOWN')
    : [];
  const lastAccumRow = accumulationRows[accumulationRows.length - 1];
  const drawdownChartData = drawdownRows.map((row, idx) => {
    const remainingCorpus = Math.max(0, row.projectedCorpus);
    const equityCorpus = Math.round((remainingCorpus * row.targetEquityPercent) / 100);
    return {
      year:
        row.age !== undefined
          ? `${row.age} · ${row.year}`
          : draftGoal.type === 'RETIREMENT'
            ? String(row.year)
            : `Y${idx + 1} · ${row.year}`,
      annualOutflow: row.inflatedTargetNeed,
      equityCorpus,
      debtCorpus: remainingCorpus - equityCorpus,
    };
  });
  const firstDrawdown = drawdownRows[0];
  const lastDrawdown = drawdownRows[drawdownRows.length - 1];
  const spendEndDateLabel = lastDrawdown?.periodEndDate
    ? formatDateShort(lastDrawdown.periodEndDate)
    : lastDrawdown
      ? String(lastDrawdown.year)
      : '';
  const depletionRow = drawdownRows.find((row, idx) => {
    if (row.isDepleted) return true;
    if (draftGoal.type === 'RETIREMENT') return row.projectedCorpus <= 0;
    const isFinal = idx === drawdownRows.length - 1;
    return isFinal
      ? row.projectedCorpus < -Math.max(500, row.inflatedTargetNeed * 0.005)
      : row.projectedCorpus <= 0;
  });
  const totalDrawdownOutflow = drawdownRows.reduce((sum, r) => sum + r.inflatedTargetNeed, 0);

  const firstEntry = draftGoal.glidePath[0];
  const midEntry = draftGoal.glidePath[Math.floor(draftGoal.glidePath.length / 2)];
  const targetEntry =
    draftGoal.glidePath.find((g) => g.year === draftGoal.targetYear) ??
    draftGoal.glidePath[draftGoal.glidePath.length - 1];

  const reb = projection.rebalancing;
  const heroTargetText = formatINR(targetCorpus, currencyFormat);
  const heroFit = Math.max(5.5, Number((heroTargetText.length * 0.68).toFixed(2)));

  return (
    <div className="w-full">
      {/* BAND 1: GOAL SWITCHER + HERO SUMMARY */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        {/* Action Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
          <button
            type="button"
            onClick={onBackToOverview}
            className="poster-btn-secondary inline-flex items-center justify-center sm:justify-start gap-1.5 px-3 text-[11px] sm:text-xs uppercase self-start"
          >
            <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" />
            OVERVIEW
          </button>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 shrink-0 w-full sm:w-auto">
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={handleResetChanges}
                className="poster-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                RESET
              </button>
            )}
            <button
              type="button"
              onClick={() => setSipModalOpen(true)}
              className="poster-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              MODIFY SIP
            </button>
            {hasUnsavedChanges && (
              <button
                type="button"
                disabled={saving || saveLocked}
                onClick={handleSaveGoal}
                className="poster-btn-primary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap"
              >
                <ActionButtonContent
                  busy={saving || saveLocked}
                  idleLabel="SAVE CHANGES"
                  busyLabel="SAVING..."
                  idleIcon={<Save className="w-3.5 h-3.5" />}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNewGoal}
              className="poster-btn-ink inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              GOAL
            </button>
          </div>
        </div>

        {/* Horizontal Goal Switcher Strip */}
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1.5 sm:pb-2 no-scrollbar border-b-[3px] border-[var(--ink)] mb-3 sm:mb-5">
          {goals.map((g) => {
            const selected = g._id === draftGoal._id;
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

        {saveMessage && (
          <div className="mb-4 px-4 py-2.5 bg-[var(--lime)] border-2 border-[var(--ink)] font-mono text-xs font-medium uppercase">
            ▲ {saveMessage}
          </div>
        )}

        {/* Goal Title + Target Hero Number */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-2.5 sm:gap-4">
          <div className="flex items-start gap-2.5 sm:gap-4 min-w-0">
            <span className="sm:hidden shrink-0">
              <GoalIllustration motif={motif} size={40} />
            </span>
            <span className="hidden sm:inline-flex shrink-0">
              <GoalIllustration motif={motif} size={56} />
            </span>
            <div className="min-w-0">
              <p className="font-mono text-[10px] sm:text-xs uppercase tracking-wider tabular-nums">
                <span className="sm:hidden">
                  {draftGoal.startYear}→{draftGoal.targetYear} · {draftGoal.inflationRate}% INF
                </span>
                <span className="hidden sm:inline">
                  {getGoalCategoryLabel(motif)} ·{' '}
                  {resolvedTimeline
                    ? `${formatDateShort(resolvedTimeline.startDate)} → ${formatDateShort(resolvedTimeline.endDate)} · ${resolvedTimeline.durationLabel} (${resolvedTimeline.investmentMonths}M)`
                    : `${draftGoal.targetYear} · ${yearsRemaining}Y`}{' '}
                  · {draftGoal.inflationRate}% INF
                  {draftGoal.type === 'RETIREMENT'
                    ? ` / ${draftGoal.postRetirementInflationRate ?? draftGoal.inflationRate}% POST`
                    : (draftGoal.payoutDurationYears ?? 1) > 1
                      ? ` · ${draftGoal.payoutDurationYears}Y SPEND${spendEndDateLabel ? ` → ${spendEndDateLabel}` : ''}`
                      : ' · 1-TIME'}
                </span>
              </p>
              <h1 className="mt-0.5 sm:mt-1 poster-display text-2xl sm:text-5xl uppercase leading-none flex flex-wrap items-center gap-2">
                <span>{draftGoal.name}</span>
                {draftGoal.lifecycleStatus && draftGoal.lifecycleStatus !== 'ACTIVE' && (
                  <span className="font-mono text-[10px] sm:text-xs font-extrabold uppercase px-2 py-0.5 border-2 border-[var(--ink)] bg-[var(--yellow)] text-[var(--ink)] tracking-normal">
                    {draftGoal.lifecycleStatus}
                  </span>
                )}
                {draftGoal.type === 'CUSTOM' &&
                  draftGoal.fundingStrategy &&
                  draftGoal.fundingStrategy !== 'FULL_FUNDING' && (
                    <span className="font-mono text-[10px] sm:text-xs font-extrabold uppercase px-2 py-0.5 border-2 border-[var(--ink)] bg-[var(--mint)] text-[var(--ink)] tracking-normal">
                      {draftGoal.fundingStrategy.replace('_', ' ')}
                    </span>
                  )}
              </h1>
              {/* On hero: ALWAYS ink with ▲ / ● / ▼ */}
              <p className="mt-1 sm:mt-2 font-mono text-[10px] sm:text-sm font-medium uppercase text-[var(--ink)]">
                {status === 'NEEDS_ATTENTION' ? '▼' : status === 'AHEAD' ? '▲' : '●'} {statusLabel}
                {' · '}
                {surplusOrShortfall >= 0 ? '▲' : '▼'}{' '}
                {formatINR(surplusOrShortfall, currencyFormat, { signed: true })}
                {projection.depletionYear !== null ? ` · DEPLETES ${projection.depletionYear}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-4 shrink-0 pt-2 sm:pt-0 border-t-2 sm:border-t-0 border-[var(--ink)]/25">
            <span className="sm:hidden shrink-0">
              <CompactProgressRing percent={completionPercent} status={status} size={44} />
            </span>
            <span className="hidden sm:inline-flex shrink-0">
              <CompactProgressRing percent={completionPercent} status={status} size={60} />
            </span>
            <div>
              <span className="block font-mono text-[10px] sm:text-[11px] uppercase">TARGET CORPUS</span>
              <span
                className="poster-display text-2xl sm:text-5xl leading-none tabular-nums"
                style={{ ['--hero-fit' as string]: heroFit }}
              >
                {heroTargetText}
              </span>
            </div>
          </div>
        </div>

        {/* 4 Key Stats with 3px Top Ink Rules */}
        <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-5">
          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">CURRENT VALUE</span>
              <span className="poster-stat-value">{formatINR(currentValue, currencyFormat)}</span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              NET INVESTED {formatINR(netInvested, currencyFormat)}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">
                {projection.sipContinuesDuringDrawdown
                  ? `AT ${draftGoal.targetYear} (+4Y SIP)`
                  : `PROJECTED (${draftGoal.targetYear})`}
              </span>
              <span className="poster-stat-value">
                {formatINR(projection.projectedCorpusAtTarget, currencyFormat)}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              {projectedCoverage.toFixed(0)}% COVERAGE
              {projection.sipContinuesDuringDrawdown &&
              effectiveCoverage.drawdownSipNominalTotal > 0
                ? ` · +${formatINR(effectiveCoverage.drawdownSipNominalTotal, currencyFormat)} SPEND SIP`
                : ''}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">
                {draftGoal.type === 'RETIREMENT'
                  ? '1ST-YR EXPENSE'
                  : (draftGoal.payoutDurationYears ?? 1) > 1 && firstDrawdown
                    ? 'YR 1 WITHDRAWAL'
                    : 'EXISTING FV'}
              </span>
              <span className="poster-stat-value">
                {draftGoal.type === 'RETIREMENT'
                  ? formatINR(projection.firstYearRetirementExpense, currencyFormat)
                  : (draftGoal.payoutDurationYears ?? 1) > 1 && firstDrawdown
                    ? formatINR(firstDrawdown.inflatedTargetNeed, currencyFormat)
                    : formatINR(projection.existingCorpusFutureValue, currencyFormat)}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums">
              {draftGoal.type === 'RETIREMENT'
                ? `REAL RET ${projection.postRetirementRealReturn >= 0 ? '+' : ''}${projection.postRetirementRealReturn.toFixed(2)}%`
                : (draftGoal.payoutDurationYears ?? 1) > 1 && drawdownRows.length > 0
                  ? `${draftGoal.payoutDurationYears}Y OUTFLOW ${formatINR(totalDrawdownOutflow, currencyFormat)}`
                  : `NET GAP ${formatINR(projection.netCorpusGap, currencyFormat)}`}
            </p>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs uppercase">
                {isCompletedCustomSavings
                  ? 'COMPLETED SAVINGS SIP'
                  : `MONTHLY SIP${draftGoal.sipControl?.status === 'PAUSED' ? ' (PAUSED)' : ''}`}
              </span>
              <span className="poster-stat-value">{formatINR(currentMonthlySip, currencyFormat)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 flex-wrap">
              <span className="font-mono text-xs tabular-nums">
                DAY {draftGoal.sipControl?.sipDayOfMonth ?? 5} · MIN{' '}
                {formatINR(
                  sipTargetSolver?.recommendedMonthlySip ??
                    currentRow?.minMonthlySipRequired ??
                    projection.minStartingMonthlySipRequired,
                  'FULL'
                )}
                {(draftGoal.sipControl?.skippedMonths?.length ?? 0) > 0
                  ? ` · ${draftGoal.sipControl!.skippedMonths.length} SKIPPED`
                  : ''}
              </span>
              <div className="flex items-center gap-1.5">
                {sipTargetSolver &&
                  Math.abs(currentMonthlySip - sipTargetSolver.recommendedMonthlySip) >= 50 && (
                    <button
                      type="button"
                      onClick={() => alignGoalSipToTargetWithStepUp(draftGoal, undefined, true)}
                      className="px-2.5 py-1 bg-[var(--lime)] border-2 border-[var(--ink)] text-[11px] font-extrabold uppercase whitespace-nowrap"
                    >
                      ALIGN SIP
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setSipModalOpen(true)}
                  className="px-2.5 py-1 bg-[var(--paper)] hover:bg-[var(--lime)] border-2 border-[var(--ink)] text-[11px] font-extrabold uppercase whitespace-nowrap"
                >
                  EDIT SIP
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FOCUSED SECTION TABS (reduces vertical scroll without removing any feature) */}
      <div
        role="tablist"
        aria-label="Goal planner sections"
        className="bg-[var(--ink)] text-[var(--paper)] border-b-[3px] border-[var(--ink)] px-3 sm:px-8 py-2 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar"
      >
        {(
          [
            { id: 'summary', label: 'SUMMARY' },
            { id: 'funds', label: `FUNDS & SIPS${sipAlignment ? ` (${sipAlignment.fundHoldings.length})` : ''}` },
            { id: 'glide', label: 'GLIDE PATH' },
            { id: 'yearly', label: 'YEARLY PLAN' },
          ] as const
        ).map((tab) => {
          const active = activeSectionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSectionTab(tab.id)}
              className={`min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 font-mono text-[11px] sm:text-xs font-extrabold uppercase whitespace-nowrap shrink-0 border-2 transition-colors ${
                active
                  ? 'bg-[var(--lime)] text-[var(--ink)] border-[var(--lime)]'
                  : 'border-[var(--paper)]/45 text-[var(--paper)] hover:border-[var(--lime)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* BAND 2: WEALTH CURVE CHART (INK) */}
      {activeSectionTab === 'summary' && (
      <>
      <section className="on-ink poster-band bg-[var(--ink)] text-[var(--paper)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-4 mb-3 sm:mb-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="poster-section-title text-[var(--paper)]">WEALTH CURVE</h2>
            {prePlanHistory.points.length > 0 && prePlanHistory.earliestTxDate && (
              <span className="font-mono text-[10px] sm:text-xs uppercase px-2 py-0.5 border-2 border-[var(--lime)] text-[var(--lime)] tabular-nums">
                SIP FROM {formatDateShort(prePlanHistory.earliestTxDate)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0 sm:flex-wrap">
            {(
              [
                { id: 'PORTFOLIO', label: 'CORPUS' },
                { id: 'TARGET_VS_PROJECTED', label: 'VS TARGET' },
                { id: 'EQUITY_VS_DEBT', label: 'EQ/DEBT' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setChartMode(mode.id)}
                className={`min-h-[36px] sm:min-h-[44px] px-2.5 sm:px-3.5 text-[10px] sm:text-xs font-extrabold uppercase border-2 transition-colors whitespace-nowrap shrink-0 ${
                  chartMode === mode.id
                    ? 'bg-[var(--lime)] text-[var(--ink)] border-[var(--lime)]'
                    : 'bg-[var(--ink)] text-[var(--paper)] border-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]'
                }`}
              >
                {mode.label}
              </button>
            ))}

            {originalProjection && (
              <button
                type="button"
                onClick={() => setShowOriginalOverlay((v) => !v)}
                className={`min-h-[36px] sm:min-h-[44px] inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 text-[10px] sm:text-xs font-extrabold uppercase border-2 transition-colors whitespace-nowrap shrink-0 ${
                  showOriginalOverlay
                    ? 'bg-[var(--lilac)] text-[var(--ink)] border-[var(--lilac)]'
                    : 'bg-[var(--ink)] text-[var(--paper)] border-[var(--paper)] hover:border-[var(--lime)]'
                }`}
              >
                <History className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                ORIG
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowSimulator((v) => !v)}
              className={`min-h-[36px] sm:min-h-[44px] inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 text-[10px] sm:text-xs font-extrabold uppercase border-2 transition-colors whitespace-nowrap shrink-0 ${
                showSimulator
                  ? 'bg-[var(--yellow)] text-[var(--ink)] border-[var(--yellow)]'
                  : 'bg-[var(--ink)] text-[var(--paper)] border-[var(--paper)] hover:border-[var(--lime)]'
              }`}
            >
              <Sliders className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              WHAT-IF
            </button>
          </div>
        </div>

        <div className="h-[195px] sm:h-[340px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartMode === 'PORTFOLIO' ? (
              <LineChart data={journeyChartData} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 12, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 12, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                  width={72}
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
                <ReferenceLine
                  x={String(draftGoal.targetYear)}
                  stroke="#FFD23F"
                  strokeDasharray="4 4"
                  label={{
                    value: `GOAL ${draftGoal.targetYear}`,
                    fill: '#FFD23F',
                    fontSize: 11,
                    position: 'insideTopRight',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="projectedCorpus"
                  name="Projected Portfolio"
                  stroke="#D7FF3E"
                  strokeWidth={4}
                  dot={false}
                />
              </LineChart>
            ) : chartMode === 'TARGET_VS_PROJECTED' ? (
              <LineChart data={journeyChartData} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 12, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 12, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                  width={72}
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
                  wrapperStyle={{ fontSize: '12px', fontFamily: 'DM Mono, monospace', color: '#F1F1EA' }}
                />
                <ReferenceLine
                  x={String(draftGoal.targetYear)}
                  stroke="#FFD23F"
                  strokeDasharray="4 4"
                  label={{ value: `${draftGoal.targetYear}`, fill: '#FFD23F', fontSize: 11 }}
                />
                <Line
                  type="monotone"
                  dataKey="projectedCorpus"
                  name="Current Projected Corpus"
                  stroke="#D7FF3E"
                  strokeWidth={4}
                  dot={false}
                />
                {showOriginalOverlay && originalProjection && (
                  <Line
                    type="monotone"
                    dataKey="originalCorpus"
                    name="Original Baseline Plan"
                    stroke="#C9B6FF"
                    strokeWidth={2.5}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="targetTrajectory"
                  name="Min Corpus Required"
                  stroke="#F1F1EA"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
                />
              </LineChart>
            ) : (
              <AreaChart data={journeyChartData} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 12, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 1 })}
                  tick={{ fontSize: 12, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                  width={72}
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
                  wrapperStyle={{ fontSize: '12px', fontFamily: 'DM Mono, monospace', color: '#F1F1EA' }}
                />
                <Area
                  type="monotone"
                  dataKey="equityCorpus"
                  stackId="1"
                  name="Expected Equity"
                  stroke="#FF5A1F"
                  fill="#FF5A1F"
                  fillOpacity={0.75}
                />
                <Area
                  type="monotone"
                  dataKey="debtCorpus"
                  stackId="1"
                  name="Expected Debt"
                  stroke="#C9B6FF"
                  fill="#C9B6FF"
                  fillOpacity={0.75}
                />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </div>
      </section>

      {hasMultiYearSpend && (
        <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
          <div className="mb-5">
            <h2 className="poster-section-title">
              {draftGoal.type === 'RETIREMENT'
                ? 'RETIREMENT OUTFLOW & ALLOCATION'
                : `${draftGoal.payoutDurationYears ?? drawdownRows.length}-YEAR WITHDRAWAL & SPEND SCHEDULE`}
            </h2>
            <p className="mt-1 font-mono text-xs uppercase tabular-nums">
              {draftGoal.type === 'RETIREMENT'
                ? 'SIP inflow stops at retirement · Inflation-adjusted spending and projected balance'
                : projection.sipContinuesDuringDrawdown
                  ? `SIP continues through ${spendEndDateLabel || lastDrawdown?.year} · Ongoing SIPs & annual withdrawals across ${drawdownRows.length} years`
                  : `SIP ends ${resolvedTimeline ? formatDateShort(resolvedTimeline.endDate) : draftGoal.targetYear} · Annual withdrawals deducted across ${drawdownRows.length} years${spendEndDateLabel ? ` through ${spendEndDateLabel}` : ''}`}
            </p>
          </div>

          {firstDrawdown && lastDrawdown ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">
                    {draftGoal.type === 'RETIREMENT'
                      ? 'CORPUS AT RETIREMENT'
                      : `CORPUS AFTER ${draftGoal.targetYear}`}
                  </p>
                  <p className="mt-1 poster-display text-xl tabular-nums">
                    {formatINR(firstDrawdown.openingCorpus, currencyFormat)}
                  </p>
                </div>
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">
                    {draftGoal.type === 'RETIREMENT' ? 'FIRST-YEAR OUTFLOW' : 'YEAR 1 WITHDRAWAL'}
                  </p>
                  <p className="mt-1 poster-display text-xl tabular-nums">
                    {formatINR(firstDrawdown.inflatedTargetNeed, currencyFormat)}
                  </p>
                </div>
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">
                    {draftGoal.type === 'RETIREMENT' ? 'RETIREMENT START MIX' : 'PAYOUT ALLOCATION'}
                  </p>
                  <p className="mt-1 poster-display text-xl tabular-nums">
                    {firstDrawdown.targetEquityPercent}% EQ / {firstDrawdown.targetDebtPercent}% DEBT
                  </p>
                </div>
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">PROJECTED RUNWAY</p>
                  <p className="mt-1 poster-display text-xl tabular-nums">
                    {depletionRow
                      ? `DEPLETES ${depletionRow.year}`
                      : `FUNDED THROUGH ${lastDrawdown.year}`}
                  </p>
                </div>
              </div>

              <div className="h-[280px] sm:h-[340px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={drawdownChartData}
                    margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="year"
                      tick={{ fontSize: 11, fill: '#2A2A27', fontFamily: 'DM Mono, monospace' }}
                      axisLine={{ stroke: '#2A2A27', strokeWidth: 2 }}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="balance"
                      tickFormatter={(value) =>
                        formatINR(Number(value), 'COMPACT', { decimals: 1 })
                      }
                      tick={{ fontSize: 11, fill: '#2A2A27', fontFamily: 'DM Mono, monospace' }}
                      axisLine={{ stroke: '#2A2A27', strokeWidth: 2 }}
                      tickLine={false}
                      width={72}
                    />
                    <YAxis
                      yAxisId="outflow"
                      orientation="right"
                      tickFormatter={(value) =>
                        formatINR(Number(value), 'COMPACT', { decimals: 1 })
                      }
                      tick={{ fontSize: 11, fill: '#2A2A27', fontFamily: 'DM Mono, monospace' }}
                      axisLine={{ stroke: '#2A2A27', strokeWidth: 2 }}
                      tickLine={false}
                      width={72}
                    />
                    <Tooltip
                      formatter={(value, name) => [
                        formatINR(Number(value ?? 0), currencyFormat),
                        name,
                      ]}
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
                      wrapperStyle={{
                        fontSize: '11px',
                        fontFamily: 'DM Mono, monospace',
                        color: '#2A2A27',
                      }}
                    />
                    <Area
                      yAxisId="balance"
                      type="monotone"
                      dataKey="equityCorpus"
                      stackId="balance"
                      name="Projected equity balance"
                      stroke="#FF5A1F"
                      fill="#FF5A1F"
                      fillOpacity={0.75}
                    />
                    <Area
                      yAxisId="balance"
                      type="monotone"
                      dataKey="debtCorpus"
                      stackId="balance"
                      name="Projected debt balance"
                      stroke="#C9B6FF"
                      fill="#C9B6FF"
                      fillOpacity={0.75}
                    />
                    <Bar
                      yAxisId="outflow"
                      dataKey="annualOutflow"
                      name={
                        draftGoal.type === 'RETIREMENT'
                          ? 'Annual retirement outflow'
                          : 'Annual withdrawal'
                      }
                      fill="#D7FF3E"
                      stroke="#2A2A27"
                      barSize={14}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              {draftGoal.type !== 'RETIREMENT' && drawdownRows.length <= 12 && (
                <div className="mt-6 overflow-x-auto border-[3px] border-[var(--ink)] bg-[var(--paper)]">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums min-w-[680px]">
                    <thead className="bg-[var(--yellow)] border-b-[3px] border-[var(--ink)] uppercase">
                      <tr>
                        <th className="py-2.5 px-3">SPEND YEAR</th>
                        <th className="py-2.5 px-3 text-right">OPENING BALANCE</th>
                        {projection.sipContinuesDuringDrawdown && (
                          <th className="py-2.5 px-3 text-right">SIP INFLOW (+)</th>
                        )}
                        <th className="py-2.5 px-3 text-right">WITHDRAWAL (–)</th>
                        <th className="py-2.5 px-3 text-right">PAYOUT RETURN</th>
                        <th className="py-2.5 px-3 text-right">REMAINING BALANCE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drawdownRows.map((row, idx) => {
                        const isFinal = idx === drawdownRows.length - 1;
                        const hasShortfall = isFinal
                          ? row.projectedCorpus < -Math.max(500, row.inflatedTargetNeed * 0.005)
                          : row.projectedCorpus <= 0;
                        return (
                          <tr key={row.year} className="border-b-2 border-[var(--ink)]">
                            <td className="py-2 px-3 font-extrabold whitespace-nowrap">
                              YR {idx + 1} · {row.periodLabel ?? row.year}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {formatINR(row.openingCorpus, currencyFormat)}
                            </td>
                            {projection.sipContinuesDuringDrawdown && (
                              <td className="py-2 px-3 text-right font-extrabold text-[var(--gain)] whitespace-nowrap">
                                + {formatINR(row.plannedYearlySip, currencyFormat)}
                              </td>
                            )}
                            <td className="py-2 px-3 text-right font-extrabold text-[var(--loss)] whitespace-nowrap">
                              – {formatINR(row.inflatedTargetNeed, currencyFormat)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {row.blendedReturnPercent.toFixed(1)}% ({row.targetDebtPercent}% DEBT)
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-extrabold whitespace-nowrap ${
                                hasShortfall ? 'text-[var(--loss)]' : 'text-[var(--ink)]'
                              }`}
                            >
                              {formatINR(
                                hasShortfall ? row.projectedCorpus : Math.max(0, row.projectedCorpus),
                                currencyFormat,
                                { signed: hasShortfall }
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-[var(--ink)] text-[var(--lime)] font-extrabold">
                        <td className="py-2.5 px-3">TOTAL SPEND ({drawdownRows.length} YRS)</td>
                        <td className="py-2.5 px-3 text-right">
                          {formatINR(firstDrawdown.openingCorpus, currencyFormat)}
                        </td>
                        {projection.sipContinuesDuringDrawdown && (
                          <td className="py-2.5 px-3 text-right">
                            + {formatINR(effectiveCoverage.drawdownSipNominalTotal, currencyFormat)}
                          </td>
                        )}
                        <td className="py-2.5 px-3 text-right">
                          – {formatINR(totalDrawdownOutflow, currencyFormat)}
                        </td>
                        <td className="py-2.5 px-3 text-right">0E / 100D</td>
                        <td className="py-2.5 px-3 text-right">
                          {formatINR(Math.max(0, lastDrawdown.projectedCorpus), currencyFormat)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-3 font-mono text-[11px] uppercase leading-relaxed">
                {projection.sipContinuesDuringDrawdown
                  ? 'Monthly SIPs continue flowing in during each withdrawal year while that year’s education withdrawal is deducted, and the remaining balance compounds at that year’s return.'
                  : 'Each annual withdrawal is deducted at the start of the payout year, and the remaining corpus earns that year’s blended debt-heavy return.'}
              </p>
            </>
          ) : (
            <p className="font-mono text-xs uppercase">
              Withdrawal projection is not available for this goal timeline.
            </p>
          )}
        </section>
      )}

      {/* LIVE WHAT-IF SIMULATOR BAND (PAPER) */}
      {showSimulator && (
        <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <h2 className="poster-section-title">WHAT-IF SIMULATOR</h2>

            {draftGoal.type !== 'RETIREMENT' ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((yrs) => (
                  <button
                    key={yrs}
                    type="button"
                    onClick={() => handlePayoutDurationChange(yrs)}
                    className={`min-h-[44px] px-3.5 text-xs font-extrabold uppercase border-2 border-[var(--ink)] transition-colors ${
                      (draftGoal.payoutDurationYears ?? 1) === yrs
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                    }`}
                  >
                    {yrs === 1 ? '1-TIME' : `${yrs}Y SPEND`}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 font-mono text-xs uppercase">
                <label htmlFor="post-ret-inf">POST-RET INFLATION</label>
                <input
                  id="post-ret-inf"
                  type="number"
                  min={3}
                  max={10}
                  step={0.5}
                  value={draftGoal.postRetirementInflationRate ?? draftGoal.inflationRate}
                  onChange={(e) =>
                    patchDraft({ postRetirementInflationRate: Number(e.target.value) || 6 })
                  }
                  className="poster-input w-20 px-2.5 py-1 text-right font-mono text-sm"
                />
                <span>%</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-6">
            <div>
              <div className="flex justify-between font-mono text-xs uppercase mb-2">
                <span>SIP / MO</span>
                <strong className="tabular-nums">{formatINR(draftGoal.initialMonthlySip, 'FULL')}</strong>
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
              <div className="flex justify-between font-mono text-xs uppercase mb-2">
                <span>STEP-UP</span>
                <strong className="tabular-nums">{primaryStepUp}%</strong>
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
              <div className="flex justify-between font-mono text-xs uppercase mb-2">
                <span>EQUITY RET</span>
                <strong className="tabular-nums">{draftGoal.equityReturnAssumption.toFixed(1)}%</strong>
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
              <div className="flex justify-between font-mono text-xs uppercase mb-2">
                <span>INFLATION</span>
                <strong className="tabular-nums">{draftGoal.inflationRate.toFixed(1)}%</strong>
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
              <div className="flex justify-between font-mono text-xs uppercase mb-2">
                <span>{resolvedTimeline?.isTimelineAnchored ? 'END YEAR' : 'TARGET YR'}</span>
                <strong className="tabular-nums">
                  {resolvedTimeline
                    ? `${draftGoal.targetYear} (${resolvedTimeline.durationLabel})`
                    : draftGoal.targetYear}
                </strong>
              </div>
              <input
                type="range"
                min={resolvedTimeline?.isTimelineAnchored ? draftGoal.startYear : draftGoal.startYear + 1}
                max={draftGoal.startYear + 35}
                step={1}
                value={Math.min(draftGoal.startYear + 35, draftGoal.targetYear)}
                onChange={(e) => handleTargetYearSlider(Number(e.target.value))}
                className="w-full wealth-slider"
              />
            </div>
          </div>
        </section>
      )}
      </>
      )}

      {/* BAND 3: EQUITY-TO-DEBT GLIDE PATH (PAPER + INK CHART + MINT EDITOR) */}
      {activeSectionTab === 'glide' && (
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="poster-section-title">GLIDE PATH</h2>
            <p className="mt-1 font-mono text-xs uppercase tabular-nums">
              {firstEntry?.year}: {firstEntry?.equityPercent ?? 0}E/{firstEntry?.debtPercent ?? 100}D →{' '}
              {midEntry?.year}: {midEntry?.equityPercent ?? 0}E/{midEntry?.debtPercent ?? 100}D →{' '}
              {targetEntry?.year}: {targetEntry?.equityPercent ?? 0}E/{targetEntry?.debtPercent ?? 100}D
            </p>
          </div>
          <button
            type="button"
            disabled={saving || saveLocked}
            onClick={async () => {
              if (showGlideEditor && hasUnsavedChanges) {
                await handleSaveGoal();
              }
              setShowGlideEditor((v) => !v);
            }}
            className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap"
          >
            <Layers className="w-4 h-4" />
            {showGlideEditor ? (hasUnsavedChanges ? 'SAVE & HIDE' : 'HIDE EDITOR') : 'EDIT BLOCKS'}
            {showGlideEditor ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        {/* Glide Chart on Ink Canvas */}
        <div className="on-ink bg-[var(--ink)] border-[3px] border-[var(--ink)] p-4">
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={journeyChartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                  axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(v) => `${v}%`}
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
                  wrapperStyle={{ fontSize: '12px', fontFamily: 'DM Mono, monospace', color: '#F1F1EA' }}
                />
                <Area
                  type="stepAfter"
                  dataKey="equityPercent"
                  stackId="1"
                  name="Target Equity %"
                  stroke="#FF5A1F"
                  fill="#FF5A1F"
                  fillOpacity={0.88}
                />
                <Area
                  type="stepAfter"
                  dataKey="debtPercent"
                  stackId="1"
                  name="Target Debt %"
                  stroke="#C9B6FF"
                  fill="#C9B6FF"
                  fillOpacity={0.88}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Expandable Glide Editor */}
        {showGlideEditor && (
          <div className="mt-5 p-4 sm:p-5 bg-[var(--mint)] border-[3px] border-[var(--ink)] space-y-4">
            {/* SIP Auto-Alignment Strip for Ratio Adjustments */}
            <div className="p-3 bg-[var(--yellow)] border-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
              <div className="space-y-1">
                <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold uppercase">
                  <input
                    type="checkbox"
                    checked={autoAlignSipOnRatioChange}
                    onChange={(e) => setAutoAlignSipOnRatioChange(e.target.checked)}
                    className="w-4 h-4 accent-[var(--ink)]"
                  />
                  AUTO-ALIGN SIP FOR TARGET CORPUS ON EQ / DEBT CHANGE
                </label>
                <div className="text-[11px] uppercase tabular-nums">
                  TARGET: <strong>{formatINR(targetCorpus, currencyFormat)}</strong> · STEP-UP:{' '}
                  <strong>
                    {draftGoal.stepUpSchedule.length > 0
                      ? draftGoal.stepUpSchedule
                          .map((t) => `${t.stepUpPercent}% (${t.fromYear}–${t.toYear})`)
                          .join(', ')
                      : '0%'}
                  </strong>{' '}
                  {sipTargetSolver && (
                    <>
                      · REQUIRED SIP:{' '}
                      <strong>{formatINR(sipTargetSolver.recommendedMonthlySip, 'FULL')}/MO</strong>
                    </>
                  )}
                </div>
              </div>
              {sipTargetSolver &&
                Math.abs(currentMonthlySip - sipTargetSolver.recommendedMonthlySip) >= 50 && (
                  <button
                    type="button"
                    onClick={() => alignGoalSipToTargetWithStepUp(draftGoal, undefined, true)}
                    className="poster-btn-ink px-3.5 text-xs uppercase whitespace-nowrap"
                  >
                    ALIGN SIP TO {formatINR(sipTargetSolver.recommendedMonthlySip, 'FULL')}/MO
                  </button>
                )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGlideEditMode('BLOCKS')}
                  className={`min-h-[44px] px-3.5 text-xs font-extrabold uppercase border-2 border-[var(--ink)] ${
                    glideEditMode === 'BLOCKS'
                      ? 'bg-[var(--ink)] text-[var(--lime)]'
                      : 'bg-[var(--paper)] text-[var(--ink)]'
                  }`}
                >
                  PHASE BLOCKS ({allocationBlocks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setGlideEditMode('YEARLY')}
                  className={`min-h-[44px] px-3.5 text-xs font-extrabold uppercase border-2 border-[var(--ink)] ${
                    glideEditMode === 'YEARLY'
                      ? 'bg-[var(--ink)] text-[var(--lime)]'
                      : 'bg-[var(--paper)] text-[var(--ink)]'
                  }`}
                >
                  INDIVIDUAL YEARS ({draftGoal.glidePath.length})
                </button>
              </div>

              <button
                type="button"
                onClick={handleRegenerateGlidePath}
                className="poster-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                AUTO-GENERATE DEFAULT
              </button>
            </div>

            {glideEditMode === 'BLOCKS' ? (
              <div className="overflow-x-auto border-t-[3px] border-[var(--ink)]">
                <table className="w-full text-left border-collapse text-xs min-w-[540px]">
                  <thead>
                    <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                      <th className="py-2.5 pr-3">YEAR RANGE</th>
                      <th className="py-2.5 px-3 text-right">EQUITY %</th>
                      <th className="py-2.5 px-3 text-right">DEBT %</th>
                      <th className="py-2.5 px-3 text-right">EQ RET %</th>
                      <th className="py-2.5 px-3 text-right">DEBT RET %</th>
                      <th className="py-2.5 pl-3 text-right">PORTFOLIO %</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums">
                    {allocationBlocks.map((b, idx) => {
                      const debtPct = 100 - b.equityPercent;
                      const blended = computeBlendedReturn(
                        b.equityPercent,
                        debtPct,
                        b.equityReturnPercent,
                        b.debtReturnPercent
                      );
                      return (
                        <tr
                          key={`${b.fromYear}-${b.toYear}-${idx}`}
                          className="border-b-2 border-[var(--ink)]"
                        >
                          <td className="py-2 pr-3 font-extrabold whitespace-nowrap">
                            {b.fromYear} – {b.toYear}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={5}
                              value={b.equityPercent}
                              onChange={(e) =>
                                updateAllocationBlock(idx, {
                                  equityPercent: Math.max(
                                    0,
                                    Math.min(100, Number(e.target.value) || 0)
                                  ),
                                })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">{debtPct}%</td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              step={0.5}
                              value={b.equityReturnPercent}
                              onChange={(e) =>
                                updateAllocationBlock(idx, {
                                  equityReturnPercent: Number(e.target.value) || 0,
                                })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              step={0.25}
                              value={b.debtReturnPercent}
                              onChange={(e) =>
                                updateAllocationBlock(idx, {
                                  debtReturnPercent: Number(e.target.value) || 0,
                                })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 pl-3 text-right font-extrabold text-[var(--gain)]">
                            {blended.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-80 border-t-[3px] border-[var(--ink)]">
                <table className="w-full text-left border-collapse text-xs min-w-[640px]">
                  <thead className="sticky top-0 bg-[var(--mint)] z-10">
                    <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                      <th className="py-2.5 pr-3">YEAR</th>
                      <th className="py-2.5 px-3 text-right">EQUITY %</th>
                      <th className="py-2.5 px-3 text-right">DEBT %</th>
                      <th className="py-2.5 px-3 text-right">EQ RET %</th>
                      <th className="py-2.5 px-3 text-right">DEBT RET %</th>
                      <th className="py-2.5 px-3 text-right">PORT %</th>
                      <th className="py-2.5 pl-3 text-right">SIP OVERRIDE (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums">
                    {draftGoal.glidePath.map((entry) => {
                      const blended = computeBlendedReturn(
                        entry.equityPercent,
                        entry.debtPercent,
                        entry.equityReturnPercent,
                        entry.debtReturnPercent
                      );
                      return (
                        <tr key={entry.year} className="border-b-2 border-[var(--ink)]">
                          <td className="py-2 pr-3 font-extrabold whitespace-nowrap">
                            {entry.year}
                            {entry.age !== undefined ? ` (AGE ${entry.age})` : ''}
                          </td>
                          <td className="py-2 px-3 text-right">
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
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">{entry.debtPercent}%</td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              step="0.5"
                              value={entry.equityReturnPercent}
                              onChange={(e) =>
                                updateGlideRowByYear(entry.year, {
                                  equityReturnPercent: Number(e.target.value),
                                })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              step="0.25"
                              value={entry.debtReturnPercent}
                              onChange={(e) =>
                                updateGlideRowByYear(entry.year, {
                                  debtReturnPercent: Number(e.target.value),
                                })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-extrabold text-[var(--gain)]">
                            {blended.toFixed(1)}%
                          </td>
                          <td className="py-2 pl-3 text-right">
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
                              className="w-24 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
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
      )}

      {/* BAND 4: SPLIT — SIP PLAN (LILAC) BESIDE REBALANCE (YELLOW) */}
      {activeSectionTab === 'summary' && (
      <section className="w-full grid grid-cols-1 xl:grid-cols-2 border-b-[3px] border-[var(--ink)]">
        {/* Left: SIP PLAN (LILAC) */}
        <div className="bg-[var(--lilac)] text-[var(--ink)] px-4 py-5 sm:px-8 sm:py-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="poster-section-title">SIP PLAN</h2>
            <button
              type="button"
              disabled={saving || saveLocked}
              onClick={async () => {
                if (showStepUpEditor && hasUnsavedChanges) {
                  await handleSaveGoal();
                }
                setShowStepUpEditor((v) => !v);
              }}
              className="poster-btn-secondary px-4 text-xs uppercase"
            >
              {showStepUpEditor
                ? saving || saveLocked
                  ? 'SAVING...'
                  : hasUnsavedChanges
                    ? 'SAVE & DONE'
                    : 'DONE'
                : 'EDIT PARAMS'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">CURRENT SIP</span>
              <span className="poster-stat-value block mt-1">
                {formatINR(currentMonthlySip, currencyFormat)}
              </span>
            </div>
            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">
                {nextRow ? `NEXT (${nextRow.periodLabel ?? nextRow.year}) +${nextYearStepUpPct}%` : 'FINAL PERIOD'}
              </span>
              <span className="poster-stat-value block mt-1">
                {formatINR(nextYearMonthlySip, currencyFormat)}
              </span>
            </div>
            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">PLANNED INVESTED</span>
              <span className="poster-stat-value block mt-1">
                {formatINR(totalPlannedInvestment, currencyFormat)}
              </span>
            </div>
          </div>

          {draftGoal.type === 'EMERGENCY' && projection.emergencyStatus && (
            <div className="p-4 bg-[var(--paper)] border-[3px] border-[var(--ink)] space-y-3 font-mono text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 uppercase tabular-nums">
                <span className="font-extrabold">
                  {projection.emergencyStatus.isGoalAmountReached
                    ? '● EMERGENCY TARGET REACHED — INFLATION TOP-UP MODE'
                    : 'EMERGENCY RESERVE — BUILDING TO TARGET'}
                </span>
                <span>
                  RET {projection.emergencyStatus.expectedReturnPercent.toFixed(1)}% VS INF{' '}
                  {projection.emergencyStatus.inflationRatePercent.toFixed(1)}%
                </span>
              </div>
              <p className="tabular-nums">
                {projection.emergencyStatus.isGoalAmountReached
                  ? projection.emergencyStatus.returnCoversInflation
                    ? `Your ${formatINR(projection.emergencyStatus.currentOrStartingCorpus, currencyFormat)} reserve grows faster than ${projection.emergencyStatus.inflationRatePercent}% inflation — ₹0 monthly SIP & ₹0 lump sum needed.`
                    : `To match ${projection.emergencyStatus.inflationRatePercent}% inflation this year, add ${formatINR(projection.emergencyStatus.annualInflationTopUp, 'FULL')} as a 1-time lump sum OR run ${formatINR(projection.emergencyStatus.monthlyInflationTopUpSip, 'FULL')}/mo SIP.`
                  : `Target today: ${formatINR(projection.emergencyStatus.targetToday, currencyFormat)} · Held: ${formatINR(projection.emergencyStatus.currentOrStartingCorpus, currencyFormat)}.`}
              </p>
              {projection.emergencyStatus.isGoalAmountReached && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const updated = applySipModificationToGoal(draftGoal, {
                        action: 'MODIFY',
                        newMonthlySip: 0,
                        effectiveDate: draftGoal.startDate ?? `${currentYear}-01-01`,
                        applyForwardYears: true,
                      });
                      setDraftGoal({ ...updated, emergencyTopUpMode: 'ANNUAL_LUMP_SUM' });
                      setHasUnsavedChanges(true);
                      setSaveMessage('Emergency Fund switched to 1-Time Annual Lump Sum mode (₹0 SIP) · Save to commit');
                    }}
                    className={`px-3 py-1.5 border-2 border-[var(--ink)] font-extrabold uppercase ${
                      projection.emergencyStatus.mode === 'ANNUAL_LUMP_SUM'
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--mint)] text-[var(--ink)]'
                    }`}
                  >
                    1-TIME LUMP SUM / YR (₹0 SIP)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSip = projection.emergencyStatus!.monthlyInflationTopUpSip;
                      const updated = applySipModificationToGoal(draftGoal, {
                        action: 'MODIFY',
                        newMonthlySip: nextSip,
                        effectiveDate: draftGoal.startDate ?? `${currentYear}-01-01`,
                        applyForwardYears: true,
                      });
                      setDraftGoal({ ...updated, emergencyTopUpMode: 'AUTO_INFLATION_SIP' });
                      setHasUnsavedChanges(true);
                      setSaveMessage(
                        `Emergency Fund switched to Inflation SIP (${formatINR(nextSip, 'FULL')}/mo) · Save to commit`
                      );
                    }}
                    className={`px-3 py-1.5 border-2 border-[var(--ink)] font-extrabold uppercase ${
                      projection.emergencyStatus.mode === 'AUTO_INFLATION_SIP'
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--mint)] text-[var(--ink)]'
                    }`}
                  >
                    CONTINUE INFLATION SIP ({formatINR(projection.emergencyStatus.monthlyInflationTopUpSip, 'FULL')}/MO)
                  </button>
                  {onAddLumpSum && projection.emergencyStatus.annualInflationTopUp > 0 && (
                    <button
                      type="button"
                      onClick={() => onAddLumpSum(draftGoal._id)}
                      className="poster-btn-primary px-3 py-1.5 text-xs uppercase"
                    >
                      + ADD {formatINR(projection.emergencyStatus.annualInflationTopUp, 'FULL')} LUMP SUM
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {draftGoal.type === 'CUSTOM' && (
            <div className="p-4 bg-[var(--mint)] border-[3px] border-[var(--ink)] font-mono text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold uppercase">
                  {draftGoal.isCompletedSavings
                    ? '● COMPLETED EXISTING SAVINGS GOAL (₹0 MONTHLY SIP)'
                    : 'STORE EXISTING COMPLETED SAVINGS WITHOUT MONTHLY SIP?'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextEnabled = !draftGoal.isCompletedSavings;
                      const updated = applySipModificationToGoal(draftGoal, {
                        action: 'MODIFY',
                        newMonthlySip: nextEnabled ? 0 : Math.max(5000, projection.minStartingMonthlySipRequired),
                        effectiveDate: draftGoal.startDate ?? `${currentYear}-01-01`,
                        applyForwardYears: true,
                      });
                      const nextStarting =
                        nextEnabled && updated.startingCorpus === 0
                          ? updated.baseTargetNeed
                          : updated.startingCorpus;
                      setDraftGoal({
                        ...updated,
                        isCompletedSavings: nextEnabled,
                        startingCorpus: nextStarting,
                        ...(nextEnabled ? { inflationRate: 0 } : {}),
                        stepUpSchedule: updated.stepUpSchedule.map((tier) => ({
                          ...tier,
                          stepUpPercent: nextEnabled ? 0 : tier.stepUpPercent || 5,
                        })),
                      });
                      setHasUnsavedChanges(true);
                      setSaveMessage(
                        nextEnabled
                          ? 'Custom Goal switched to Completed Savings (₹0/mo SIP) · Save to commit'
                          : 'Custom Goal switched back to regular SIP mode · Save to commit'
                      );
                    }}
                    className={`px-3 py-1.5 border-2 border-[var(--ink)] font-extrabold uppercase ${
                      draftGoal.isCompletedSavings
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--lime)] text-[var(--ink)]'
                    }`}
                  >
                    {draftGoal.isCompletedSavings
                      ? '✓ COMPLETED SAVINGS (₹0 SIP)'
                      : 'ENABLE COMPLETED SAVINGS (₹0 SIP)'}
                  </button>
                </div>
              </div>
              <p className="tabular-nums">
                {draftGoal.isCompletedSavings
                  ? `Saved corpus tracked at ${formatINR(Math.max(currentValue, draftGoal.startingCorpus), currencyFormat)} against ${formatINR(draftGoal.baseTargetNeed, currencyFormat)} goal with ₹0 monthly SIP and 0 automated SIPs.`
                  : 'Turn this on if you have already completed saving for this Custom Goal and only want to track the saved corpus without any monthly SIP.'}
              </p>
            </div>
          )}

          {resolvedTimeline && (
            <div className="p-3 bg-[var(--paper)] border-2 border-[var(--ink)] grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-[11px] uppercase tabular-nums">
              <div>
                <span className="block text-[var(--ink)]/70">START DATE</span>
                <strong>{formatDateShort(resolvedTimeline.startDate)}</strong>
              </div>
              <div>
                <span className="block text-[var(--ink)]/70">END DATE</span>
                <strong>{formatDateShort(resolvedTimeline.endDate)}</strong>
              </div>
              <div>
                <span className="block text-[var(--ink)]/70">DURATION / SIPs</span>
                <strong>
                  {resolvedTimeline.durationLabel} ·{' '}
                  {resolvedTimeline.totalSipMonths ?? resolvedTimeline.investmentMonths}M SIPs
                </strong>
              </div>
              <div>
                <span className="block text-[var(--ink)]/70">FIRST SIP DATE</span>
                <strong>{formatDateShort(resolvedTimeline.firstSipDate)}</strong>
              </div>
            </div>
          )}

          {/* Stacked SIP Bar Chart on Ink Frame */}
          <div className="on-ink bg-[var(--ink)] border-[3px] border-[var(--ink)] p-4">
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sipChartData} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="year"
                    tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                    axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatINR(Number(v), 'COMPACT', { decimals: 0 })}
                    tick={{ fontSize: 11, fill: '#F1F1EA', fontFamily: 'DM Mono, monospace' }}
                    axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(v) => `${formatINR(Number(v ?? 0), 'FULL')}/mo`}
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
                  <Bar dataKey="equitySip" stackId="sip" name="Equity SIP" fill="#FF5A1F" />
                  <Bar dataKey="debtSip" stackId="sip" name="Debt SIP" fill="#D7FF3E" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Expandable Goal Params & Tiered Step-Up Editor */}
          {showStepUpEditor && (
            <div className="p-4 bg-[var(--paper)] border-[3px] border-[var(--ink)] space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block font-mono uppercase mb-1">GOAL NAME</label>
                  <input
                    type="text"
                    value={draftGoal.name}
                    onChange={(e) => patchDraft({ name: e.target.value })}
                    className="poster-input w-full px-3 py-1.5 text-sm"
                  />
                </div>
                {resolvedTimeline && (
                  <div className="sm:col-span-2 p-3 border-2 border-[var(--ink)] bg-[var(--yellow)]/35 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-extrabold uppercase">
                        TIMELINE EDITOR (PRESERVES PAST TXNS)
                      </span>
                      <span className="font-mono text-[11px] uppercase tabular-nums">
                        {resolvedTimeline.durationLabel} · {resolvedTimeline.investmentMonths}M
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block font-mono uppercase mb-1">START DATE</label>
                        <input
                          type="date"
                          value={resolvedTimeline.startDate}
                          onChange={(e) => {
                            if (!/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) return;
                            handleTimelineChange({
                              nextStartDate: e.target.value,
                              nextDurationMonths: resolvedTimeline.durationMonths,
                            });
                          }}
                          className="poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-mono uppercase mb-1">DURATION (YRS / MOS)</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="number"
                            aria-label="Edit duration years"
                            min={0}
                            max={45}
                            value={Math.floor(resolvedTimeline.durationMonths / 12)}
                            onChange={(e) => {
                              const yrs = Math.max(0, Math.min(45, Number(e.target.value) || 0));
                              const mos = resolvedTimeline.durationMonths % 12;
                              handleTimelineChange({
                                nextStartDate: resolvedTimeline.startDate,
                                nextDurationMonths: Math.max(1, yrs * 12 + mos),
                              });
                            }}
                            className="poster-input w-full px-2 py-1.5 text-xs font-mono tabular-nums"
                          />
                          <input
                            type="number"
                            aria-label="Edit duration extra months"
                            min={0}
                            max={11}
                            value={resolvedTimeline.durationMonths % 12}
                            onChange={(e) => {
                              const yrs = Math.floor(resolvedTimeline.durationMonths / 12);
                              const mos = Math.max(0, Math.min(11, Number(e.target.value) || 0));
                              handleTimelineChange({
                                nextStartDate: resolvedTimeline.startDate,
                                nextDurationMonths: Math.max(1, yrs * 12 + mos),
                              });
                            }}
                            className="poster-input w-full px-2 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block font-mono uppercase mb-1">END DATE</label>
                        <input
                          type="date"
                          min={resolvedTimeline.startDate}
                          value={resolvedTimeline.endDate}
                          onChange={(e) => {
                            if (
                              !/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) ||
                              e.target.value < resolvedTimeline.startDate
                            ) {
                              return;
                            }
                            const mos = calculateDurationMonthsFromDates(
                              resolvedTimeline.startDate,
                              e.target.value
                            );
                            handleTimelineChange({
                              nextStartDate: resolvedTimeline.startDate,
                              nextDurationMonths: mos,
                              explicitEndDate: e.target.value,
                            });
                          }}
                          className="poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-mono uppercase mb-1">SIP DAY (1–28)</label>
                        <input
                          type="number"
                          min={1}
                          max={28}
                          value={draftGoal.sipControl?.sipDayOfMonth ?? 5}
                          onChange={(e) =>
                            handleTimelineChange({
                              nextStartDate: resolvedTimeline.startDate,
                              nextDurationMonths: resolvedTimeline.durationMonths,
                              explicitEndDate: resolvedTimeline.endDate,
                              nextSipDay: Number(e.target.value) || 5,
                            })
                          }
                          className="poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    {draftGoal.type !== 'RETIREMENT' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ink)]/25 font-mono text-[11px] uppercase">
                        <div className="flex items-center gap-2">
                          <span>SPEND / WITHDRAWAL WINDOW (AFTER END DATE):</span>
                          <select
                            aria-label="Spend duration years"
                            value={draftGoal.payoutDurationYears ?? 1}
                            onChange={(e) => handlePayoutDurationChange(Number(e.target.value) || 1)}
                            className="poster-input px-2 py-1 text-xs font-mono"
                          >
                            {[1, 2, 3, 4, 5, 6, 8, 10].map((y) => (
                              <option key={y} value={y}>
                                {y === 1 ? '1-TIME (NO SPEND)' : `${y} YEARS`}
                              </option>
                            ))}
                          </select>
                        </div>
                        {firstDrawdown && lastDrawdown && (draftGoal.payoutDurationYears ?? 1) > 1 && (
                          <span className="tabular-nums font-extrabold">
                            WITHDRAW:{' '}
                            {firstDrawdown.periodStartDate
                              ? formatDateShort(firstDrawdown.periodStartDate)
                              : firstDrawdown.year}{' '}
                            → {spendEndDateLabel}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <label className="block font-mono uppercase mb-1">
                    {draftGoal.type === 'RETIREMENT' ? 'BASE YEARLY EXPENSE (₹)' : 'BASE COST TODAY (₹)'}
                  </label>
                  <input
                    type="number"
                    value={draftGoal.baseTargetNeed}
                    onChange={(e) => patchDraft({ baseTargetNeed: Number(e.target.value) })}
                    className="poster-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">DEBT RETURN (%)</label>
                  <input
                    type="number"
                    step="0.25"
                    value={draftGoal.debtReturnAssumption}
                    onChange={(e) => handleDebtReturnSlider(Number(e.target.value))}
                    className="poster-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block font-mono uppercase">STARTING CORPUS (₹)</label>
                    {goalSummary &&
                      goalSummary.currentValue > 0 &&
                      Math.abs(draftGoal.startingCorpus - goalSummary.currentValue) >= 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            patchDraft({
                              startingCorpus: Math.round(goalSummary.currentValue),
                              startingEquityCorpus: Math.round(goalSummary.equityValue),
                              startingDebtCorpus: Math.round(goalSummary.debtValue),
                            })
                          }
                          className="font-mono text-[10px] font-extrabold underline uppercase text-[var(--ink)] hover:text-[var(--vermilion)]"
                        >
                          SYNC LIVE ({formatINR(goalSummary.currentValue, 'FULL')})
                        </button>
                      )}
                  </div>
                  <input
                    type="number"
                    value={draftGoal.startingCorpus}
                    onChange={(e) => patchDraft({ startingCorpus: Number(e.target.value) })}
                    className="poster-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">DRIFT ALERT BAND (%)</label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={draftGoal.rebalanceDriftThreshold}
                    onChange={(e) => patchDraft({ rebalanceDriftThreshold: Number(e.target.value) })}
                    className="poster-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">GOAL STATUS</label>
                  <select
                    value={draftGoal.lifecycleStatus ?? 'ACTIVE'}
                    onChange={(e) =>
                      patchDraft({
                        lifecycleStatus: e.target.value as GoalLifecycleStatus,
                      })
                    }
                    className="poster-input w-full px-3 py-1.5 text-sm font-mono uppercase"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="PAUSED">PAUSED</option>
                    <option value="COMPLETED">COMPLETED</option>
                  </select>
                </div>
                {draftGoal.type === 'CUSTOM' && (
                  <>
                    <div>
                      <label className="block font-mono uppercase mb-1">FUNDING STRATEGY</label>
                      <select
                        value={
                          draftGoal.fundingStrategy ??
                          (draftGoal.isCompletedSavings ? 'ALREADY_FUNDED' : 'FULL_FUNDING')
                        }
                        onChange={(e) => {
                          const nextStrategy = e.target.value as FundingStrategy;
                          patchDraft({
                            fundingStrategy: nextStrategy,
                            isCompletedSavings: nextStrategy === 'ALREADY_FUNDED',
                            ...(nextStrategy === 'ALREADY_FUNDED' ? { initialMonthlySip: 0 } : {}),
                          });
                        }}
                        className="poster-input w-full px-3 py-1.5 text-sm font-mono uppercase"
                      >
                        <option value="FULL_FUNDING">FULL FUNDING</option>
                        <option value="DOWN_PAYMENT">DOWN PAYMENT</option>
                        <option value="PARTIAL_FUNDING">PARTIAL FUNDING</option>
                        <option value="ALREADY_FUNDED">ALREADY FUNDED (₹0 SIP)</option>
                        <option value="HYBRID_FUNDING">HYBRID FUNDING</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-mono uppercase mb-1">TOTAL COST (₹)</label>
                      <input
                        type="number"
                        min={0}
                        value={draftGoal.totalEstimatedCost ?? draftGoal.baseTargetNeed}
                        onChange={(e) =>
                          patchDraft({ totalEstimatedCost: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="poster-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-mono uppercase mb-1">EXTERNAL / LOAN (₹)</label>
                      <input
                        type="number"
                        min={0}
                        value={draftGoal.externalFundingAmount ?? 0}
                        onChange={(e) =>
                          patchDraft({
                            externalFundingAmount: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="poster-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-2.5 border-t-2 border-[var(--ink)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-extrabold uppercase">STEP-UP TIERS</span>
                  <div className="flex items-center gap-2">
                    {sipTargetSolver &&
                      Math.abs(currentMonthlySip - sipTargetSolver.recommendedMonthlySip) >= 50 && (
                        <button
                          type="button"
                          onClick={() => alignGoalSipToTargetWithStepUp(draftGoal, 'Step-up applied')}
                          className="poster-btn-ink px-3 text-xs uppercase whitespace-nowrap"
                        >
                          ALIGN SIP ({formatINR(sipTargetSolver.recommendedMonthlySip, 'FULL')})
                        </button>
                      )}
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
                      className="poster-btn-primary inline-flex items-center gap-1 px-3 text-xs uppercase"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      ADD TIER
                    </button>
                  </div>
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
                      className="col-span-4 poster-input px-2.5 py-1.5 font-mono"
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
                      className="col-span-4 poster-input px-2.5 py-1.5 font-mono"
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
                      className="col-span-3 poster-input px-2.5 py-1.5 font-mono"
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
                          aria-label="Remove tier"
                          className="min-h-[44px] min-w-[36px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {goals.length > 1 && (
                <div className="pt-3 border-t-2 border-[var(--ink)] flex items-center justify-between gap-2">
                  <span className="font-mono uppercase">REMOVE THIS GOAL PLAN</span>
                  <button
                    type="button"
                    onClick={handleDeleteGoal}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 border-2 border-[var(--ink)] bg-[var(--vermilion)] text-[var(--ink)] font-extrabold uppercase"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    DELETE GOAL
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: REBALANCE (YELLOW) */}
        <div className="bg-[var(--yellow)] text-[var(--ink)] px-4 py-5 sm:px-8 sm:py-6 border-t-[3px] xl:border-t-0 xl:border-l-[3px] border-[var(--ink)] flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <h2 className="poster-section-title">REBALANCE ({reb.year})</h2>
                {resolvedTimeline && (
                  <p className="font-mono text-[11px] uppercase tabular-nums mt-0.5">
                    {resolvedTimeline.rebalanceDates.length > 0
                      ? `ANNUAL BOUNDARIES: ${resolvedTimeline.rebalanceDates
                          .slice(0, 3)
                          .map((d) => formatDateShort(d))
                          .join(', ')}${resolvedTimeline.rebalanceDates.length > 3 ? '…' : ''}`
                      : `GOAL END: ${formatDateShort(resolvedTimeline.endDate)}`}
                  </p>
                )}
              </div>
              <span
                className={`font-mono text-sm font-medium uppercase ${
                  reb.driftAlert ? 'text-[var(--loss)]' : 'text-[var(--gain)]'
                }`}
              >
                {reb.driftAlert ? `▼ ${reb.driftPercent.toFixed(1)}% DRIFT` : '▲ ALIGNED'}
              </span>
            </div>

            {/* Target & Actual Horizontal Strips */}
            <div className="space-y-4">
              <div>
                <div className="flex justify-between font-mono text-xs uppercase mb-1.5 tabular-nums">
                  <span>TARGET MIX</span>
                  <strong>
                    {reb.targetEquityPercent}% EQ / {reb.targetDebtPercent}% DT
                  </strong>
                </div>
                <div className="h-9 w-full border-[3px] border-[var(--ink)] flex">
                  {reb.targetEquityPercent > 0 && (
                    <div
                      className="h-full bg-[var(--vermilion)] flex items-center px-2 font-mono text-xs font-medium overflow-hidden"
                      style={{ width: `${reb.targetEquityPercent}%` }}
                    >
                      {reb.targetEquityPercent >= 18 ? `${reb.targetEquityPercent}% EQ` : ''}
                    </div>
                  )}
                  {reb.targetDebtPercent > 0 && (
                    <div
                      className={`h-full bg-[var(--lilac)] flex items-center justify-end px-2 font-mono text-xs font-medium overflow-hidden ${
                        reb.targetEquityPercent > 0 ? 'border-l-[3px] border-[var(--ink)]' : ''
                      }`}
                      style={{ width: `${reb.targetDebtPercent}%` }}
                    >
                      {reb.targetDebtPercent >= 18 ? `${reb.targetDebtPercent}% DT` : ''}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div className="flex justify-between font-mono text-xs uppercase mb-1.5 tabular-nums">
                  <span>ACTUAL · {formatINR(reb.actualCorpus, currencyFormat)}</span>
                  <strong>
                    {reb.actualEquityPercent.toFixed(1)}% EQ / {reb.actualDebtPercent.toFixed(1)}% DT
                  </strong>
                </div>
                <div className="h-9 w-full border-[3px] border-[var(--ink)] flex bg-[var(--paper)]">
                  {reb.actualEquityPercent > 0 && (
                    <div
                      className="h-full bg-[var(--vermilion)] flex items-center px-2 font-mono text-xs font-medium overflow-hidden"
                      style={{ width: `${reb.actualEquityPercent}%` }}
                    >
                      {reb.actualEquityPercent >= 18 ? `${reb.actualEquityPercent.toFixed(0)}% EQ` : ''}
                    </div>
                  )}
                  {reb.actualDebtPercent > 0 && (
                    <div
                      className={`h-full bg-[var(--lilac)] flex items-center justify-end px-2 font-mono text-xs font-medium overflow-hidden ${
                        reb.actualEquityPercent > 0 ? 'border-l-[3px] border-[var(--ink)]' : ''
                      }`}
                      style={{ width: `${reb.actualDebtPercent}%` }}
                    >
                      {reb.actualDebtPercent >= 18 ? `${reb.actualDebtPercent.toFixed(0)}% DT` : ''}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Action Callout Box */}
            <div className="p-4 bg-[var(--paper)] border-[3px] border-[var(--ink)] font-mono text-xs sm:text-sm font-medium">
              {reb.driftAlert ? '▼ ACTION: ' : '▲ STATUS: '}
              {reb.actionSummary}
            </div>

            {/* Inflow Rebalancing SIP Split */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="border-t-[3px] border-[var(--ink)] pt-3 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xs uppercase">EQUITY SIP / MO</span>
                <span className="poster-stat-value">
                  {formatINR(reb.rebalancingEquityMonthlySip, 'FULL')}
                </span>
              </div>
              <div className="border-t-[3px] border-[var(--ink)] pt-3 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xs uppercase">DEBT SIP / MO</span>
                <span className="poster-stat-value">
                  {formatINR(reb.rebalancingDebtMonthlySip, 'FULL')}
                </span>
              </div>
            </div>

            {/* Active Portfolios & Lump Sums Tagged to This Goal */}
            {(() => {
              const goalHoldings = dashboard.holdings.filter(
                (h) => h.goalId === draftGoal._id && h.status === 'ACTIVE'
              );
              return (
                <div className="border-t-[3px] border-[var(--ink)] pt-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold uppercase">
                      GOAL PORTFOLIOS &amp; LUMP SUMS ({goalHoldings.length})
                    </span>
                    {onAddLumpSum && (
                      <button
                        type="button"
                        onClick={() => onAddLumpSum(draftGoal._id)}
                        className="px-3 py-1 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[11px] font-bold uppercase inline-flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3 stroke-[3]" />
                        ADD LUMP SUM
                      </button>
                    )}
                  </div>
                  {goalHoldings.length === 0 ? (
                    <p className="font-mono text-[11px] uppercase text-[var(--ink)]/75">
                      NO PORTFOLIOS TAGGED YET — ADD A LUMP SUM OR IMPORT A CAMS STATEMENT.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {goalHoldings.map((h) => (
                        <div
                          key={h.key}
                          className="p-2 bg-[var(--paper)] border-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
                        >
                          <div className="min-w-0">
                            <span
                              className={`inline-block px-1.5 py-0.5 mr-1.5 border border-[var(--ink)] font-bold text-[10px] ${
                                h.assetClass === 'EQUITY'
                                  ? 'bg-[var(--vermilion)]'
                                  : 'bg-[var(--lilac)]'
                              }`}
                            >
                              {h.assetClass}
                            </span>
                            <strong className="truncate">{h.schemeName}</strong>
                            <span className="ml-1.5 text-[10px] text-[var(--ink)]/70">
                              ({h.category} · {h.folioNumber})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right">
                              <strong>{formatINR(h.currentValue, currencyFormat)}</strong>
                              <span className="ml-1.5 text-[10px] text-[var(--ink)]/75">
                                INV {formatINR(h.netInvested, currencyFormat)}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={deletingHoldingKey === h.key}
                              onClick={() => handleDeleteGoalHolding(h)}
                              title={`Delete ${h.schemeName} (${h.folioNumber})`}
                              aria-label={`Delete ${h.schemeName}`}
                              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] disabled:opacity-40 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </section>
      )}

      {/* BAND 4.5: AUTOMATED SIP ANALYSIS, YEAR-END REBALANCE & FUND HOLDINGS (PAPER) */}
      {activeSectionTab === 'funds' && sipAlignment && (
        <section className="poster-band bg-[var(--paper)] text-[var(--ink)] space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="poster-section-title">
                AUTOMATED SIP &amp; FUND BREAKDOWN ({sipAlignment.analysisYear})
              </h2>
              <p className="mt-1 font-mono text-xs uppercase tabular-nums">
                EQUITY / DEBT SIP SPLIT VS REBALANCING TARGET · {sipAlignment.horizonLabel} ·
                PER-FUND HOLDINGS
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span
                className={`px-3 py-1.5 border-2 border-[var(--ink)] font-mono text-xs font-extrabold uppercase ${
                  sipAlignment.alignmentStatus === 'ALIGNED'
                    ? 'bg-[var(--lime)]'
                    : sipAlignment.alignmentStatus === 'NEEDS_ADJUSTMENT'
                      ? 'bg-[var(--yellow)]'
                      : 'bg-[var(--paper)]'
                }`}
              >
                {sipAlignment.alignmentStatus === 'ALIGNED'
                  ? '● REBALANCE ALIGNED'
                  : sipAlignment.alignmentStatus === 'NEEDS_ADJUSTMENT'
                    ? '▲ ADJUST EQ / DEBT SIP'
                    : isCompletedCustomSavings
                      ? '● COMPLETED SAVINGS (₹0 SIP)'
                      : '○ NO AUTOMATED SIPS'}
              </span>
              {onNavigateSips && (
                <button
                  type="button"
                  onClick={onNavigateSips}
                  className="poster-btn-secondary px-3.5 text-xs uppercase whitespace-nowrap"
                >
                  MANAGE SIPS →
                </button>
              )}
            </div>
          </div>

          {sipRebalanceMessage && (
            <div className="p-3 bg-[var(--lime)] border-2 border-[var(--ink)] font-mono text-xs font-bold uppercase">
              ▲ {sipRebalanceMessage}
            </div>
          )}

          {/* Alignment Callout + Adjustment Action */}
          <div
            className={`p-4 border-[3px] border-[var(--ink)] space-y-2 font-mono text-xs ${
              sipAlignment.alignmentStatus === 'ALIGNED'
                ? 'bg-[var(--lime)]/65'
                : sipAlignment.alignmentStatus === 'NEEDS_ADJUSTMENT'
                  ? 'bg-[var(--yellow)]/75'
                  : 'bg-[var(--mint)]/45'
            }`}
          >
            <p className="font-extrabold uppercase">{sipAlignment.alignmentHeadline}</p>
            <p className="tabular-nums">{sipAlignment.adjustmentActionSummary}</p>
            {Math.abs(sipAlignment.sipVsPlannedGapMonthly) >= 500 &&
              sipAlignment.activeScheduleCount > 0 && (
                <p className="text-[11px] uppercase tabular-nums font-bold">
                  GOAL PLAN COMPARISON: AUTOMATED {formatINR(sipAlignment.scheduledMonthlyTotal, 'FULL')}/MO VS GOAL PLAN {formatINR(sipAlignment.goalPlannedMonthlySip, 'FULL')}/MO (
                  {formatINR(sipAlignment.sipVsPlannedGapMonthly, 'FULL', { signed: true })}/MO)
                </p>
              )}
          </div>

          {/* 4 Summary Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">AUTOMATED SIP TOTAL</span>
              <strong className="mt-1 block poster-display text-2xl tabular-nums">
                {formatINR(sipAlignment.scheduledMonthlyTotal, 'FULL')}
                <span className="font-mono text-xs font-normal">/mo</span>
              </strong>
              <span className="font-mono text-[11px] uppercase tabular-nums">
                {sipAlignment.activeScheduleCount} ACTIVE
                {sipAlignment.pausedScheduleCount > 0
                  ? ` · ${sipAlignment.pausedScheduleCount} PAUSED`
                  : ''}
              </span>
            </div>

            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">CURRENT SIP SPLIT</span>
              <strong className="mt-1 block poster-display text-2xl tabular-nums">
                {sipAlignment.scheduledEquityPercent.toFixed(0)}E /{' '}
                {sipAlignment.scheduledDebtPercent.toFixed(0)}D
              </strong>
              <span className="font-mono text-[11px] uppercase tabular-nums">
                {formatINR(sipAlignment.scheduledEquityMonthly, currencyFormat)} EQ ·{' '}
                {formatINR(sipAlignment.scheduledDebtMonthly, currencyFormat)} DT
              </span>
            </div>

            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">
                REBALANCE SPLIT ({sipAlignment.rebalanceHorizonMonths}M)
              </span>
              <strong className="mt-1 block poster-display text-2xl tabular-nums">
                {sipAlignment.recommendedEquityPercent.toFixed(0)}E /{' '}
                {sipAlignment.recommendedDebtPercent.toFixed(0)}D
              </strong>
              <span className="font-mono text-[11px] uppercase tabular-nums">
                {formatINR(sipAlignment.recommendedEquityMonthly, currencyFormat)} EQ ·{' '}
                {formatINR(sipAlignment.recommendedDebtMonthly, currencyFormat)} DT
              </span>
            </div>

            <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
              <span className="block font-mono text-[11px] uppercase">HORIZON END DRIFT</span>
              <strong className="mt-1 block poster-display text-2xl tabular-nums">
                {sipAlignment.projectedYearEndWithCurrentSip.driftPercent.toFixed(1)}% →{' '}
                {sipAlignment.projectedYearEndWithAdjustedSip.driftPercent.toFixed(1)}%
              </strong>
              <span className="font-mono text-[11px] uppercase tabular-nums">
                CURRENT SIP VS ADJUSTED
              </span>
            </div>
          </div>

          {/* Stacked Visual Bars: Held Corpus vs Current SIP vs Rebalanced SIP */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 border-[3px] border-[var(--ink)] bg-[var(--mint)]/35 font-mono text-xs">
            {[
              {
                title: `HELD CORPUS (${formatINR(sipAlignment.actualCorpusHeld, currencyFormat)})`,
                eqPct: sipAlignment.actualEquityPercent,
                dtPct: sipAlignment.actualDebtPercent,
              },
              {
                title: `CURRENT SIP (${formatINR(sipAlignment.scheduledMonthlyTotal, 'FULL')}/MO)`,
                eqPct: sipAlignment.scheduledEquityPercent,
                dtPct: sipAlignment.scheduledDebtPercent,
              },
              {
                title: `ADJUSTED SIP (${formatINR(
                  sipAlignment.recommendedEquityMonthly + sipAlignment.recommendedDebtMonthly,
                  'FULL'
                )}/MO)`,
                eqPct: sipAlignment.recommendedEquityPercent,
                dtPct: sipAlignment.recommendedDebtPercent,
              },
            ].map((bar) => (
              <div key={bar.title} className="space-y-1.5">
                <div className="flex justify-between gap-2 text-[11px] uppercase tabular-nums">
                  <span className="truncate">{bar.title}</span>
                  <strong>
                    {bar.eqPct.toFixed(0)}/{bar.dtPct.toFixed(0)}
                  </strong>
                </div>
                <div className="h-7 w-full border-2 border-[var(--ink)] bg-[var(--paper)] flex">
                  {bar.eqPct > 0 && (
                    <div
                      className="h-full bg-[var(--vermilion)] flex items-center px-1.5 text-[10px] font-extrabold overflow-hidden"
                      style={{ width: `${bar.eqPct}%` }}
                    >
                      {bar.eqPct >= 22 ? `${bar.eqPct.toFixed(0)}% EQ` : ''}
                    </div>
                  )}
                  {bar.dtPct > 0 && (
                    <div
                      className={`h-full bg-[var(--lilac)] flex items-center justify-end px-1.5 text-[10px] font-extrabold overflow-hidden ${
                        bar.eqPct > 0 ? 'border-l-2 border-[var(--ink)]' : ''
                      }`}
                      style={{ width: `${bar.dtPct}%` }}
                    >
                      {bar.dtPct >= 22 ? `${bar.dtPct.toFixed(0)}% DT` : ''}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Automated SIP Schedules Table + Rebalance Action */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-xs sm:text-sm font-extrabold uppercase">
                HOW AUTOMATED SIPS ARE SPLITTED ({sipAlignment.scheduleRows.length})
              </h3>
              {sipAlignment.alignmentStatus === 'NEEDS_ADJUSTMENT' &&
                sipAlignment.scheduleRows.length > 0 && (
                  <button
                    type="button"
                    disabled={applyingSipRebalance || sipRebalanceLocked}
                    onClick={() => runSipRebalanceLocked(handleApplySipRebalance)}
                    className="poster-btn-primary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap"
                  >
                    <ActionButtonContent
                      busy={applyingSipRebalance || sipRebalanceLocked}
                      idleLabel={
                        sipAlignment.missingAssetLeg
                          ? `APPLY SPLIT & ADD ${sipAlignment.missingAssetLeg} SIP`
                          : 'APPLY REBALANCED SPLIT TO SIPS'
                      }
                      busyLabel="APPLYING SPLIT..."
                    />
                  </button>
                )}
            </div>

            {sipAlignment.scheduleRows.length === 0 ? (
              <div className="p-4 border-2 border-[var(--ink)] font-mono text-xs uppercase flex flex-wrap items-center justify-between gap-3">
                <span>
                  NO ACTIVE AUTOMATED SIP SCHEDULES TAGGED TO THIS GOAL YET.
                </span>
                {onNavigateSips && (
                  <button
                    type="button"
                    onClick={onNavigateSips}
                    className="poster-btn-ink px-3.5 text-xs uppercase"
                  >
                    SET UP SIP SCHEDULES →
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Card Layout for Automated SIP Split */}
                <div className="md:hidden border-[3px] border-[var(--ink)] bg-[var(--paper)] divide-y-2 divide-[var(--ink)] font-mono text-xs tabular-nums">
                  {sipAlignment.scheduleRows.map((sr) => (
                    <div key={sr.scheduleId} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-sans font-extrabold text-sm leading-snug">
                            {sr.displayFundName}
                          </div>
                          <div className="text-[10px] text-[var(--ink)]/75 uppercase">
                            {sr.assetAllocation} · FOLIO {sr.folioNumber} · DAY {sr.dayOfMonth}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 border border-[var(--ink)] font-bold text-[10px] ${
                            sr.assetAllocation === 'EQUITY'
                              ? 'bg-[var(--vermilion)]'
                              : 'bg-[var(--lilac)]'
                          }`}
                        >
                          {sr.shareOfTotalSipPercent.toFixed(0)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--ink)]/25">
                        <div>
                          <span className="block text-[10px] uppercase">CURRENT/MO</span>
                          <strong>{formatINR(sr.monthlyEquivalentAmount, 'FULL')}</strong>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase">SUGGESTED</span>
                          <strong>
                            {sr.suggestedMonthlyAmount === 0
                              ? 'PAUSE'
                              : formatINR(sr.suggestedMonthlyAmount, 'FULL')}
                          </strong>
                        </div>
                        <div
                          className={
                            sr.deltaMonthlyAmount === 0
                              ? 'text-[var(--ink)]/70'
                              : sr.deltaMonthlyAmount > 0
                                ? 'text-[var(--gain)]'
                                : 'text-[var(--loss)]'
                          }
                        >
                          <span className="block text-[10px] uppercase text-[var(--ink)]">DELTA</span>
                          <strong>
                            {sr.deltaMonthlyAmount === 0
                              ? 'ALIGNED'
                              : formatINR(sr.deltaMonthlyAmount, 'FULL', { signed: true })}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ))}
                  {sipAlignment.missingAssetLeg && (
                    <div className="p-3.5 bg-[var(--yellow)]/55 space-y-1">
                      <div className="font-extrabold uppercase">
                        + SUGGESTED {sipAlignment.missingAssetLeg} SIP SCHEDULE
                      </div>
                      <div className="font-bold text-[var(--gain)]">
                        +
                        {formatINR(
                          sipAlignment.missingAssetLeg === 'DEBT'
                            ? sipAlignment.recommendedDebtMonthly
                            : sipAlignment.recommendedEquityMonthly,
                          'FULL'
                        )}
                        /MO (MONTHLY)
                      </div>
                    </div>
                  )}
                </div>

                {/* Desktop Table Layout for Automated SIP Split */}
                <div className="hidden md:block overflow-x-auto border-[3px] border-[var(--ink)] bg-[var(--paper)]">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums min-w-[680px]">
                  <thead className="bg-[var(--mint)] border-b-[3px] border-[var(--ink)] uppercase">
                    <tr>
                      <th className="py-2.5 px-3">FUND NAME · FOLIO</th>
                      <th className="py-2.5 px-3">ASSET</th>
                      <th className="py-2.5 px-3">CADENCE</th>
                      <th className="py-2.5 px-3 text-right">CURRENT SIP / MO</th>
                      <th className="py-2.5 px-3 text-right">SIP SHARE %</th>
                      <th className="py-2.5 px-3 text-right">SUGGESTED / MO</th>
                      <th className="py-2.5 px-3 text-right">ADJUSTMENT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sipAlignment.scheduleRows.map((sr) => (
                      <tr key={sr.scheduleId} className="border-b-2 border-[var(--ink)]">
                        <td className="py-2.5 px-3">
                          <div className="font-sans font-extrabold text-xs sm:text-sm">
                            {sr.displayFundName}
                          </div>
                          <div className="text-[10px] text-[var(--ink)]/75">
                            FOLIO {sr.folioNumber} · DAY {sr.dayOfMonth}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 border border-[var(--ink)] font-bold text-[10px] ${
                              sr.assetAllocation === 'EQUITY'
                                ? 'bg-[var(--vermilion)]'
                                : 'bg-[var(--lilac)]'
                            }`}
                          >
                            {sr.assetAllocation}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {sr.frequency} ({formatINR(sr.rawAmount, 'FULL')})
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold whitespace-nowrap">
                          {formatINR(sr.monthlyEquivalentAmount, 'FULL')}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {sr.shareOfTotalSipPercent.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold whitespace-nowrap">
                          {sr.suggestedMonthlyAmount === 0
                            ? 'PAUSE (₹0)'
                            : formatINR(sr.suggestedMonthlyAmount, 'FULL')}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-extrabold whitespace-nowrap ${
                            sr.deltaMonthlyAmount === 0
                              ? 'text-[var(--ink)]/70'
                              : sr.deltaMonthlyAmount > 0
                                ? 'text-[var(--gain)]'
                                : 'text-[var(--loss)]'
                          }`}
                        >
                          {sr.deltaMonthlyAmount === 0
                            ? 'ALIGNED'
                            : formatINR(sr.deltaMonthlyAmount, 'FULL', { signed: true })}
                        </td>
                      </tr>
                    ))}
                    {sipAlignment.missingAssetLeg && (
                      <tr className="border-b-2 border-[var(--ink)] bg-[var(--yellow)]/45">
                        <td className="py-2.5 px-3 font-extrabold" colSpan={2}>
                          + SUGGESTED NEW {sipAlignment.missingAssetLeg} SIP SCHEDULE
                        </td>
                        <td className="py-2.5 px-3">MONTHLY</td>
                        <td className="py-2.5 px-3 text-right">₹0</td>
                        <td className="py-2.5 px-3 text-right">0.0%</td>
                        <td className="py-2.5 px-3 text-right font-extrabold">
                          {formatINR(
                            sipAlignment.missingAssetLeg === 'DEBT'
                              ? sipAlignment.recommendedDebtMonthly
                              : sipAlignment.recommendedEquityMonthly,
                            'FULL'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold text-[var(--gain)]">
                          +
                          {formatINR(
                            sipAlignment.missingAssetLeg === 'DEBT'
                              ? sipAlignment.recommendedDebtMonthly
                              : sipAlignment.recommendedEquityMonthly,
                            'FULL'
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </div>

          {/* Fund-Wise Holdings & SIP Map: Which Fund Holds How Much Amount */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-xs sm:text-sm font-extrabold uppercase">
                FUND HOLDINGS &amp; SIP AMOUNT ({sipAlignment.fundHoldings.length})
              </h3>
              <span className="font-mono text-[11px] uppercase tabular-nums">
                EQ HELD {formatINR(sipAlignment.actualEquityHeld, currencyFormat)} · DEBT HELD{' '}
                {formatINR(sipAlignment.actualDebtHeld, currencyFormat)}
              </span>
            </div>

            {sipAlignment.fundHoldings.length === 0 ? (
              <div className="p-4 border-2 border-[var(--ink)] font-mono text-xs uppercase">
                NO ACTIVE FUNDS HELD OR SCHEDULED FOR THIS GOAL YET. ADD A LUMP SUM OR IMPORT A CAMS STATEMENT.
              </div>
            ) : (
              <>
                {/* Mobile Card Layout for Fund Holdings & SIP Map */}
                <div className="md:hidden border-[3px] border-[var(--ink)] bg-[var(--paper)] divide-y-2 divide-[var(--ink)] font-mono text-xs tabular-nums">
                  {sipAlignment.fundHoldings.map((fh) => (
                    <div key={fh.key} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-sans font-extrabold text-sm leading-snug">
                            {fh.schemeName}
                          </div>
                          <div className="text-[10px] text-[var(--ink)]/75 uppercase">
                            {fh.fundHouse} · {fh.folioNumber} · {fh.category}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 border border-[var(--ink)] font-bold text-[10px] ${
                            fh.assetClass === 'EQUITY'
                              ? 'bg-[var(--vermilion)]'
                              : 'bg-[var(--lilac)]'
                          }`}
                        >
                          {fh.holdingSharePercent.toFixed(1)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--ink)]/25">
                        <div>
                          <span className="block text-[10px] uppercase">HELD</span>
                          <strong>{formatINR(fh.currentValue, currencyFormat)}</strong>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase">INVESTED</span>
                          <span>{formatINR(fh.netInvested, currencyFormat)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase">AUTO SIP</span>
                          <strong>
                            {fh.monthlySipAmount > 0
                              ? `${formatINR(fh.monthlySipAmount, 'FULL')}/MO`
                              : '₹0'}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="p-3.5 bg-[var(--ink)] text-[var(--lime)] flex flex-wrap items-center justify-between gap-2 font-extrabold">
                    <span>TOTAL ({sipAlignment.fundHoldings.length})</span>
                    <span>
                      {formatINR(
                        sipAlignment.fundHoldings.reduce((s, f) => s + f.currentValue, 0),
                        currencyFormat
                      )}{' '}
                      · {formatINR(sipAlignment.scheduledMonthlyTotal, 'FULL')}/MO
                    </span>
                  </div>
                </div>

                {/* Desktop Table Layout */}
                <div className="hidden md:block overflow-x-auto border-[3px] border-[var(--ink)] bg-[var(--paper)]">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums min-w-[700px]">
                  <thead className="bg-[var(--yellow)] border-b-[3px] border-[var(--ink)] uppercase">
                    <tr>
                      <th className="py-2.5 px-3">FUND NAME · FOLIO</th>
                      <th className="py-2.5 px-3">CATEGORY</th>
                      <th className="py-2.5 px-3 text-right">AMOUNT HELD (₹)</th>
                      <th className="py-2.5 px-3 text-right">GOAL SHARE %</th>
                      <th className="py-2.5 px-3 text-right">INVESTED / P&amp;L</th>
                      <th className="py-2.5 px-3 text-right">AUTOMATED SIP / MO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sipAlignment.fundHoldings.map((fh) => (
                      <tr key={fh.key} className="border-b-2 border-[var(--ink)]">
                        <td className="py-2.5 px-3">
                          <div className="font-sans font-extrabold text-xs sm:text-sm">
                            {fh.schemeName}
                          </div>
                          <div className="text-[10px] text-[var(--ink)]/75">
                            {fh.fundHouse} · FOLIO {fh.folioNumber}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 mr-1.5 border border-[var(--ink)] font-bold text-[10px] ${
                              fh.assetClass === 'EQUITY'
                                ? 'bg-[var(--vermilion)]'
                                : 'bg-[var(--lilac)]'
                            }`}
                          >
                            {fh.assetClass}
                          </span>
                          <span className="text-[11px]">{fh.category}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold whitespace-nowrap">
                          {formatINR(fh.currentValue, currencyFormat)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            <span className="w-16 h-2.5 border border-[var(--ink)] bg-[var(--paper)] inline-block overflow-hidden">
                              <span
                                className={`block h-full ${
                                  fh.assetClass === 'EQUITY'
                                    ? 'bg-[var(--vermilion)]'
                                    : 'bg-[var(--lilac)]'
                                }`}
                                style={{ width: `${Math.min(100, fh.holdingSharePercent)}%` }}
                              />
                            </span>
                            <strong className="w-11 text-right">
                              {fh.holdingSharePercent.toFixed(1)}%
                            </strong>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div>{formatINR(fh.netInvested, currencyFormat)}</div>
                          {fh.netInvested > 0 && (
                            <div
                              className={`text-[10px] font-bold ${
                                fh.unrealizedGains >= 0
                                  ? 'text-[var(--gain)]'
                                  : 'text-[var(--loss)]'
                              }`}
                            >
                              {formatINR(fh.unrealizedGains, currencyFormat, { signed: true })}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {fh.monthlySipAmount > 0 ? (
                            <div>
                              <strong className="text-xs">
                                {formatINR(fh.monthlySipAmount, 'FULL')}/mo
                              </strong>
                              <span className="block text-[10px] text-[var(--ink)]/75">
                                {fh.sipSharePercent.toFixed(1)}% OF SIP
                              </span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-[var(--ink)]/60">HELD / NO SIP</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-[var(--ink)] text-[var(--lime)] font-extrabold">
                      <td className="py-2.5 px-3" colSpan={2}>
                        TOTAL GOAL HOLDINGS ({sipAlignment.fundHoldings.length})
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {formatINR(
                          sipAlignment.fundHoldings.reduce((s, f) => s + f.currentValue, 0),
                          currencyFormat
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">100.0%</td>
                      <td className="py-2.5 px-3 text-right">
                        {formatINR(
                          sipAlignment.fundHoldings.reduce((s, f) => s + f.netInvested, 0),
                          currencyFormat
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {formatINR(sipAlignment.scheduledMonthlyTotal, 'FULL')}/mo
                      </td>
                    </tr>
                  </tbody>
                </table>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* BAND 5: TWO-SHEET YEARLY WORKBOOK (MINT) */}
      {activeSectionTab === 'yearly' && (
      <>
      <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4">
          <button
            type="button"
            onClick={() => setShowSheetWorkbook((v) => !v)}
            className="flex flex-wrap items-center gap-2.5 text-left"
          >
            <Table2 className="w-5 h-5 shrink-0" />
            <h2 className="poster-section-title">
              YEARLY PLAN (
              {projection.rows[0]?.periodLabel ?? projection.rows[0]?.year} →{' '}
              {projection.rows[projection.rows.length - 1]?.periodLabel ??
                projection.rows[projection.rows.length - 1]?.year}
              )
              {resolvedTimeline ? ` · ${resolvedTimeline.investmentMonths}M` : ''}
            </h2>
            {periodBreakdown && periodBreakdown.totalLumpSumAdded > 0 && (
              <span className="px-2.5 py-0.5 border-2 border-[var(--ink)] bg-[var(--lime)] font-mono text-[11px] font-extrabold uppercase tabular-nums">
                LUMP SUMS {formatINR(periodBreakdown.totalLumpSumAdded, currencyFormat)}
              </span>
            )}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {showSheetWorkbook && (
              <>
                <button
                  type="button"
                  onClick={() => setSheetTab('CALCULATOR')}
                  className={`min-h-[44px] px-4 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                    sheetTab === 'CALCULATOR'
                      ? 'bg-[var(--ink)] text-[var(--lime)]'
                      : 'bg-[var(--paper)] text-[var(--ink)]'
                  }`}
                >
                  1 · CALCULATOR
                </button>
                <button
                  type="button"
                  onClick={() => setSheetTab('ALLOCATION')}
                  className={`min-h-[44px] px-4 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                    sheetTab === 'ALLOCATION'
                      ? 'bg-[var(--ink)] text-[var(--lime)]'
                      : 'bg-[var(--paper)] text-[var(--ink)]'
                  }`}
                >
                  2 · ALLOCATION
                </button>
                <button
                  type="button"
                  onClick={() => setSheetTab('SCHEDULE')}
                  className={`min-h-[44px] px-4 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                    sheetTab === 'SCHEDULE'
                      ? 'bg-[var(--ink)] text-[var(--lime)]'
                      : 'bg-[var(--paper)] text-[var(--ink)]'
                  }`}
                >
                  3 · SIP SCHEDULE ({monthlySchedule.length}M)
                </button>

                {sheetTab === 'ALLOCATION' && (
                  <button
                    type="button"
                    onClick={handleSyncLiveHoldingsToCurrentYear}
                    className="poster-btn-primary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    SYNC {currentYear}
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setShowSheetWorkbook((v) => !v)}
              aria-label={showSheetWorkbook ? 'Collapse table' : 'Expand table'}
              className="poster-btn-secondary min-w-[44px] inline-flex items-center justify-center"
            >
              {showSheetWorkbook ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {showSheetWorkbook && (
          <div>
            <p className="md:hidden font-mono text-[10px] uppercase mb-2 text-[var(--ink)]/75">
              ← SWIPE SPREADSHEET COLUMNS HORIZONTALLY →
            </p>
            <div className="overflow-x-auto max-h-[560px] border-t-[3px] border-[var(--ink)]">
              {sheetTab === 'CALCULATOR' ? (
                <table className="w-full text-left border-collapse text-xs min-w-[980px]">
                  <thead className="sticky top-0 z-10 bg-[var(--mint)]">
                    <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                      <th className="py-3 pr-3 whitespace-nowrap sticky left-0 z-20 bg-[var(--mint)]">
                      {draftGoal.currentAge !== undefined ? 'AGE · YEAR' : 'YEAR'}
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      {draftGoal.type === 'RETIREMENT'
                        ? 'YEARLY EXPENSE'
                        : (draftGoal.payoutDurationYears ?? 1) > 1
                          ? 'TARGET / WITHDRAW'
                          : 'INFLATED TARGET'}
                    </th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">STEP-UP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">MIN MONTHLY SIP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">PLANNED GOAL SIP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">ACTUAL SIP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">LUMP SUM ADDED</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">EXP RET %</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">MIN CORPUS REQ</th>
                    <th className="py-3 pl-3 text-right whitespace-nowrap">
                      {hasMultiYearSpend ? 'ACTUAL / BALANCE' : 'ACTUAL / PROJ'}
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {projection.rows.map((row) => {
                    const entry = glideEntryByYear.get(row.year);
                    const isDrawdown = row.phase === 'DRAWDOWN';
                    const isRetStart = draftGoal.type === 'RETIREMENT' && row.year === draftGoal.targetYear;
                    const drawdownIdx = isDrawdown
                      ? drawdownRows.findIndex((d) => d.year === row.year)
                      : -1;
                    const isFiniteAccumEnd =
                      !isDrawdown &&
                      draftGoal.type !== 'RETIREMENT' &&
                      (draftGoal.payoutDurationYears ?? 1) > 1 &&
                      lastAccumRow?.year === row.year;
                    const isCurrentActualSipYear =
                      currentYearActualSip?.currentYearRowYear === row.year;
                    const fetchedCurrentYearSip = isCurrentActualSipYear
                      ? (currentYearActualSip?.fetchedCurrentYearMonthlySip ?? 0)
                      : 0;
                    const hasManualSipOverride =
                      entry?.actualMonthlySipOverride !== undefined &&
                      entry?.actualMonthlySipOverride !== null;
                    const resolvedActualSipInput = hasManualSipOverride
                      ? entry!.actualMonthlySipOverride!
                      : isCurrentActualSipYear && fetchedCurrentYearSip > 0
                        ? fetchedCurrentYearSip
                        : '';
                    const lumpSumAmount = row.lumpSumAdded ?? 0;
                    const preStartLumpSum = row.preStartLumpSumAdded ?? 0;
                    const lumpSumDetails = periodBreakdown?.lumpSumDetailsByYear[row.year] ?? [];
                    const lumpSumTooltip = lumpSumDetails
                      .map(
                        (d) =>
                          `${formatDateShort(d.date)} · ${d.schemeName} (${formatINR(d.amount, 'FULL')})`
                      )
                      .join('\n');
                    return (
                      <tr
                        key={row.year}
                        className={`border-b-2 border-[var(--ink)] ${
                          row.isDepleted ? 'bg-[var(--yellow)]' : isDrawdown ? 'bg-[var(--paper)]/70' : ''
                        }`}
                      >
                        <td className="py-2.5 pr-3 whitespace-nowrap font-extrabold">
                          {row.age !== undefined ? `${row.age} · ` : ''}
                          {row.periodLabel ?? row.year}
                          {row.monthsInPeriod && row.monthsInPeriod < 12
                            ? ` (${row.monthsInPeriod}m)`
                            : ''}
                          {row.isCurrentYear && <span className="ml-2 uppercase">● NOW</span>}
                          {isRetStart && <span className="ml-2 uppercase">▲ RETIRE</span>}
                          {isFiniteAccumEnd && <span className="ml-2 uppercase">▲ END ACCUM</span>}
                          {isDrawdown && draftGoal.type !== 'RETIREMENT' && drawdownIdx >= 0 && (
                            <span className="ml-2 uppercase px-1.5 py-0.5 bg-[var(--yellow)] border border-[var(--ink)] text-[10px]">
                              ▼ WITHDRAW Y{drawdownIdx + 1}
                            </span>
                          )}
                          {row.rebalanceDate && (
                            <span
                              className="ml-1.5 text-[10px] font-normal uppercase text-[var(--ink)]/70"
                              title={`Annual rebalance on ${formatDateShort(row.rebalanceDate)}`}
                            >
                              ↻
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right whitespace-nowrap ${
                            isDrawdown && draftGoal.type !== 'RETIREMENT'
                              ? 'font-extrabold text-[var(--loss)]'
                              : ''
                          }`}
                        >
                          {isDrawdown && draftGoal.type !== 'RETIREMENT'
                            ? `– ${formatINR(row.inflatedTargetNeed, currencyFormat)}`
                            : formatINR(row.inflatedTargetNeed, currencyFormat)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                          {row.stepUpPercent > 0 ? `${row.stepUpPercent.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {row.minMonthlySipRequired > 0
                            ? formatINR(row.minMonthlySipRequired, 'FULL')
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold whitespace-nowrap">
                          {!isDrawdown || projection.sipContinuesDuringDrawdown
                            ? row.plannedMonthlySip > 0
                              ? formatINR(row.plannedMonthlySip, 'FULL')
                              : row.isPausedYear
                                ? 'PAUSED'
                                : '—'
                            : '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {!isDrawdown || projection.sipContinuesDuringDrawdown ? (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <input
                                type="number"
                                step={500}
                                aria-label={`Actual monthly SIP for ${row.year}`}
                                placeholder={isCurrentActualSipYear ? '0' : '—'}
                                title={
                                  hasManualSipOverride
                                    ? `Manual actual SIP override for ${row.year}`
                                    : isCurrentActualSipYear && fetchedCurrentYearSip > 0
                                      ? `Fetched from ${row.year} current year SIP (${formatINR(fetchedCurrentYearSip, 'FULL')}/mo)`
                                      : `Optional actual SIP override for ${row.year}`
                                }
                                value={resolvedActualSipInput}
                                onChange={(e) =>
                                  updateGlideRowByYear(row.year, {
                                    actualMonthlySipOverride:
                                      e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                                className={`w-24 border-2 border-[var(--ink)] px-2 py-1 text-right text-xs font-mono ${
                                  !hasManualSipOverride &&
                                  isCurrentActualSipYear &&
                                  fetchedCurrentYearSip > 0
                                    ? 'bg-[var(--lime)]/75 font-extrabold'
                                    : 'bg-[var(--paper)]'
                                }`}
                              />
                              {!hasManualSipOverride &&
                                isCurrentActualSipYear &&
                                fetchedCurrentYearSip > 0 && (
                                  <span className="text-[9px] font-extrabold uppercase tracking-wider text-[var(--ink)]/75">
                                    CUR YR AUTO
                                  </span>
                                )}
                            </div>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                        <td
                          className="py-2.5 px-3 text-right whitespace-nowrap"
                          title={lumpSumTooltip || undefined}
                        >
                          {lumpSumAmount > 0 ? (
                            <div className="inline-flex flex-col items-end">
                              <span className="font-extrabold text-[var(--gain)]">
                                +{formatINR(lumpSumAmount, currencyFormat)}
                              </span>
                              {preStartLumpSum > 0 && (
                                <span className="text-[9px] uppercase text-[var(--ink)]/75">
                                  PRE-{row.year}
                                </span>
                              )}
                              {preStartLumpSum === 0 && lumpSumDetails.length > 0 && (
                                <span className="text-[9px] uppercase text-[var(--ink)]/75">
                                  {lumpSumDetails.length === 1
                                    ? lumpSumDetails[0].fundType
                                    : `${lumpSumDetails.length} TXNS`}
                                </span>
                              )}
                            </div>
                          ) : (row.inflationTopUpNeeded ?? 0) > 0 &&
                            draftGoal.type === 'EMERGENCY' &&
                            projection.emergencyStatus?.isGoalAmountReached ? (
                            <div className="inline-flex flex-col items-end">
                              <span className="text-[var(--ink)]/50">—</span>
                              <span className="text-[9px] font-bold uppercase text-[var(--ink)]/75">
                                TOP-UP {formatINR(row.inflationTopUpNeeded ?? 0, currencyFormat)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[var(--ink)]/50">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-extrabold whitespace-nowrap">
                          {row.blendedReturnPercent.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {formatINR(row.minimumCorpusRequired, currencyFormat)}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-extrabold whitespace-nowrap ${
                            row.isDepleted ? 'text-[var(--loss)]' : 'text-[var(--ink)]'
                          }`}
                        >
                          {row.isDepleted ? '▼ ' : ''}
                          {formatINR(row.actualOrAnchoredCorpus, currencyFormat)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : sheetTab === 'ALLOCATION' ? (
              <table className="w-full text-left border-collapse text-xs min-w-[980px]">
                <thead className="sticky top-0 z-10 bg-[var(--mint)]">
                  <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                    <th className="py-3 pr-3 whitespace-nowrap">
                      {draftGoal.currentAge !== undefined ? 'AGE · YR' : 'YEAR'}
                    </th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">EXP TOTAL</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">EXP EQ</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">EXP DT</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">INV EQ (₹)</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">INV DT (₹)</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">ACTUAL SPLIT</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">EQ / DT DIFF</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">MONTHLY SIP</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">TARGET SPLIT</th>
                    <th className="py-3 px-2.5 text-right whitespace-nowrap">EQ / DT SIP</th>
                    <th className="py-3 pl-2.5 text-right whitespace-nowrap">EQ/DT/PORT %</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {projection.rows.map((row) => {
                    const entry = glideEntryByYear.get(row.year);
                    return (
                      <tr key={row.year} className="border-b-2 border-[var(--ink)]">
                        <td className="py-2 pr-3 whitespace-nowrap font-extrabold">
                          {row.age !== undefined ? `${row.age} · ` : ''}
                          {row.periodLabel ?? row.year}
                          {row.monthsInPeriod && row.monthsInPeriod < 12
                            ? ` (${row.monthsInPeriod}m)`
                            : ''}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {formatINR(row.expectedTotalCorpus, currencyFormat)}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {formatINR(row.expectedEquityCorpus, currencyFormat)}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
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
                            className="w-24 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                          <input
                            type="number"
                            aria-label={`Invested debt corpus for ${row.year}`}
                            placeholder={
                              row.investedDebtCorpus !== null ? String(row.investedDebtCorpus) : '—'
                            }
                            value={entry?.actualInvestedDebt ?? ''}
                            onChange={(e) =>
                              updateGlideRowByYear(row.year, {
                                actualInvestedDebt:
                                  e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            className="w-24 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right text-xs"
                          />
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {row.investedEquityPercent !== null && row.investedDebtPercent !== null
                            ? `${row.investedEquityPercent.toFixed(1)}% / ${row.investedDebtPercent.toFixed(1)}%`
                            : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {row.equityCorpusDiff !== null && row.debtCorpusDiff !== null ? (
                            <span>
                              <span
                                className={
                                  row.equityCorpusDiff >= 0
                                    ? 'text-[var(--gain)]'
                                    : 'text-[var(--loss)]'
                                }
                              >
                                E {formatINR(row.equityCorpusDiff, 'COMPACT', { signed: true })}
                              </span>
                              {' · '}
                              <span
                                className={
                                  row.debtCorpusDiff >= 0
                                    ? 'text-[var(--gain)]'
                                    : 'text-[var(--loss)]'
                                }
                              >
                                D {formatINR(row.debtCorpusDiff, 'COMPACT', { signed: true })}
                              </span>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right font-extrabold whitespace-nowrap">
                          {row.plannedMonthlySip > 0 ? formatINR(row.plannedMonthlySip, 'FULL') : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {row.targetEquityPercent}% / {row.targetDebtPercent}%
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {row.plannedMonthlySip > 0
                            ? `${formatINR(row.targetEquityMonthlySip, 'FULL')} / ${formatINR(row.targetDebtMonthlySip, 'FULL')}`
                            : '—'}
                        </td>
                        <td className="py-2 pl-2.5 text-right font-extrabold whitespace-nowrap">
                          {row.equityReturnPercent}% / {row.debtReturnPercent}% /{' '}
                          {row.blendedReturnPercent.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left border-collapse text-xs min-w-[780px]">
                <thead className="sticky top-0 z-10 bg-[var(--mint)]">
                  <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                    <th className="py-3 pr-3 whitespace-nowrap"># · SIP DATE</th>
                    <th className="py-3 px-3 whitespace-nowrap">PERIOD</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">MONTHLY SIP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">STEP-UP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">EQUITY SIP</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">DEBT SIP</th>
                    <th className="py-3 pl-3 text-right whitespace-nowrap">MILESTONE</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {monthlySchedule.map((item) => {
                    const rowMeta = projection.rows.find((r) => r.year === item.year);
                    return (
                      <tr
                        key={item.monthIndex}
                        className={`border-b-2 border-[var(--ink)] ${
                          item.isRebalanceBoundary ? 'bg-[var(--yellow)]/60' : ''
                        }`}
                      >
                        <td className="py-2 pr-3 whitespace-nowrap font-extrabold">
                          #{item.monthIndex} · {formatDateShort(item.date)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {rowMeta?.periodLabel ?? item.year} (Y{item.goalYearIndex})
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap font-extrabold">
                          {formatINR(item.plannedMonthlySip, 'FULL')}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {rowMeta && rowMeta.stepUpPercent > 0 ? `+${rowMeta.stepUpPercent}%` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {formatINR(item.equitySipAmount, 'FULL')} ({item.targetEquityPercent}%)
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {formatINR(item.debtSipAmount, 'FULL')} ({item.targetDebtPercent}%)
                        </td>
                        <td className="py-2 pl-3 text-right whitespace-nowrap uppercase">
                          {item.isPaused
                            ? 'PAUSED'
                            : item.isSkipped
                              ? 'SKIPPED'
                              : item.monthIndex === 1
                                ? '● FIRST SIP'
                                : item.isRebalanceBoundary
                                  ? '↻ ANNUAL REBALANCE'
                                  : item.monthIndex === monthlySchedule.length
                                    ? '▲ FINAL SIP'
                                    : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            </div>
          </div>
        )}
      </section>

      {/* BAND 6: HISTORICAL PLAN VERSIONS & ORIGINAL VS CURRENT COMPARISON (LILAC) */}
      <section className="poster-band bg-[var(--lilac)] text-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
          <div>
            <h2 className="poster-section-title">PLAN VERSION HISTORY</h2>
            <p className="mt-1 font-mono text-xs uppercase tabular-nums">
              ORIGINAL PLAN PRESERVED · {(draftGoal.planVersions ?? []).length} RECORDED{' '}
              {(draftGoal.planVersions ?? []).length === 1 ? 'VERSION' : 'VERSIONS'}
              {hasPlanRevisions ? ' · REVISED PLAN ACTIVE' : ' · ON ORIGINAL BASELINE'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSipModalOpen(true)}
            className="poster-btn-primary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            MODIFY SIP &amp; LOG VERSION
          </button>
        </div>

        {/* Original vs Current Comparison Strip */}
        {draftGoal.originalPlan && (
          <div className="mb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
            <div className="border-t-[3px] border-[var(--ink)] pt-3">
              <div className="font-mono text-[11px] uppercase">STARTING MONTHLY SIP</div>
              <div className="mt-1 font-mono text-sm tabular-nums">
                <span className="opacity-70">
                  ORIG {formatINR(draftGoal.originalPlan.initialMonthlySip, 'FULL')}
                </span>
                {' → '}
                <strong className="font-extrabold">
                  NOW {formatINR(currentMonthlySip, 'FULL')}
                </strong>
              </div>
            </div>

            <div className="border-t-[3px] border-[var(--ink)] pt-3">
              <div className="font-mono text-[11px] uppercase">TARGET GOAL YEAR</div>
              <div className="mt-1 font-mono text-sm tabular-nums">
                <span className="opacity-70">ORIG {draftGoal.originalPlan.targetYear}</span>
                {' → '}
                <strong className="font-extrabold">NOW {draftGoal.targetYear}</strong>
              </div>
            </div>

            <div className="border-t-[3px] border-[var(--ink)] pt-3">
              <div className="font-mono text-[11px] uppercase">PROJECTED AT MATURITY</div>
              <div className="mt-1 font-mono text-sm tabular-nums">
                <span className="opacity-70">
                  ORIG{' '}
                  {formatINR(
                    originalProjection?.projectedCorpusAtTarget ??
                      projection.projectedCorpusAtTarget,
                    currencyFormat
                  )}
                </span>
                {' → '}
                <strong className="font-extrabold">
                  NOW {formatINR(projection.projectedCorpusAtTarget, currencyFormat)}
                </strong>
              </div>
            </div>

            <div className="border-t-[3px] border-[var(--ink)] pt-3">
              <div className="font-mono text-[11px] uppercase">SIP CONTROL STATUS</div>
              <div className="mt-1 font-mono text-sm font-extrabold uppercase tabular-nums">
                {draftGoal.sipControl?.status === 'PAUSED'
                  ? `▼ PAUSED${draftGoal.sipControl.pausedUntil ? ` UNTIL ${draftGoal.sipControl.pausedUntil}` : ''}`
                  : `● ACTIVE · DAY ${draftGoal.sipControl?.sipDayOfMonth ?? 5}`}
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto border-t-[3px] border-[var(--ink)]">
          <table className="w-full text-left border-collapse text-xs min-w-[820px]">
            <thead>
              <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                <th className="py-3 pr-3">FINANCIAL YEAR</th>
                <th className="py-3 px-3">EFFECTIVE</th>
                <th className="py-3 px-3">STATUS</th>
                <th className="py-3 px-3 text-right">MONTHLY SIP</th>
                <th className="py-3 px-3">STRATEGY</th>
                <th className="py-3 px-3 text-right">MATURITY IMPACT</th>
                <th className="py-3 pl-3">REASON / NOTES</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {(draftGoal.planVersions ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center uppercase">
                    ORIGINAL BASELINE PLAN ACTIVE · NO SIP MODIFICATIONS RECORDED YET.
                  </td>
                </tr>
              ) : (
                [...(draftGoal.planVersions ?? [])].reverse().map((v) => {
                  const delta = v.revisedProjectedCorpus - v.previousProjectedCorpus;
                  return (
                    <tr key={v.versionId} className="border-b-2 border-[var(--ink)]">
                      <td className="py-3 pr-3 font-extrabold whitespace-nowrap">
                        {v.financialYear}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {formatDateShort(v.effectiveDate)}
                      </td>
                      <td className="py-3 px-3 font-extrabold uppercase whitespace-nowrap">
                        {v.status === 'PAUSED'
                          ? '▼ PAUSED'
                          : v.status === 'SKIPPED_MONTH'
                            ? '○ SKIPPED MO'
                            : v.status === 'RESUMED'
                              ? '▲ RESUMED'
                              : v.status === 'REVISED'
                                ? v.newMonthlySip < v.previousMonthlySip
                                  ? '▼ REVISED'
                                  : '▲ REVISED'
                                : '● ORIGINAL'}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {v.previousMonthlySip !== v.newMonthlySip ? (
                          <>
                            <span className="opacity-70">
                              {formatINR(v.previousMonthlySip, 'FULL')}
                            </span>
                            {' → '}
                            <strong>{formatINR(v.newMonthlySip, 'FULL')}</strong>
                          </>
                        ) : (
                          <strong>{formatINR(v.newMonthlySip, 'FULL')}</strong>
                        )}
                      </td>
                      <td className="py-3 px-3 uppercase whitespace-nowrap">
                        {v.strategyChosen ? v.strategyChosen.replace(/_/g, ' ') : 'BASELINE'}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div>{formatINR(v.revisedProjectedCorpus, currencyFormat)}</div>
                        {delta !== 0 && (
                          <div
                            className={`text-[11px] font-extrabold ${
                              delta >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                            }`}
                          >
                            {delta >= 0 ? '▲' : '▼'}{' '}
                            {formatINR(delta, currencyFormat, { signed: true })}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-3 font-sans max-w-xs">
                        {v.reason || '—'}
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

      <SipModifyModal
        open={sipModalOpen}
        goal={draftGoal}
        goalSummary={goalSummary}
        investments={investments}
        currencyFormat={currencyFormat}
        onClose={() => setSipModalOpen(false)}
        onSaved={async () => {
          await onRefresh();
          setSaveMessage('SIP plan updated & version logged');
        }}
      />
    </div>
  );
}
