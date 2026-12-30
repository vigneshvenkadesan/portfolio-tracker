import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  applyAllocationBlocksToGlidePath,
  buildDefaultGlidePath,
  buildDefaultStepUpSchedule,
  calculateDurationMonthsFromDates,
  calculateGoalEndDate,
  calculateGoalProjection,
  computeBlendedReturn,
  doesSipContinueDuringDrawdown,
  extractAllocationBlocks,
  getEffectiveGoalCoverage,
  resolveGoalTimeline,
} from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  AllocationBlock,
  CurrencyFormat,
  EmergencyTopUpMode,
  FundingStrategy,
  GoalDoc,
  GoalType,
  StepUpTier,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { ActionButtonContent, useSubmitLock } from '../loadingUX.tsx';
import { GoalIllustration, type GoalMotifKind } from './GoalVisuals.tsx';

interface AddGoalWizardProps {
  open: boolean;
  onClose: () => void;
  onCreated: (goal: GoalDoc) => Promise<void>;
  currencyFormat: CurrencyFormat;
}

interface GoalPreset {
  id: string;
  label: string;
  meta: string;
  motif: GoalMotifKind;
  goalType: GoalType;
  defaultYears: number;
  defaultPayoutYears: number;
  defaultTargetToday: number;
  defaultInflation: number;
  defaultPostInflation?: number;
  defaultEqReturn: number;
  defaultDebtReturn: number;
  defaultSip: number;
  defaultStepUp: number;
}

const GOAL_PRESETS: GoalPreset[] = [
  {
    id: 'retirement',
    label: 'Retirement',
    meta: '25y · Drawdown',
    motif: 'retirement',
    goalType: 'RETIREMENT',
    defaultYears: 25,
    defaultPayoutYears: 1,
    defaultTargetToday: 720000,
    defaultInflation: 6,
    defaultPostInflation: 6,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 25000,
    defaultStepUp: 10,
  },
  {
    id: 'education',
    label: "Child's Education",
    meta: '14y · 4-yr spend',
    motif: 'education',
    goalType: 'EDUCATION',
    defaultYears: 14,
    defaultPayoutYears: 4,
    defaultTargetToday: 700000,
    defaultInflation: 10,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 25000,
    defaultStepUp: 10,
  },
  {
    id: 'home',
    label: 'Home Fund',
    meta: '8y · 1-time',
    motif: 'home',
    goalType: 'HOME',
    defaultYears: 8,
    defaultPayoutYears: 1,
    defaultTargetToday: 4000000,
    defaultInflation: 7,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 30000,
    defaultStepUp: 8,
  },
  {
    id: 'freedom',
    label: 'Early FIRE',
    meta: '15y · Drawdown',
    motif: 'freedom',
    goalType: 'RETIREMENT',
    defaultYears: 15,
    defaultPayoutYears: 1,
    defaultTargetToday: 1200000,
    defaultInflation: 6.5,
    defaultPostInflation: 6,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 60000,
    defaultStepUp: 10,
  },
  {
    id: 'car',
    label: 'Dream Car',
    meta: '5y · 1-time',
    motif: 'car',
    goalType: 'CUSTOM',
    defaultYears: 5,
    defaultPayoutYears: 1,
    defaultTargetToday: 1800000,
    defaultInflation: 6,
    defaultEqReturn: 10,
    defaultDebtReturn: 6.5,
    defaultSip: 24000,
    defaultStepUp: 6,
  },
  {
    id: 'vacation',
    label: 'Vacation',
    meta: '4y · 1-time',
    motif: 'vacation',
    goalType: 'CUSTOM',
    defaultYears: 4,
    defaultPayoutYears: 1,
    defaultTargetToday: 600000,
    defaultInflation: 7,
    defaultEqReturn: 10,
    defaultDebtReturn: 6.5,
    defaultSip: 11000,
    defaultStepUp: 5,
  },
  {
    id: 'emergency',
    label: 'Emergency Fund',
    meta: '3y · Debt',
    motif: 'emergency',
    goalType: 'EMERGENCY',
    defaultYears: 3,
    defaultPayoutYears: 1,
    defaultTargetToday: 900000,
    defaultInflation: 5,
    defaultEqReturn: 8,
    defaultDebtReturn: 6.5,
    defaultSip: 22000,
    defaultStepUp: 0,
  },
  {
    id: 'insurance',
    label: 'Insurance',
    meta: '2y · Debt',
    motif: 'insurance',
    goalType: 'INSURANCE',
    defaultYears: 2,
    defaultPayoutYears: 1,
    defaultTargetToday: 150000,
    defaultInflation: 8,
    defaultEqReturn: 8,
    defaultDebtReturn: 6.5,
    defaultSip: 6000,
    defaultStepUp: 5,
  },
  {
    id: 'custom',
    label: 'Custom',
    meta: '10y · 1-time',
    motif: 'custom',
    goalType: 'CUSTOM',
    defaultYears: 10,
    defaultPayoutYears: 1,
    defaultTargetToday: 2000000,
    defaultInflation: 6,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 18000,
    defaultStepUp: 8,
  },
];

const STEP_LABELS = ['GOAL', 'TARGET', 'INFLATION', 'RETURNS', 'SIP', 'GLIDE PATH', 'REVIEW'];

export function AddGoalWizard({
  open,
  onClose,
  onCreated,
  currencyFormat,
}: AddGoalWizardProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [step, setStep] = useState(0);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('retirement');

  const [name, setName] = useState('Retirement');
  const [goalType, setGoalType] = useState<GoalType>('RETIREMENT');
  const [motif, setMotif] = useState<GoalMotifKind>('retirement');
  const [startDate, setStartDate] = useState(todayIso);
  const [durationMonths, setDurationMonths] = useState(25 * 12);
  const [endDate, setEndDate] = useState(() => calculateGoalEndDate(todayIso, 25 * 12));
  const [sipDayOfMonth, setSipDayOfMonth] = useState(() =>
    Math.max(1, Math.min(28, Number(todayIso.slice(8, 10)) || 5))
  );
  const [sipDayCustomized, setSipDayCustomized] = useState(false);

  const startYear = Number(startDate.slice(0, 4)) || new Date().getFullYear();
  const targetYear = Number(endDate.slice(0, 4)) || startYear;
  const durationYears = Number((durationMonths / 12).toFixed(2));
  const wholeDurationYears = Math.floor(durationMonths / 12);
  const remainderDurationMonths = durationMonths % 12;

  const [currentAge, setCurrentAge] = useState(25);
  const [lifeExpectancy, setLifeExpectancy] = useState(85);
  const [payoutDurationYears, setPayoutDurationYears] = useState(1);
  const [baseTargetNeed, setBaseTargetNeed] = useState(720000);
  const [startingEquityCorpus, setStartingEquityCorpus] = useState(0);
  const [startingDebtCorpus, setStartingDebtCorpus] = useState(0);
  const startingCorpus = startingEquityCorpus + startingDebtCorpus;
  const [inflationRate, setInflationRate] = useState(6);
  const [postRetirementInflationRate, setPostRetirementInflationRate] = useState(6);
  const [equityReturn, setEquityReturn] = useState(11);
  const [debtReturn, setDebtReturn] = useState(7);
  const [monthlySip, setMonthlySip] = useState(25000);
  const [stepUpTiers, setStepUpTiers] = useState<StepUpTier[]>(() =>
    buildDefaultStepUpSchedule(
      'RETIREMENT',
      Number(todayIso.slice(0, 4)),
      Number(calculateGoalEndDate(todayIso, 25 * 12).slice(0, 4)),
      10
    )
  );
  const [customBlocks, setCustomBlocks] = useState<AllocationBlock[] | null>(null);
  const [riskProfile, setRiskProfile] = useState<'CONSERVATIVE' | 'BALANCED' | 'GROWTH'>('BALANCED');
  const [emergencyTopUpMode, setEmergencyTopUpMode] =
    useState<EmergencyTopUpMode>('STANDARD_SIP');
  const [isCompletedSavings, setIsCompletedSavings] = useState(false);
  const [fundingStrategy, setFundingStrategy] = useState<FundingStrategy>('FULL_FUNDING');
  const [totalEstimatedCost, setTotalEstimatedCost] = useState(720000);
  const [requiredFundingPercent, setRequiredFundingPercent] = useState(100);
  const [externalFundingAmount, setExternalFundingAmount] = useState(0);
  const [fundingSources, setFundingSources] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const { isLocked: submitLocked, runLocked: runCreateLocked } = useSubmitLock();
  const [error, setError] = useState<string | null>(null);

  const syncTimeline = (nextStart: string, nextMonths: number, explicitEnd?: string) => {
    const safeMonths = Math.max(1, Math.round(nextMonths));
    const safeEnd = explicitEnd && explicitEnd >= nextStart ? explicitEnd : calculateGoalEndDate(nextStart, safeMonths);
    const sYear = Number(nextStart.slice(0, 4)) || new Date().getFullYear();
    const eYear = Number(safeEnd.slice(0, 4)) || sYear;
    setStartDate(nextStart);
    setDurationMonths(safeMonths);
    setEndDate(safeEnd);
    if (!sipDayCustomized) {
      setSipDayOfMonth(Math.max(1, Math.min(28, Number(nextStart.slice(8, 10)) || 5)));
    }
    const sipEndYear = doesSipContinueDuringDrawdown(goalType, payoutDurationYears)
      ? eYear + payoutDurationYears
      : eYear;
    setStepUpTiers(
      buildDefaultStepUpSchedule(goalType, sYear, sipEndYear, stepUpTiers[0]?.stepUpPercent)
    );
    setCustomBlocks(null);
  };

  const selectPreset = (preset: GoalPreset) => {
    const nextMonths = Math.max(1, preset.defaultYears * 12);
    const nextEnd = calculateGoalEndDate(startDate, nextMonths);
    const sYear = Number(startDate.slice(0, 4)) || new Date().getFullYear();
    const eYear = Number(nextEnd.slice(0, 4)) || sYear;
    const presetSipEndYear = doesSipContinueDuringDrawdown(preset.goalType, preset.defaultPayoutYears)
      ? eYear + preset.defaultPayoutYears
      : eYear;
    setSelectedPresetId(preset.id);
    setName(preset.label);
    setGoalType(preset.goalType);
    setMotif(preset.motif);
    setDurationMonths(nextMonths);
    setEndDate(nextEnd);
    setPayoutDurationYears(preset.defaultPayoutYears);
    setBaseTargetNeed(preset.defaultTargetToday);
    setInflationRate(preset.defaultInflation);
    setPostRetirementInflationRate(preset.defaultPostInflation ?? preset.defaultInflation);
    setEquityReturn(preset.defaultEqReturn);
    setDebtReturn(preset.defaultDebtReturn);
    setMonthlySip(preset.defaultSip);
    setStepUpTiers(
      buildDefaultStepUpSchedule(preset.goalType, sYear, presetSipEndYear, preset.defaultStepUp)
    );
    setCustomBlocks(null);
    setRiskProfile('BALANCED');
    setEmergencyTopUpMode('STANDARD_SIP');
    setIsCompletedSavings(false);
    setFundingStrategy('FULL_FUNDING');
    setTotalEstimatedCost(preset.defaultTargetToday);
    setRequiredFundingPercent(100);
    setExternalFundingAmount(0);
    setFundingSources([]);
  };

  const applyFundingStrategy = (next: FundingStrategy) => {
    setFundingStrategy(next);
    const effectiveCost = Math.max(baseTargetNeed, totalEstimatedCost || baseTargetNeed);

    if (next === 'ALREADY_FUNDED') {
      setTotalEstimatedCost(effectiveCost);
      setRequiredFundingPercent(100);
      setExternalFundingAmount(0);
      applyCompletedSavingsToggle(true);
      return;
    }

    if (isCompletedSavings) {
      applyCompletedSavingsToggle(false);
    }

    if (next === 'FULL_FUNDING') {
      setTotalEstimatedCost(effectiveCost);
      setRequiredFundingPercent(100);
      setExternalFundingAmount(0);
      setBaseTargetNeed(effectiveCost);
    } else if (next === 'DOWN_PAYMENT') {
      const pct =
        requiredFundingPercent > 0 && requiredFundingPercent < 100
          ? requiredFundingPercent
          : 20;
      const req = Math.max(10000, Math.round((effectiveCost * pct) / 100));
      setTotalEstimatedCost(effectiveCost);
      setRequiredFundingPercent(pct);
      setBaseTargetNeed(req);
      setExternalFundingAmount(Math.max(0, effectiveCost - req));
      setFundingSources((prev) => (prev.length > 0 ? prev : ['Loan']));
    } else if (next === 'PARTIAL_FUNDING') {
      const pct =
        requiredFundingPercent > 0 && requiredFundingPercent < 100
          ? requiredFundingPercent
          : 50;
      const req = Math.max(10000, Math.round((effectiveCost * pct) / 100));
      setTotalEstimatedCost(effectiveCost);
      setRequiredFundingPercent(pct);
      setBaseTargetNeed(req);
      setExternalFundingAmount(Math.max(0, effectiveCost - req));
    } else if (next === 'HYBRID_FUNDING') {
      const ext = Math.min(externalFundingAmount, Math.max(0, effectiveCost - 10000));
      const req = Math.max(10000, effectiveCost - ext);
      setTotalEstimatedCost(effectiveCost);
      setExternalFundingAmount(ext);
      setBaseTargetNeed(req);
      setRequiredFundingPercent(effectiveCost > 0 ? Math.round((req / effectiveCost) * 100) : 100);
    }
  };

  const toggleFundingSource = (src: string) => {
    setFundingSources((prev) =>
      prev.includes(src) ? prev.filter((item) => item !== src) : [...prev, src]
    );
  };

  const applyCompletedSavingsToggle = (enabled: boolean) => {
    setIsCompletedSavings(enabled);
    if (enabled) {
      if (startingCorpus === 0) {
        setStartingDebtCorpus(Math.max(0, baseTargetNeed));
      }
      setMonthlySip(0);
      setInflationRate(0);
      setStepUpTiers(
        buildDefaultStepUpSchedule(goalType, startYear, targetYear, 0)
      );
    } else {
      setInflationRate(6);
      setStepUpTiers(
        buildDefaultStepUpSchedule(goalType, startYear, targetYear, 5)
      );
    }
  };

  const handleStartDateChange = (nextStart: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextStart)) return;
    syncTimeline(nextStart, durationMonths);
  };

  const handleDurationChange = (yrs: number, mos: number) => {
    const safeYrs = Math.max(0, Math.min(45, Math.round(yrs)));
    const safeMos = Math.max(0, Math.min(11, Math.round(mos)));
    const total = Math.max(1, safeYrs * 12 + safeMos);
    syncTimeline(startDate, total);
  };

  const handleEndDateChange = (nextEnd: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextEnd) || nextEnd < startDate) return;
    const nextMonths = calculateDurationMonthsFromDates(startDate, nextEnd);
    syncTimeline(startDate, nextMonths, nextEnd);
  };

  const resolvedTimeline = useMemo(
    () =>
      resolveGoalTimeline({
        type: goalType,
        startDate,
        endDate,
        durationMonths,
        durationYears,
        startYear,
        targetYear,
        currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
        lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
        payoutDurationYears: goalType === 'RETIREMENT' ? 1 : payoutDurationYears,
        sipControl: { sipDayOfMonth },
      }),
    [
      goalType,
      startDate,
      endDate,
      durationMonths,
      durationYears,
      startYear,
      targetYear,
      currentAge,
      lifeExpectancy,
      payoutDurationYears,
      sipDayOfMonth,
    ]
  );

  const baseGlidePath = useMemo(() => {
    const base = buildDefaultGlidePath({
      type: goalType,
      startYear,
      targetYear,
      startDate,
      endDate,
      durationMonths,
      durationYears,
      currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
      retirementAge:
        goalType === 'RETIREMENT'
          ? currentAge + Math.max(1, resolvedTimeline.periods.length)
          : undefined,
      lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
      payoutDurationYears: goalType === 'RETIREMENT' ? 1 : payoutDurationYears,
      equityReturnAssumption: equityReturn,
      debtReturnAssumption: debtReturn,
    });

    if (goalType === 'EMERGENCY' || goalType === 'INSURANCE' || riskProfile === 'BALANCED') {
      return base;
    }

    const shift = riskProfile === 'GROWTH' ? 10 : -10;
    return base.map((entry) => {
      if (entry.equityPercent === 0) return entry;
      const eq = Math.max(0, Math.min(85, entry.equityPercent + shift));
      return {
        ...entry,
        equityPercent: eq,
        debtPercent: 100 - eq,
      };
    });
  }, [
    goalType,
    startYear,
    targetYear,
    startDate,
    endDate,
    durationMonths,
    durationYears,
    resolvedTimeline.periods.length,
    currentAge,
    lifeExpectancy,
    payoutDurationYears,
    equityReturn,
    debtReturn,
    riskProfile,
  ]);

  const activeBlocks = useMemo(
    () => customBlocks ?? extractAllocationBlocks(baseGlidePath),
    [customBlocks, baseGlidePath]
  );

  const glidePath = useMemo(() => {
    if (!customBlocks) return baseGlidePath;
    return applyAllocationBlocksToGlidePath(baseGlidePath, customBlocks);
  }, [baseGlidePath, customBlocks]);

  const updateBlock = (idx: number, patch: Partial<AllocationBlock>) => {
    const next = activeBlocks.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    setCustomBlocks(next);
  };

  const preview = useMemo(() => {
    const tempGoal: GoalDoc = {
      _id: 'wizard-preview',
      name: name.trim() || 'Financial Goal',
      type: goalType,
      startYear,
      targetYear,
      startDate,
      endDate,
      durationMonths,
      durationYears,
      currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
      retirementAge:
        goalType === 'RETIREMENT'
          ? currentAge + Math.max(1, resolvedTimeline.periods.length)
          : undefined,
      lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
      startingCorpus,
      startingEquityCorpus,
      startingDebtCorpus,
      initialMonthlySip: Math.max(0, monthlySip),
      baseTargetNeed: Math.max(10000, baseTargetNeed),
      inflationRate,
      postRetirementInflationRate:
        goalType === 'RETIREMENT' ? postRetirementInflationRate : undefined,
      payoutDurationYears: goalType === 'RETIREMENT' ? 1 : payoutDurationYears,
      ...(goalType === 'EMERGENCY' ? { emergencyTopUpMode } : {}),
      ...(goalType === 'CUSTOM' && isCompletedSavings ? { isCompletedSavings: true } : {}),
      stepUpSchedule: stepUpTiers,
      equityReturnAssumption: equityReturn,
      debtReturnAssumption: debtReturn,
      rebalanceDriftThreshold: 5,
      glidePath,
      sipControl: {
        status: 'ACTIVE',
        currentMonthlySip: Math.max(0, monthlySip),
        sipDayOfMonth,
        effectiveFromDate: startDate,
        pausedFrom: null,
        pausedUntil: null,
        skippedMonths: [],
      },
      createdAt: '',
      updatedAt: '',
    };

    // During goal creation, startingCorpus represents the Year-1 opening balance
    // (there are no executed live holdings in the ledger yet, so actualEquity/Debt must be 0
    // to ensure Year 1 compounds startingCorpus + Year 1 SIPs just like the MIN SIP solver).
    const result = calculateGoalProjection({
      goal: tempGoal,
      actualAnnualInflowsByYear: {},
      actualEquityValue: 0,
      actualDebtValue: 0,
      currentYear: new Date().getFullYear(),
    });

    const effectiveCoverage = getEffectiveGoalCoverage(result);
    const targetCorpus = effectiveCoverage.targetCorpus;
    const totalPlannedInvested = result.rows
      .filter((r) => r.phase === 'ACCUMULATION' || result.sipContinuesDuringDrawdown)
      .reduce((sum, r) => sum + r.plannedYearlySip, Math.max(0, startingCorpus));

    const firstRow = result.rows[0];

    return {
      result,
      targetCorpus,
      recommendedSip: result.minStartingMonthlySipRequired,
      effectiveProjectedCorpus: effectiveCoverage.effectiveProjectedCorpus,
      drawdownSipPresentValue: effectiveCoverage.drawdownSipPresentValue,
      surplusOrShortfall: effectiveCoverage.surplusOrShortfall,
      coveragePercent: effectiveCoverage.coveragePercent,
      totalPlannedInvested,
      drawdownSipNominalTotal: effectiveCoverage.drawdownSipNominalTotal,
      firstYearEquitySip: firstRow?.targetEquityMonthlySip ?? 0,
      firstYearDebtSip: firstRow?.targetDebtMonthlySip ?? 0,
      firstYearBlendedReturn: firstRow?.blendedReturnPercent ?? 0,
    };
  }, [
    name,
    goalType,
    startYear,
    targetYear,
    startDate,
    endDate,
    durationMonths,
    durationYears,
    sipDayOfMonth,
    resolvedTimeline.periods.length,
    currentAge,
    lifeExpectancy,
    payoutDurationYears,
    startingEquityCorpus,
    startingDebtCorpus,
    monthlySip,
    baseTargetNeed,
    inflationRate,
    postRetirementInflationRate,
    stepUpTiers,
    equityReturn,
    debtReturn,
    glidePath,
    emergencyTopUpMode,
    isCompletedSavings,
  ]);

  if (!open) return null;

  const handleCreate = () =>
    runCreateLocked(async () => {
      setError(null);
      setSubmitting(true);
      try {
        const created = await api.createGoal({
          name: name.trim() || 'Financial Goal',
          type: goalType,
          startYear,
          targetYear,
          startDate,
          endDate,
          durationMonths,
          durationYears,
          currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
          retirementAge:
            goalType === 'RETIREMENT'
              ? currentAge + Math.max(1, resolvedTimeline.periods.length)
              : undefined,
          lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
          startingCorpus,
          startingEquityCorpus,
          startingDebtCorpus,
          initialMonthlySip: Math.max(0, monthlySip),
          baseTargetNeed: Math.max(10000, baseTargetNeed),
          inflationRate,
          postRetirementInflationRate:
            goalType === 'RETIREMENT' ? postRetirementInflationRate : undefined,
          payoutDurationYears: goalType === 'RETIREMENT' ? 1 : payoutDurationYears,
          ...(goalType === 'EMERGENCY' ? { emergencyTopUpMode } : {}),
          ...(goalType === 'CUSTOM'
            ? {
                isCompletedSavings: fundingStrategy === 'ALREADY_FUNDED' || isCompletedSavings,
                fundingStrategy,
                totalEstimatedCost: Math.max(baseTargetNeed, totalEstimatedCost || baseTargetNeed),
                requiredFundingPercent,
                externalFundingAmount: Math.max(0, externalFundingAmount),
                fundingSources,
              }
            : {}),
          stepUpSchedule: stepUpTiers,
          equityReturnAssumption: equityReturn,
          debtReturnAssumption: debtReturn,
          rebalanceDriftThreshold: 5,
          glidePath,
          sipControl: {
            status: 'ACTIVE',
            currentMonthlySip: Math.max(0, monthlySip),
            sipDayOfMonth,
            effectiveFromDate: startDate,
            pausedFrom: null,
            pausedUntil: null,
            skippedMonths: [],
          },
        });
        await onCreated(created);
        setStep(0);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save goal');
      } finally {
        setSubmitting(false);
      }
    });

  const yearsHorizon = Math.max(1, resolvedTimeline.periods.length);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/75 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Plan a new financial goal"
    >
      <div className="w-full sm:max-w-3xl max-h-[94vh] flex flex-col border-[3px] border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)] overflow-hidden">
        {/* Top Bar on Ink + Segmented Lime Stepper */}
        <div className="on-ink px-5 sm:px-7 pt-5 pb-4 border-b-[3px] border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] shrink-0">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <GoalIllustration motif={motif} size={40} />
              <div className="min-w-0">
                <p className="font-mono text-xs uppercase tracking-wider text-[var(--lime)]">
                  STEP {step + 1} / {STEP_LABELS.length} · {STEP_LABELS[step]}
                </p>
                <h2 className="poster-display text-2xl uppercase truncate">
                  {step === 0 ? 'PLAN A NEW LIFE GOAL' : name || 'NEW FINANCIAL GOAL'}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close goal wizard"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-7 gap-1.5" aria-hidden="true">
            {STEP_LABELS.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => idx <= step && setStep(idx)}
                title={label}
                className={`h-2 ${
                  idx < step
                    ? 'bg-[var(--lime)] cursor-pointer'
                    : idx === step
                      ? 'bg-[var(--vermilion)]'
                      : 'bg-[#33332E]'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-6 space-y-6">
          {error && (
            <div className="p-3.5 border-2 border-[var(--ink)] bg-[var(--yellow)] font-mono text-xs font-medium text-[var(--loss)]">
              ▼ {error}
            </div>
          )}

          {/* STEP 1: Choose Goal */}
          {step === 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {GOAL_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => selectPreset(preset)}
                    className={`text-left p-3.5 border-2 border-[var(--ink)] min-h-[44px] flex items-center gap-3 transition-colors ${
                      active
                        ? 'bg-[var(--lime)] text-[var(--ink)]'
                        : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--mint)]'
                    }`}
                  >
                    <GoalIllustration motif={preset.motif} size={40} />
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold uppercase truncate">{preset.label}</p>
                      <p className="font-mono text-[11px] uppercase">{preset.meta}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* STEP 2: Target & Timeline */}
          {step === 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block font-mono text-xs uppercase mb-1.5">GOAL NAME</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Retirement, Child UG, Home..."
                  className="poster-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              {goalType === 'CUSTOM' && (
                <div className="sm:col-span-2 p-3 border-2 border-[var(--ink)] bg-[var(--mint)] space-y-2">
                  <span className="block font-mono text-[11px] font-extrabold uppercase">
                    HOW WILL YOU FUND IT?
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    {(
                      [
                        { id: 'FULL_FUNDING', label: 'Full', hint: 'Save 100%' },
                        { id: 'DOWN_PAYMENT', label: 'Down Payment', hint: 'Part + loan' },
                        { id: 'PARTIAL_FUNDING', label: 'Partial', hint: 'Custom %' },
                        { id: 'ALREADY_FUNDED', label: 'Already Funded', hint: '₹0 SIP' },
                        { id: 'HYBRID_FUNDING', label: 'Hybrid', hint: 'Mix sources' },
                      ] as Array<{ id: FundingStrategy; label: string; hint: string }>
                    ).map((opt) => {
                      const active = fundingStrategy === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => applyFundingStrategy(opt.id)}
                          className={`px-2 py-1.5 border-2 border-[var(--ink)] text-left font-mono transition-colors ${
                            active
                              ? 'bg-[var(--ink)] text-[var(--lime)]'
                              : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                          }`}
                        >
                          <span className="block text-[10px] font-extrabold uppercase leading-tight">
                            {opt.label}
                          </span>
                          <span className="block text-[9px] opacity-80 leading-tight">
                            {opt.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {goalType !== 'RETIREMENT' &&
                !(goalType === 'CUSTOM' && fundingStrategy === 'ALREADY_FUNDED') && (
                <div className="sm:col-span-2">
                  <label className="block font-mono text-xs uppercase mb-1.5">
                    SPEND / WITHDRAWAL DURATION (AFTER END DATE)
                  </label>
                  <div className="grid grid-cols-5 gap-2">
                    {[
                      { yrs: 1, label: '1-TIME' },
                      { yrs: 2, label: '2 YRS' },
                      { yrs: 3, label: '3 YRS' },
                      { yrs: 4, label: '4 YRS' },
                      { yrs: 5, label: '5 YRS' },
                    ].map((opt) => (
                      <button
                        key={opt.yrs}
                        type="button"
                        onClick={() => {
                          setPayoutDurationYears(opt.yrs);
                          const sipEndY = doesSipContinueDuringDrawdown(goalType, opt.yrs)
                            ? targetYear + opt.yrs
                            : targetYear;
                          setStepUpTiers(
                            buildDefaultStepUpSchedule(
                              goalType,
                              startYear,
                              sipEndY,
                              stepUpTiers[0]?.stepUpPercent
                            )
                          );
                          setCustomBlocks(null);
                        }}
                        className={`min-h-[44px] px-2 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                          payoutDurationYears === opt.yrs
                            ? 'bg-[var(--ink)] text-[var(--lime)]'
                            : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {goalType === 'CUSTOM' &&
              (fundingStrategy === 'DOWN_PAYMENT' ||
                fundingStrategy === 'PARTIAL_FUNDING' ||
                fundingStrategy === 'HYBRID_FUNDING') ? (
                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 border-2 border-[var(--ink)] bg-[var(--paper)]">
                  <div>
                    <label className="block font-mono text-xs uppercase mb-1">
                      TOTAL PRICE (₹)
                    </label>
                    <input
                      type="number"
                      min={10000}
                      step={50000}
                      value={totalEstimatedCost}
                      onChange={(e) => {
                        const nextCost = Math.max(0, Number(e.target.value) || 0);
                        setTotalEstimatedCost(nextCost);
                        if (fundingStrategy === 'HYBRID_FUNDING') {
                          const ext = Math.min(externalFundingAmount, nextCost);
                          const req = Math.max(0, nextCost - ext);
                          setExternalFundingAmount(ext);
                          setBaseTargetNeed(req);
                          setRequiredFundingPercent(
                            nextCost > 0 ? Math.round((req / nextCost) * 100) : 100
                          );
                        } else {
                          const req = Math.round((nextCost * requiredFundingPercent) / 100);
                          setBaseTargetNeed(req);
                          setExternalFundingAmount(Math.max(0, nextCost - req));
                        }
                      }}
                      className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
                    />
                    <p className="font-mono text-[10px] mt-1 opacity-75 tabular-nums">
                      {formatINR(totalEstimatedCost, currencyFormat)}
                    </p>
                  </div>

                  {fundingStrategy !== 'HYBRID_FUNDING' ? (
                    <div>
                      <label className="block font-mono text-xs uppercase mb-1">
                        {fundingStrategy === 'DOWN_PAYMENT' ? 'DOWN PAYMENT (%)' : 'YOUR SHARE (%)'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={requiredFundingPercent}
                        onChange={(e) => {
                          const pct = Math.max(1, Math.min(100, Number(e.target.value) || 0));
                          const req = Math.round((totalEstimatedCost * pct) / 100);
                          setRequiredFundingPercent(pct);
                          setBaseTargetNeed(req);
                          setExternalFundingAmount(Math.max(0, totalEstimatedCost - req));
                        }}
                        className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
                      />
                      <p className="font-mono text-[10px] mt-1 opacity-75 tabular-nums">
                        {fundingStrategy === 'DOWN_PAYMENT' ? 'Loan' : 'Other'}:{' '}
                        {formatINR(externalFundingAmount, currencyFormat)}
                      </p>
                    </div>
                  ) : (
                    <div>
                      <label className="block font-mono text-xs uppercase mb-1">
                        LOAN / OTHER (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={25000}
                        value={externalFundingAmount}
                        onChange={(e) => {
                          const ext = Math.max(0, Number(e.target.value) || 0);
                          const req = Math.max(0, totalEstimatedCost - ext);
                          setExternalFundingAmount(ext);
                          setBaseTargetNeed(req);
                          setRequiredFundingPercent(
                            totalEstimatedCost > 0
                              ? Math.round((req / totalEstimatedCost) * 100)
                              : 100
                          );
                        }}
                        className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
                      />
                      <p className="font-mono text-[10px] mt-1 opacity-75 tabular-nums">
                        {formatINR(externalFundingAmount, currencyFormat)}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-col justify-center px-3 py-2 border-2 border-[var(--ink)] bg-[var(--lime)]">
                    <span className="font-mono text-[10px] font-bold uppercase">
                      YOUR GOAL TARGET
                    </span>
                    <strong className="font-mono text-lg leading-tight tabular-nums">
                      {formatINR(baseTargetNeed, currencyFormat)}
                    </strong>
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">
                      {requiredFundingPercent}% of total
                    </span>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block font-mono text-xs uppercase mb-1.5">
                    {goalType === 'RETIREMENT'
                      ? 'ANNUAL EXPENSE TODAY (₹)'
                      : payoutDurationYears > 1
                        ? 'ANNUAL COST TODAY (₹/YR)'
                        : goalType === 'CUSTOM' && fundingStrategy === 'ALREADY_FUNDED'
                          ? 'SAVED GOAL AMOUNT (₹)'
                          : 'COST TODAY (₹)'}
                  </label>
                  <input
                    type="number"
                    min={10000}
                    step={50000}
                    value={baseTargetNeed}
                    onChange={(e) => {
                      const v = Math.max(10000, Number(e.target.value) || 0);
                      setBaseTargetNeed(v);
                      if (goalType === 'CUSTOM') {
                        setTotalEstimatedCost(v);
                        setExternalFundingAmount(0);
                        setRequiredFundingPercent(100);
                      }
                    }}
                    className="poster-input w-full px-3.5 py-2.5 text-sm font-mono tabular-nums"
                  />
                  <p className="font-mono text-[11px] mt-1 tabular-nums">
                    {formatINR(baseTargetNeed, currencyFormat)}
                    {goalType !== 'RETIREMENT' && payoutDurationYears > 1
                      ? ` × ${payoutDurationYears} YRS`
                      : ''}
                  </p>
                </div>
              )}

              <div className="sm:col-span-2 p-4 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-extrabold uppercase">
                    INVESTMENT TIMELINE & CUSTOM START DATE
                  </span>
                  <span className="font-mono text-[11px] uppercase px-2 py-0.5 border border-[var(--ink)] bg-[var(--yellow)] tabular-nums">
                    {resolvedTimeline.durationLabel} · {resolvedTimeline.investmentMonths} MONTHS
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">START DATE</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => handleStartDateChange(e.target.value)}
                      className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">
                      DURATION (YRS / MOS)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        aria-label="Duration years"
                        min={0}
                        max={45}
                        value={wholeDurationYears}
                        onChange={(e) =>
                          handleDurationChange(Number(e.target.value) || 0, remainderDurationMonths)
                        }
                        className="poster-input w-full px-2.5 py-2 text-sm font-mono tabular-nums"
                        placeholder="Yrs"
                      />
                      <input
                        type="number"
                        aria-label="Duration extra months"
                        min={0}
                        max={11}
                        value={remainderDurationMonths}
                        onChange={(e) =>
                          handleDurationChange(wholeDurationYears, Number(e.target.value) || 0)
                        }
                        className="poster-input w-full px-2.5 py-2 text-sm font-mono tabular-nums"
                        placeholder="Mos"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">
                      {goalType === 'RETIREMENT'
                        ? `END / RETIRE DATE (AGE ${currentAge + yearsHorizon})`
                        : 'END DATE'}
                    </label>
                    <input
                      type="date"
                      min={startDate}
                      value={endDate}
                      onChange={(e) => handleEndDateChange(e.target.value)}
                      className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>

                <input
                  type="range"
                  aria-label="Goal duration slider in years"
                  min={1}
                  max={35}
                  value={Math.max(1, Math.min(35, wholeDurationYears || 1))}
                  onChange={(e) => handleDurationChange(Number(e.target.value), 0)}
                  className="w-full wealth-slider"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase tabular-nums pt-1 border-t border-[var(--ink)]/25">
                  <span>
                    {formatDateShort(resolvedTimeline.startDate)} → {formatDateShort(resolvedTimeline.endDate)}
                  </span>
                  <span>
                    FIRST SIP: {formatDateShort(resolvedTimeline.firstSipDate)}
                    {resolvedTimeline.rebalanceDates.length > 0
                      ? ` · REBALANCE ${formatDateShort(resolvedTimeline.rebalanceDates[0])}`
                      : ''}
                  </span>
                </div>
                {goalType !== 'RETIREMENT' &&
                  payoutDurationYears > 1 &&
                  resolvedTimeline.drawdownPeriods.length > 0 && (
                    <div className="p-2.5 bg-[var(--yellow)] border-2 border-[var(--ink)] font-mono text-[11px] uppercase tabular-nums">
                      <strong>{payoutDurationYears}-YR SPEND PHASE:</strong>{' '}
                      {formatDateShort(resolvedTimeline.drawdownPeriods[0].periodStartDate)} →{' '}
                      {formatDateShort(
                        resolvedTimeline.drawdownPeriods[resolvedTimeline.drawdownPeriods.length - 1]
                          .periodEndDate
                      )}{' '}
                      · SIP CONTINUES THROUGH{' '}
                      {formatDateShort(resolvedTimeline.sipEndDate ?? resolvedTimeline.endDate)} (
                      {resolvedTimeline.totalSipMonths ?? resolvedTimeline.investmentMonths} SIPs TOTAL)
                    </div>
                  )}
              </div>

              <div>
                <p className="block font-mono text-xs font-extrabold uppercase mb-1.5">
                  EXISTING BALANCES — ENTER EQUITY AND DEBT
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-mono text-xs font-bold uppercase mb-1">
                      EXISTING EQUITY (₹)
                    </label>
                    <input
                      type="number"
                      aria-label="Existing equity corpus in rupees"
                      min={0}
                      step={25000}
                      value={startingEquityCorpus}
                      onChange={(e) =>
                        setStartingEquityCorpus(Math.max(0, Number(e.target.value) || 0))
                      }
                      className="poster-input w-full px-3.5 py-2.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-xs font-bold uppercase mb-1">
                      EXISTING DEBT (₹)
                    </label>
                    <input
                      type="number"
                      aria-label="Existing debt corpus in rupees"
                      min={0}
                      step={25000}
                      value={startingDebtCorpus}
                      onChange={(e) =>
                        setStartingDebtCorpus(Math.max(0, Number(e.target.value) || 0))
                      }
                      className="poster-input w-full px-3.5 py-2.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
                <p className="mt-1 font-mono text-[11px] uppercase tabular-nums">
                  TOTAL {formatINR(startingCorpus, currencyFormat)}
                  {startingCorpus > 0 && (
                    <>
                      {' · '}
                      {preview.result.rebalancing.driftAlert
                        ? preview.result.rebalancing.actionSummary
                        : 'ON TARGET — NO REBALANCE'}
                    </>
                  )}
                </p>

                {goalType === 'EMERGENCY' && (
                  <div className="mt-3 p-3 border-2 border-[var(--ink)] bg-[var(--mint)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-extrabold uppercase">
                        {startingCorpus >= baseTargetNeed
                          ? '● GOAL AMOUNT REACHED — INFLATION MATCH MODE'
                          : 'ALREADY REACHED THIS GOAL AMOUNT?'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (startingCorpus < baseTargetNeed) {
                            setStartingDebtCorpus(Math.max(0, baseTargetNeed - startingEquityCorpus));
                          }
                          setMonthlySip(0);
                          setEmergencyTopUpMode('ANNUAL_LUMP_SUM');
                        }}
                        className="px-2.5 py-1 border-2 border-[var(--ink)] bg-[var(--lime)] font-mono text-[11px] font-extrabold uppercase"
                      >
                        {startingCorpus >= baseTargetNeed
                          ? 'MATCH INFLATION ONLY (₹0 SIP)'
                          : `SET ${formatINR(baseTargetNeed, currencyFormat)} FUNDED`}
                      </button>
                    </div>
                    <p className="font-mono text-[11px]">
                      Choose One-Time Annual Lump Sum (₹0 monthly SIP) or a small Monthly SIP in Step 5 to keep up with {inflationRate}% inflation each year.
                    </p>
                  </div>
                )}

                {goalType === 'CUSTOM' && (() => {
                  const remainingToFund = Math.max(0, baseTargetNeed - startingCorpus);
                  const showSources = fundingStrategy !== 'FULL_FUNDING';
                  const SOURCE_OPTIONS = [
                    'Savings',
                    'FD',
                    'Mutual Funds',
                    'EPF / PPF',
                    'Loan',
                    'Bonus',
                  ];
                  return (
                    <div className="mt-3 p-3 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase tabular-nums">
                        <span>
                          <strong>GOAL {formatINR(baseTargetNeed, currencyFormat)}</strong>
                          {' − '}
                          SAVED {formatINR(startingCorpus, currencyFormat)}
                          {' = '}
                          <strong className="px-1.5 py-0.5 border border-[var(--ink)] bg-[var(--lime)]">
                            {fundingStrategy === 'ALREADY_FUNDED' || remainingToFund === 0
                              ? '₹0 TO INVEST'
                              : `TO INVEST ${formatINR(remainingToFund, currencyFormat)}`}
                          </strong>
                        </span>
                        {externalFundingAmount > 0 && (
                          <span className="opacity-75">
                            Loan / Other: {formatINR(externalFundingAmount, currencyFormat)}
                          </span>
                        )}
                      </div>

                      {fundingStrategy === 'ALREADY_FUNDED' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                          <span>✓ Tracked with ₹0 monthly SIP and no forced allocation.</span>
                          {startingCorpus > 0 && startingCorpus !== baseTargetNeed && (
                            <button
                              type="button"
                              onClick={() => {
                                setBaseTargetNeed(startingCorpus);
                                setTotalEstimatedCost(startingCorpus);
                              }}
                              className="px-2 py-0.5 border border-[var(--ink)] bg-[var(--yellow)] font-extrabold uppercase"
                            >
                              MATCH SAVED ({formatINR(startingCorpus, currencyFormat)})
                            </button>
                          )}
                        </div>
                      )}

                      {showSources && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--ink)]/20">
                          <span className="font-mono text-[10px] font-bold uppercase mr-1 opacity-75">
                            SOURCES:
                          </span>
                          {SOURCE_OPTIONS.map((src) => {
                            const selected = fundingSources.includes(src);
                            return (
                              <button
                                key={src}
                                type="button"
                                onClick={() => toggleFundingSource(src)}
                                className={`px-2 py-0.5 border border-[var(--ink)] font-mono text-[10px] font-bold uppercase ${
                                  selected
                                    ? 'bg-[var(--ink)] text-[var(--lime)]'
                                    : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                                }`}
                              >
                                {selected ? '✓ ' : ''}
                                {src}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {goalType === 'RETIREMENT' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">AGE NOW</label>
                    <input
                      type="number"
                      min={18}
                      max={75}
                      value={currentAge}
                      onChange={(e) => {
                        setCurrentAge(Number(e.target.value) || 25);
                        setCustomBlocks(null);
                      }}
                      className="poster-input w-full px-3 py-2.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">LIVE TILL</label>
                    <input
                      type="number"
                      min={65}
                      max={100}
                      value={lifeExpectancy}
                      onChange={(e) => {
                        setLifeExpectancy(Number(e.target.value) || 85);
                        setCustomBlocks(null);
                      }}
                      className="poster-input w-full px-3 py-2.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Inflation */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="p-5 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-5">
                <div className="space-y-3">
                  <div className="flex items-baseline justify-between">
                    <span className="font-mono text-xs uppercase">
                      {goalType === 'RETIREMENT' ? 'PRE-RETIREMENT INFLATION' : 'INFLATION RATE'}
                    </span>
                    <span className="poster-stat-value">{inflationRate.toFixed(1)}%</span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={14}
                    step={0.5}
                    value={inflationRate}
                    onChange={(e) => setInflationRate(Number(e.target.value))}
                    className="w-full wealth-slider"
                  />
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { label: '5%', val: 5 },
                      { label: '6% CPI', val: 6 },
                      { label: '8%', val: 8 },
                      { label: '10% EDU', val: 10 },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setInflationRate(opt.val)}
                        className={`min-h-[44px] px-2.5 text-xs font-mono font-medium uppercase border-2 border-[var(--ink)] ${
                          inflationRate === opt.val
                            ? 'bg-[var(--ink)] text-[var(--lime)]'
                            : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {goalType === 'RETIREMENT' && (
                  <div className="pt-4 border-t-2 border-[var(--ink)] space-y-2.5">
                    <div className="flex items-baseline justify-between">
                      <span className="font-mono text-xs uppercase">POST-RETIREMENT INFLATION</span>
                      <span className="poster-stat-value">
                        {postRetirementInflationRate.toFixed(1)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={10}
                      step={0.5}
                      value={postRetirementInflationRate}
                      onChange={(e) => setPostRetirementInflationRate(Number(e.target.value))}
                      className="w-full wealth-slider"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 bg-[var(--mint)] border-2 border-[var(--ink)] font-mono tabular-nums">
                <div>
                  <p className="text-[11px] uppercase">
                    {goalType === 'RETIREMENT'
                      ? `1ST-YR EXP (${targetYear})`
                      : payoutDurationYears > 1
                        ? `YR 1 OUTFLOW (${targetYear})`
                        : 'TODAY'}
                  </p>
                  <p className="mt-1 poster-display text-2xl">
                    {formatINR(
                      goalType === 'RETIREMENT' || payoutDurationYears > 1
                        ? preview.result.firstYearRetirementExpense
                        : baseTargetNeed,
                      currencyFormat
                    )}
                  </p>
                </div>
                {goalType === 'RETIREMENT' && (
                  <div>
                    <p className="text-[11px] uppercase">POST-RET REAL RET</p>
                    <p className="mt-1 poster-display text-2xl">
                      {preview.result.postRetirementRealReturn >= 0 ? '+' : ''}
                      {preview.result.postRetirementRealReturn.toFixed(2)}%
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-[11px] uppercase">CORPUS NEEDED ({targetYear})</p>
                  <p className="mt-1 poster-display text-2xl">
                    {formatINR(preview.targetCorpus, currencyFormat)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: Returns */}
          {step === 3 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-5 border-2 border-[var(--ink)] bg-[var(--vermilion)] space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-xs uppercase font-medium">EQUITY RETURN</span>
                  <span className="poster-stat-value">{equityReturn.toFixed(1)}%</span>
                </div>
                <input
                  type="range"
                  min={7}
                  max={15}
                  step={0.5}
                  value={equityReturn}
                  onChange={(e) => {
                    setEquityReturn(Number(e.target.value));
                    setCustomBlocks(null);
                  }}
                  className="w-full wealth-slider"
                />
              </div>

              <div className="p-5 border-2 border-[var(--ink)] bg-[var(--lilac)] space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-xs uppercase font-medium">DEBT RETURN</span>
                  <span className="poster-stat-value">{debtReturn.toFixed(1)}%</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={9}
                  step={0.25}
                  value={debtReturn}
                  onChange={(e) => {
                    setDebtReturn(Number(e.target.value));
                    setCustomBlocks(null);
                  }}
                  className="w-full wealth-slider"
                />
              </div>
            </div>
          )}

          {/* STEP 5: SIP & Step-Up */}
          {step === 4 && (
            <div className="p-5 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">MONTHLY SIP (₹)</label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={monthlySip}
                      onChange={(e) => setMonthlySip(Math.max(0, Number(e.target.value) || 0))}
                      className="poster-input w-full sm:w-48 px-3.5 py-2.5 text-base font-mono font-medium tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-xs uppercase mb-1.5">SIP DAY (1–28)</label>
                    <input
                      type="number"
                      min={1}
                      max={28}
                      value={sipDayOfMonth}
                      onChange={(e) => {
                        setSipDayCustomized(true);
                        setSipDayOfMonth(Math.max(1, Math.min(28, Number(e.target.value) || 1)));
                      }}
                      className="poster-input w-24 px-3 py-2.5 text-base font-mono font-medium tabular-nums"
                    />
                  </div>
                </div>
                <div className="font-mono text-xs uppercase tabular-nums space-y-0.5 text-left sm:text-right">
                  <div>
                    YR 1: <strong>{formatINR(preview.firstYearEquitySip, 'FULL')}</strong> EQ ·{' '}
                    <strong>{formatINR(preview.firstYearDebtSip, 'FULL')}</strong> DEBT
                  </div>
                  <div className="text-[11px]">
                    FIRST SIP: <strong>{formatDateShort(resolvedTimeline.firstSipDate)}</strong> ·{' '}
                    <strong>{resolvedTimeline.totalSipMonths ?? resolvedTimeline.investmentMonths}</strong> SIPs TO{' '}
                    {formatDateShort(resolvedTimeline.sipEndDate ?? resolvedTimeline.endDate)}
                  </div>
                </div>
              </div>

              {/* Exact Solved Min SIP CTA / Emergency Inflation Mode / Completed Custom Savings */}
              {goalType === 'CUSTOM' && isCompletedSavings ? (
                <div className="p-4 bg-[var(--mint)] border-2 border-[var(--ink)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs uppercase tabular-nums">
                    <strong>● COMPLETED EXISTING SAVINGS — ₹0 MONTHLY SIP</strong>
                    <span>
                      SAVED {formatINR(startingCorpus, currencyFormat)} VS GOAL{' '}
                      {formatINR(baseTargetNeed, currencyFormat)}
                    </span>
                  </div>
                  <p className="font-mono text-xs tabular-nums">
                    Monthly SIP is ₹0/mo and no automated SIP schedule will be created. Saved holdings (
                    {formatINR(startingEquityCorpus, currencyFormat)} Equity +{' '}
                    {formatINR(startingDebtCorpus, currencyFormat)} Debt) stay tracked under this goal.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {monthlySip !== 0 && (
                      <button
                        type="button"
                        onClick={() => setMonthlySip(0)}
                        className="poster-btn-primary px-3 text-xs uppercase"
                      >
                        RESET SIP TO ₹0/MO
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => applyCompletedSavingsToggle(false)}
                      className="px-3 py-1.5 border-2 border-[var(--ink)] bg-[var(--paper)] font-mono text-xs font-extrabold uppercase hover:bg-[var(--yellow)]"
                    >
                      SWITCH TO MONTHLY SIP GOAL
                    </button>
                  </div>
                </div>
              ) : goalType === 'EMERGENCY' && preview.result.emergencyStatus?.isGoalAmountReached ? (
                <div className="p-4 bg-[var(--mint)] border-2 border-[var(--ink)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs uppercase tabular-nums">
                    <strong>● EMERGENCY GOAL REACHED — INFLATION PROTECTION</strong>
                    <span>
                      RETURN {preview.result.emergencyStatus.expectedReturnPercent.toFixed(1)}% VS{' '}
                      {preview.result.emergencyStatus.inflationRatePercent.toFixed(1)}% INFLATION
                    </span>
                  </div>
                  <p className="font-mono text-xs tabular-nums">
                    {preview.result.emergencyStatus.returnCoversInflation
                      ? `Debt return (${preview.result.emergencyStatus.expectedReturnPercent.toFixed(1)}%) beats ${preview.result.emergencyStatus.inflationRatePercent}% inflation — no monthly SIP or lump sum top-up needed.`
                      : `Inflation exceeds return — top up ${formatINR(preview.result.emergencyStatus.annualInflationTopUp, 'FULL')}/yr as a 1-time lump sum OR ${formatINR(preview.result.emergencyStatus.monthlyInflationTopUpSip, 'FULL')}/mo SIP.`}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEmergencyTopUpMode('ANNUAL_LUMP_SUM');
                        setMonthlySip(0);
                      }}
                      className={`p-3 border-2 border-[var(--ink)] text-left font-mono text-xs uppercase ${
                        emergencyTopUpMode === 'ANNUAL_LUMP_SUM'
                          ? 'bg-[var(--ink)] text-[var(--lime)]'
                          : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                      }`}
                    >
                      <div className="font-extrabold">ONE-TIME LUMP SUM / YR</div>
                      <div className="text-[11px] mt-0.5 tabular-nums">
                        ₹0/MO SIP ·{' '}
                        {preview.result.emergencyStatus.annualInflationTopUp > 0
                          ? `+${formatINR(preview.result.emergencyStatus.annualInflationTopUp, 'FULL')}/YR`
                          : '₹0 TOP-UP'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmergencyTopUpMode('AUTO_INFLATION_SIP');
                        setMonthlySip(preview.result.emergencyStatus!.monthlyInflationTopUpSip);
                      }}
                      className={`p-3 border-2 border-[var(--ink)] text-left font-mono text-xs uppercase ${
                        emergencyTopUpMode === 'AUTO_INFLATION_SIP'
                          ? 'bg-[var(--ink)] text-[var(--lime)]'
                          : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                      }`}
                    >
                      <div className="font-extrabold">CONTINUE INFLATION SIP</div>
                      <div className="text-[11px] mt-0.5 tabular-nums">
                        {formatINR(preview.result.emergencyStatus.monthlyInflationTopUpSip, 'FULL')}/MO SIP TO MATCH INFLATION
                      </div>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-[var(--yellow)] border-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-3">
                  <div className="font-mono text-xs uppercase tabular-nums">
                    MIN REQUIRED SIP: <strong>{formatINR(preview.recommendedSip, 'FULL')}/MO</strong>
                    {preview.result.existingCorpusFutureValue > 0 && (
                      <span>
                        {' '}
                        · EXISTING FV {formatINR(preview.result.existingCorpusFutureValue, currencyFormat)}
                      </span>
                    )}
                  </div>
                  {monthlySip !== preview.recommendedSip && (
                    <button
                      type="button"
                      onClick={() => setMonthlySip(preview.recommendedSip)}
                      className="poster-btn-primary px-4 text-xs uppercase whitespace-nowrap shrink-0"
                    >
                      APPLY MIN SIP
                    </button>
                  )}
                </div>
              )}

              {/* Tiered Step-Up Schedule Editor */}
              <div className="pt-2 border-t-2 border-[var(--ink)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-extrabold uppercase">STEP-UP TIERS</span>
                  <button
                    type="button"
                    onClick={() => {
                      const lastTo = stepUpTiers[stepUpTiers.length - 1]?.toYear ?? startYear;
                      setStepUpTiers([
                        ...stepUpTiers,
                        {
                          fromYear: Math.min(targetYear, lastTo + 1),
                          toYear: targetYear,
                          stepUpPercent: 5,
                        },
                      ]);
                    }}
                    className="poster-btn-secondary inline-flex items-center gap-1 px-3 text-xs uppercase"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    ADD TIER
                  </button>
                </div>

                <div className="space-y-2">
                  {stepUpTiers.map((tier, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-end text-xs">
                      <div className="col-span-4">
                        <label className="block font-mono text-[10px] uppercase mb-0.5">FROM</label>
                        <input
                          type="number"
                          value={tier.fromYear}
                          onChange={(e) => {
                            const next = [...stepUpTiers];
                            next[idx] = { ...tier, fromYear: Number(e.target.value) };
                            setStepUpTiers(next);
                          }}
                          className="poster-input w-full px-2.5 py-1 font-mono"
                        />
                      </div>
                      <div className="col-span-4">
                        <label className="block font-mono text-[10px] uppercase mb-0.5">TO</label>
                        <input
                          type="number"
                          value={tier.toYear}
                          onChange={(e) => {
                            const next = [...stepUpTiers];
                            next[idx] = { ...tier, toYear: Number(e.target.value) };
                            setStepUpTiers(next);
                          }}
                          className="poster-input w-full px-2.5 py-1 font-mono"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block font-mono text-[10px] uppercase mb-0.5">STEP %</label>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={tier.stepUpPercent}
                          onChange={(e) => {
                            const next = [...stepUpTiers];
                            next[idx] = { ...tier, stepUpPercent: Number(e.target.value) };
                            setStepUpTiers(next);
                          }}
                          className="poster-input w-full px-2.5 py-1 font-mono"
                        />
                      </div>
                      <div className="col-span-1 flex justify-end">
                        {stepUpTiers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setStepUpTiers(stepUpTiers.filter((_, i) => i !== idx))}
                            className="min-h-[44px] min-w-[36px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                            aria-label="Remove step-up tier"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: Glide Path Blocks */}
          {step === 5 && (
            <div className="space-y-4">
              {customBlocks && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setCustomBlocks(null)}
                    className="poster-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    RESET BLOCKS
                  </button>
                </div>
              )}

              {goalType !== 'EMERGENCY' && goalType !== 'INSURANCE' && (
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'CONSERVATIVE', label: 'CONSERVATIVE', desc: '-10% EQ' },
                      { id: 'BALANCED', label: 'BALANCED', desc: 'DEFAULT' },
                      { id: 'GROWTH', label: 'GROWTH', desc: '+10% EQ' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setRiskProfile(opt.id);
                        setCustomBlocks(null);
                      }}
                      className={`p-3 border-2 border-[var(--ink)] text-left min-h-[44px] ${
                        riskProfile === opt.id && !customBlocks
                          ? 'bg-[var(--ink)] text-[var(--lime)]'
                          : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                      }`}
                    >
                      <p className="text-xs font-extrabold uppercase">{opt.label}</p>
                      <p className="font-mono text-[11px] mt-0.5">{opt.desc}</p>
                    </button>
                  ))}
                </div>
              )}

              {/* Live Glide Chart on Ink */}
              <div className="on-ink p-4 bg-[var(--ink)] border-2 border-[var(--ink)]">
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={glidePath} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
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
                      <Area
                        type="stepAfter"
                        dataKey="equityPercent"
                        stackId="1"
                        name="Equity %"
                        stroke="#FF5A1F"
                        fill="#FF5A1F"
                        fillOpacity={0.85}
                      />
                      <Area
                        type="stepAfter"
                        dataKey="debtPercent"
                        stackId="1"
                        name="Debt %"
                        stroke="#C9B6FF"
                        fill="#C9B6FF"
                        fillOpacity={0.85}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Editable Multi-Year Allocation Blocks on Mint */}
              <div className="p-4 bg-[var(--mint)] border-2 border-[var(--ink)] overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[480px]">
                  <thead>
                    <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                      <th className="py-2 pr-3">YEARS</th>
                      <th className="py-2 px-2.5 text-right">EQUITY %</th>
                      <th className="py-2 px-2.5 text-right">DEBT %</th>
                      <th className="py-2 px-2.5 text-right">EQ RET %</th>
                      <th className="py-2 px-2.5 text-right">DEBT RET %</th>
                      <th className="py-2 pl-2.5 text-right">PORT %</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums">
                    {activeBlocks.map((b, idx) => {
                      const debtPct = 100 - b.equityPercent;
                      const portRet = computeBlendedReturn(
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
                          <td className="py-2 pr-3 whitespace-nowrap font-extrabold">
                            {b.fromYear} – {b.toYear}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={5}
                              value={b.equityPercent}
                              onChange={(e) =>
                                updateBlock(idx, {
                                  equityPercent: Math.max(
                                    0,
                                    Math.min(100, Number(e.target.value) || 0)
                                  ),
                                })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-2.5 text-right">{debtPct}%</td>
                          <td className="py-2 px-2.5 text-right">
                            <input
                              type="number"
                              step={0.5}
                              value={b.equityReturnPercent}
                              onChange={(e) =>
                                updateBlock(idx, { equityReturnPercent: Number(e.target.value) || 0 })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            <input
                              type="number"
                              step={0.5}
                              value={b.debtReturnPercent}
                              onChange={(e) =>
                                updateBlock(idx, { debtReturnPercent: Number(e.target.value) || 0 })
                              }
                              className="w-16 border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-right"
                            />
                          </td>
                          <td className="py-2 pl-2.5 text-right font-extrabold text-[var(--gain)]">
                            {portRet.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 7: Review */}
          {step === 6 && (
            <div className="p-5 border-[3px] border-[var(--ink)] bg-[var(--yellow)] space-y-5">
              <div className="flex items-center justify-between gap-4 pb-4 border-b-[3px] border-[var(--ink)]">
                <div className="flex items-center gap-3.5">
                  <GoalIllustration motif={motif} size={48} />
                  <div>
                    <h4 className="poster-display text-2xl uppercase">{name}</h4>
                    <p className="font-mono text-xs uppercase mt-0.5 tabular-nums">
                      {formatDateShort(resolvedTimeline.startDate)} → {formatDateShort(resolvedTimeline.endDate)} ·{' '}
                      {resolvedTimeline.durationLabel} ({resolvedTimeline.investmentMonths}M) · {inflationRate}% INF
                      {goalType !== 'RETIREMENT' && payoutDurationYears > 1
                        ? ` · ${payoutDurationYears}-YR SPEND${
                            resolvedTimeline.drawdownPeriods.length > 0
                              ? ` THROUGH ${formatDateShort(
                                  resolvedTimeline.drawdownPeriods[
                                    resolvedTimeline.drawdownPeriods.length - 1
                                  ].periodEndDate
                                )}`
                              : ''
                          }`
                        : ''}
                    </p>
                    <p className="font-mono text-[11px] uppercase mt-0.5 tabular-nums">
                      FIRST SIP: {formatDateShort(resolvedTimeline.firstSipDate)}
                      {resolvedTimeline.rebalanceDates.length > 0
                        ? ` · ANNUAL REBALANCING: ${resolvedTimeline.rebalanceDates
                            .slice(0, 3)
                            .map((d) => formatDateShort(d))
                            .join(', ')}${resolvedTimeline.rebalanceDates.length > 3 ? '…' : ''}`
                        : ' · 1-YR HORIZON'}
                    </p>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <p
                    className={`text-sm font-extrabold uppercase ${
                      preview.coveragePercent >= 95 && preview.result.depletionYear === null
                        ? 'text-[var(--gain)]'
                        : 'text-[var(--loss)]'
                    }`}
                  >
                    {preview.result.depletionYear !== null
                      ? `▼ DEPLETES ${preview.result.depletionYear}`
                      : preview.coveragePercent >= 105
                        ? '▲ AHEAD'
                        : preview.coveragePercent >= 95
                          ? '● ON TRACK'
                          : '▼ SHORTFALL'}
                  </p>
                  <p className="text-xs tabular-nums">
                    {goalType === 'CUSTOM' && isCompletedSavings && startingCorpus >= baseTargetNeed
                      ? 'COMPLETED SAVINGS · ₹0/MO'
                      : `${preview.coveragePercent.toFixed(0)}% COVER`}
                  </p>
                  {!(goalType === 'CUSTOM' && isCompletedSavings) &&
                    monthlySip < preview.recommendedSip && (
                      <button
                        type="button"
                        onClick={() => setMonthlySip(preview.recommendedSip)}
                        className="mt-1 px-2 py-0.5 bg-[var(--ink)] text-[var(--lime)] text-[10px] font-extrabold uppercase border border-[var(--ink)]"
                      >
                        USE MIN {formatINR(preview.recommendedSip, 'FULL')}
                      </button>
                    )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">TARGET CORPUS</p>
                  <p className="mt-1 poster-display text-2xl tabular-nums">
                    {formatINR(preview.targetCorpus, currencyFormat)}
                  </p>
                </div>
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">
                    {preview.result.sipContinuesDuringDrawdown
                      ? `AT ${targetYear} (+${payoutDurationYears}Y SIP)`
                      : 'PROJECTED'}
                  </p>
                  <p className="mt-1 poster-display text-2xl tabular-nums">
                    {formatINR(preview.result.projectedCorpusAtTarget, currencyFormat)}
                  </p>
                  {preview.result.sipContinuesDuringDrawdown &&
                    preview.drawdownSipPresentValue > 0 && (
                      <p className="font-mono text-[10px] tabular-nums">
                        +{formatINR(preview.drawdownSipPresentValue, currencyFormat)} PV ={' '}
                        {formatINR(preview.effectiveProjectedCorpus, currencyFormat)}
                      </p>
                    )}
                </div>
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">SIP / MIN</p>
                  <p className="mt-1 poster-display text-2xl tabular-nums">
                    {formatINR(monthlySip, currencyFormat)}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums">
                    MIN {formatINR(preview.recommendedSip, 'FULL')}
                  </p>
                </div>
                <div className="border-t-[3px] border-[var(--ink)] pt-2">
                  <p className="font-mono text-[11px] uppercase">YR 1 SPLIT</p>
                  <p className="mt-1 poster-display text-2xl tabular-nums">
                    {glidePath[0]?.equityPercent ?? 0}E / {glidePath[0]?.debtPercent ?? 100}D
                  </p>
                  <p className="font-mono text-[11px] tabular-nums">
                    {preview.firstYearBlendedReturn.toFixed(1)}% RET
                  </p>
                </div>
              </div>

              {goalType !== 'RETIREMENT' && payoutDurationYears > 1 && (
                <div className="p-3 border-2 border-[var(--ink)] bg-[var(--paper)]">
                  <p className="font-mono text-[11px] font-extrabold uppercase mb-2">
                    YEARLY WITHDRAWAL PLAN (SIP CONTINUES THROUGH{' '}
                    {formatDateShort(resolvedTimeline.sipEndDate ?? resolvedTimeline.endDate)})
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px] tabular-nums">
                    {preview.result.rows
                      .filter((r) => r.phase === 'DRAWDOWN')
                      .slice(0, 6)
                      .map((r, idx) => (
                        <div key={r.year} className="p-2 border border-[var(--ink)] bg-[var(--yellow)]/35">
                          <span className="block text-[10px] uppercase">
                            YR {idx + 1} · {r.periodLabel ?? r.year}
                          </span>
                          <strong className="block text-xs text-[var(--loss)]">
                            – {formatINR(r.inflatedTargetNeed, currencyFormat)}
                          </strong>
                          {preview.result.sipContinuesDuringDrawdown && r.plannedYearlySip > 0 && (
                            <span className="block text-[10px] text-[var(--gain)] font-bold">
                              + {formatINR(r.plannedYearlySip, currencyFormat)} SIP
                            </span>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Bar */}
        <div className="px-5 sm:px-7 py-4 border-t-[3px] border-[var(--ink)] bg-[var(--paper)] flex items-center justify-between gap-3 shrink-0 pb-safe">
          <button
            type="button"
            onClick={() => (step === 0 ? onClose() : setStep((s) => s - 1))}
            className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs sm:text-sm uppercase"
          >
            <ArrowLeft className="w-4 h-4" />
            {step === 0 ? 'CLOSE' : 'BACK'}
          </button>

          <div className="hidden sm:flex items-center gap-3 font-mono text-xs uppercase tabular-nums">
            <span>MIN {formatINR(preview.recommendedSip, 'FULL')}/MO</span>
            <span>·</span>
            <span>{formatINR(preview.targetCorpus, currencyFormat)}</span>
          </div>

          {step < STEP_LABELS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => s + 1)}
              className="poster-btn-primary inline-flex items-center gap-1.5 px-5 text-xs sm:text-sm uppercase"
            >
              NEXT
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || submitLocked}
              onClick={handleCreate}
              className="poster-btn-primary inline-flex items-center gap-2 px-5 text-xs sm:text-sm uppercase"
            >
              <ActionButtonContent
                busy={submitting || submitLocked}
                idleLabel="CREATE GOAL"
                busyLabel="SAVING..."
                idleIcon={<Check className="w-4 h-4 stroke-[3]" />}
              />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
