import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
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
  calculateGoalProjection,
  computeBlendedReturn,
  extractAllocationBlocks,
} from '../../shared/financeEngine.ts';
import { formatINR } from '../../shared/formatters.ts';
import type {
  AllocationBlock,
  CurrencyFormat,
  GoalDoc,
  GoalType,
  StepUpTier,
} from '../../shared/types.ts';
import { api } from '../api.ts';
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
  subtitle: string;
  motif: GoalMotifKind;
  goalType: GoalType;
  defaultYears: number;
  defaultTargetToday: number;
  defaultInflation: number;
  defaultEqReturn: number;
  defaultDebtReturn: number;
  defaultSip: number;
  defaultStepUp: number;
}

const GOAL_PRESETS: GoalPreset[] = [
  {
    id: 'retirement',
    label: 'Retirement',
    subtitle: 'Lifetime inflation-indexed income with block glide path',
    motif: 'retirement',
    goalType: 'RETIREMENT',
    defaultYears: 25,
    defaultTargetToday: 720000,
    defaultInflation: 6,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 25000,
    defaultStepUp: 10,
  },
  {
    id: 'home',
    label: 'Dream Home',
    subtitle: 'Down payment or debt-free home purchase',
    motif: 'home',
    goalType: 'HOME',
    defaultYears: 8,
    defaultTargetToday: 4000000,
    defaultInflation: 7,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 30000,
    defaultStepUp: 8,
  },
  {
    id: 'education',
    label: "Children's Education",
    subtitle: 'Undergraduate or global postgraduate tuition',
    motif: 'education',
    goalType: 'EDUCATION',
    defaultYears: 14,
    defaultTargetToday: 2500000,
    defaultInflation: 10,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 25000,
    defaultStepUp: 10,
  },
  {
    id: 'freedom',
    label: 'Financial Freedom',
    subtitle: 'Early work-optional corpus with drawdown bucket',
    motif: 'freedom',
    goalType: 'RETIREMENT',
    defaultYears: 15,
    defaultTargetToday: 1200000,
    defaultInflation: 6.5,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 60000,
    defaultStepUp: 10,
  },
  {
    id: 'car',
    label: 'Dream Car',
    subtitle: 'Debt-free upgrade without auto loan EMIs',
    motif: 'car',
    goalType: 'CUSTOM',
    defaultYears: 5,
    defaultTargetToday: 1800000,
    defaultInflation: 6,
    defaultEqReturn: 10,
    defaultDebtReturn: 6.5,
    defaultSip: 24000,
    defaultStepUp: 6,
  },
  {
    id: 'vacation',
    label: 'International Vacation',
    subtitle: 'Planned family milestone getaway',
    motif: 'vacation',
    goalType: 'CUSTOM',
    defaultYears: 4,
    defaultTargetToday: 600000,
    defaultInflation: 7,
    defaultEqReturn: 10,
    defaultDebtReturn: 6.5,
    defaultSip: 11000,
    defaultStepUp: 5,
  },
  {
    id: 'emergency',
    label: 'Emergency Reserve',
    subtitle: '12 months of liquid household security',
    motif: 'emergency',
    goalType: 'EMERGENCY',
    defaultYears: 3,
    defaultTargetToday: 900000,
    defaultInflation: 5,
    defaultEqReturn: 8,
    defaultDebtReturn: 6.5,
    defaultSip: 22000,
    defaultStepUp: 0,
  },
  {
    id: 'insurance',
    label: 'Yearly Insurance',
    subtitle: 'Dedicated sinking fund for annual premiums',
    motif: 'insurance',
    goalType: 'INSURANCE',
    defaultYears: 2,
    defaultTargetToday: 150000,
    defaultInflation: 8,
    defaultEqReturn: 8,
    defaultDebtReturn: 6.5,
    defaultSip: 6000,
    defaultStepUp: 5,
  },
  {
    id: 'custom',
    label: 'Custom Milestone',
    subtitle: 'Sabbatical, business seed capital, or legacy gift',
    motif: 'custom',
    goalType: 'CUSTOM',
    defaultYears: 10,
    defaultTargetToday: 2000000,
    defaultInflation: 6,
    defaultEqReturn: 11,
    defaultDebtReturn: 7,
    defaultSip: 18000,
    defaultStepUp: 8,
  },
];

const STEP_LABELS = [
  'Life Goal',
  'Target & Year',
  'Inflation',
  'Returns',
  'SIP & Step-Ups',
  'Asset Allocation',
  'Review Plan',
];

export function AddGoalWizard({
  open,
  onClose,
  onCreated,
  currencyFormat,
}: AddGoalWizardProps) {
  const currentYear = new Date().getFullYear();
  const [step, setStep] = useState(0);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('retirement');

  const [name, setName] = useState('Retirement');
  const [goalType, setGoalType] = useState<GoalType>('RETIREMENT');
  const [motif, setMotif] = useState<GoalMotifKind>('retirement');
  const [startYear] = useState(currentYear);
  const [targetYear, setTargetYear] = useState(currentYear + 25);
  const [currentAge, setCurrentAge] = useState(25);
  const [lifeExpectancy, setLifeExpectancy] = useState(85);
  const [baseTargetNeed, setBaseTargetNeed] = useState(720000);
  const [startingCorpus, setStartingCorpus] = useState(0);
  const [inflationRate, setInflationRate] = useState(6);
  const [equityReturn, setEquityReturn] = useState(11);
  const [debtReturn, setDebtReturn] = useState(7);
  const [monthlySip, setMonthlySip] = useState(25000);
  const [stepUpTiers, setStepUpTiers] = useState<StepUpTier[]>(() =>
    buildDefaultStepUpSchedule('RETIREMENT', currentYear, currentYear + 25, 10)
  );
  const [customBlocks, setCustomBlocks] = useState<AllocationBlock[] | null>(null);
  const [riskProfile, setRiskProfile] = useState<'CONSERVATIVE' | 'BALANCED' | 'GROWTH'>('BALANCED');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectPreset = (preset: GoalPreset) => {
    const nextTarget = currentYear + preset.defaultYears;
    setSelectedPresetId(preset.id);
    setName(preset.label);
    setGoalType(preset.goalType);
    setMotif(preset.motif);
    setTargetYear(nextTarget);
    setBaseTargetNeed(preset.defaultTargetToday);
    setInflationRate(preset.defaultInflation);
    setEquityReturn(preset.defaultEqReturn);
    setDebtReturn(preset.defaultDebtReturn);
    setMonthlySip(preset.defaultSip);
    setStepUpTiers(
      buildDefaultStepUpSchedule(preset.goalType, startYear, nextTarget, preset.defaultStepUp)
    );
    setCustomBlocks(null);
    setRiskProfile('BALANCED');
  };

  const handleTargetYearChange = (nextYear: number) => {
    const safeTarget = Math.max(startYear + 1, nextYear);
    setTargetYear(safeTarget);
    setStepUpTiers(
      buildDefaultStepUpSchedule(goalType, startYear, safeTarget, stepUpTiers[0]?.stepUpPercent)
    );
    setCustomBlocks(null);
  };

  // Base generated glidePath from parameters & risk profile
  const baseGlidePath = useMemo(() => {
    const base = buildDefaultGlidePath({
      type: goalType,
      startYear,
      targetYear: Math.max(startYear + 1, targetYear),
      currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
      retirementAge:
        goalType === 'RETIREMENT' ? currentAge + Math.max(1, targetYear - startYear) : undefined,
      lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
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
  }, [goalType, startYear, targetYear, currentAge, lifeExpectancy, equityReturn, debtReturn, riskProfile]);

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

  // Live financial preview using real 2-sheet financeEngine
  const preview = useMemo(() => {
    const safeTargetYear = Math.max(startYear + 1, targetYear);
    const tempGoal: GoalDoc = {
      _id: 'wizard-preview',
      name: name.trim() || 'Financial Goal',
      type: goalType,
      startYear,
      targetYear: safeTargetYear,
      currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
      retirementAge:
        goalType === 'RETIREMENT' ? currentAge + (safeTargetYear - startYear) : undefined,
      lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
      startingCorpus: Math.max(0, startingCorpus),
      initialMonthlySip: Math.max(0, monthlySip),
      baseTargetNeed: Math.max(10000, baseTargetNeed),
      inflationRate,
      stepUpSchedule: stepUpTiers,
      equityReturnAssumption: equityReturn,
      debtReturnAssumption: debtReturn,
      rebalanceDriftThreshold: 5,
      glidePath,
      createdAt: '',
      updatedAt: '',
    };

    const result = calculateGoalProjection({
      goal: tempGoal,
      actualAnnualInflowsByYear: {},
      actualEquityValue: 0,
      actualDebtValue: 0,
      currentYear: startYear,
    });

    const targetCorpus =
      goalType === 'RETIREMENT'
        ? result.requiredRetirementCorpus
        : result.inflatedTargetAtGoalYear;

    const totalPlannedInvested = result.rows
      .filter((r) => r.phase === 'ACCUMULATION')
      .reduce((sum, r) => sum + r.plannedYearlySip, Math.max(0, startingCorpus));

    const firstRow = result.rows[0];

    return {
      result,
      targetCorpus,
      recommendedSip: result.minStartingMonthlySipRequired,
      surplusOrShortfall: result.projectedCorpusAtTarget - targetCorpus,
      coveragePercent: targetCorpus > 0 ? (result.projectedCorpusAtTarget / targetCorpus) * 100 : 100,
      totalPlannedInvested,
      firstYearEquitySip: firstRow?.targetEquityMonthlySip ?? 0,
      firstYearDebtSip: firstRow?.targetDebtMonthlySip ?? 0,
      firstYearBlendedReturn: firstRow?.blendedReturnPercent ?? 0,
    };
  }, [
    name,
    goalType,
    startYear,
    targetYear,
    currentAge,
    lifeExpectancy,
    startingCorpus,
    monthlySip,
    baseTargetNeed,
    inflationRate,
    stepUpTiers,
    equityReturn,
    debtReturn,
    glidePath,
  ]);

  if (!open) return null;

  const handleCreate = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const safeTargetYear = Math.max(startYear + 1, targetYear);
      const created = await api.createGoal({
        name: name.trim() || 'Financial Goal',
        type: goalType,
        startYear,
        targetYear: safeTargetYear,
        currentAge: goalType === 'RETIREMENT' ? currentAge : undefined,
        retirementAge:
          goalType === 'RETIREMENT' ? currentAge + (safeTargetYear - startYear) : undefined,
        lifeExpectancy: goalType === 'RETIREMENT' ? lifeExpectancy : undefined,
        startingCorpus: Math.max(0, startingCorpus),
        initialMonthlySip: Math.max(0, monthlySip),
        baseTargetNeed: Math.max(10000, baseTargetNeed),
        inflationRate,
        stepUpSchedule: stepUpTiers,
        equityReturnAssumption: equityReturn,
        debtReturnAssumption: debtReturn,
        rebalanceDriftThreshold: 5,
        glidePath,
      });
      await onCreated(created);
      setStep(0);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save goal');
    } finally {
      setSubmitting(false);
    }
  };

  const yearsHorizon = Math.max(1, targetYear - startYear);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/60 backdrop-blur-xs sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Plan a new financial goal"
    >
      <div className="w-full sm:max-w-3xl max-h-[94vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-stone-200 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#101614] shadow-2xl overflow-hidden">
        {/* Top Bar + Stepper */}
        <div className="px-5 sm:px-7 pt-5 pb-4 border-b border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131B18] shrink-0">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <GoalIllustration motif={motif} size={38} />
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-[0.14em] text-[#14532D] dark:text-emerald-400 font-semibold">
                  Step {step + 1} of {STEP_LABELS.length} · {STEP_LABELS[step]}
                </p>
                <h2 className="text-base sm:text-lg font-display font-semibold text-stone-900 dark:text-stone-50 truncate">
                  {step === 0 ? 'Plan a New Life Goal' : name || 'New Financial Goal'}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close goal wizard"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Segmented Step Bar */}
          <div className="mt-4 grid grid-cols-7 gap-1.5" aria-hidden="true">
            {STEP_LABELS.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => idx <= step && setStep(idx)}
                title={label}
                className={`h-1.5 rounded-full transition-all ${
                  idx < step
                    ? 'bg-[#14532D] dark:bg-emerald-500 cursor-pointer'
                    : idx === step
                      ? 'bg-[#B88E3F]'
                      : 'bg-stone-200 dark:bg-stone-800'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-6 space-y-6">
          {error && (
            <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* STEP 1: Choose Life Goal */}
          {step === 0 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                  What milestone are you investing for?
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                  Each goal automatically generates a linked Goal Calculator (accumulation & drawdown) and a block-stepped Asset Allocation schedule.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {GOAL_PRESETS.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => selectPreset(preset)}
                      className={`text-left p-4 rounded-2xl border transition-all min-h-[44px] flex items-start gap-3.5 ${
                        active
                          ? 'border-[#14532D] dark:border-emerald-500 bg-white dark:bg-[#17221E] shadow-xs'
                          : 'border-stone-200/90 dark:border-stone-800 bg-white/70 dark:bg-[#131B18]/70 hover:border-stone-300 dark:hover:border-stone-700'
                      }`}
                    >
                      <GoalIllustration motif={preset.motif} size={42} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          {preset.label}
                        </p>
                        <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 leading-relaxed">
                          {preset.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: Target Amount & Target Year */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                  Define your target & timeline
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                  Enter today’s cost—we compound it for inflation and solve the exact corpus required.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                    Personal Goal Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Retirement at 51, Daughter's MBA"
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#131B18] px-3.5 py-2.5 text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                    {goalType === 'RETIREMENT'
                      ? 'Annual Living Expense Today (₹)'
                      : 'Target Cost Today (₹)'}
                  </label>
                  <input
                    type="number"
                    min={10000}
                    step={50000}
                    value={baseTargetNeed}
                    onChange={(e) => setBaseTargetNeed(Math.max(10000, Number(e.target.value) || 0))}
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#131B18] px-3.5 py-2.5 text-sm font-mono tabular-nums text-stone-900 dark:text-stone-100"
                  />
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 tabular-nums">
                    {formatINR(baseTargetNeed, currencyFormat)} in {startYear} rupees
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                    {goalType === 'RETIREMENT'
                      ? `Retirement Year (Age ${currentAge + yearsHorizon} · ${yearsHorizon} yrs)`
                      : `Target Year (${yearsHorizon} ${yearsHorizon === 1 ? 'year' : 'years'} away)`}
                  </label>
                  <input
                    type="number"
                    min={startYear + 1}
                    max={startYear + 45}
                    value={targetYear}
                    onChange={(e) => handleTargetYearChange(Number(e.target.value) || startYear + 1)}
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#131B18] px-3.5 py-2.5 text-sm font-mono tabular-nums text-stone-900 dark:text-stone-100"
                  />
                  <input
                    type="range"
                    min={startYear + 1}
                    max={startYear + 35}
                    value={Math.min(startYear + 35, targetYear)}
                    onChange={(e) => handleTargetYearChange(Number(e.target.value))}
                    className="w-full mt-2.5 wealth-slider"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                    Existing Starting Corpus (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={25000}
                    value={startingCorpus}
                    onChange={(e) => setStartingCorpus(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#131B18] px-3.5 py-2.5 text-sm font-mono tabular-nums text-stone-900 dark:text-stone-100"
                  />
                </div>

                {goalType === 'RETIREMENT' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                        Current Age
                      </label>
                      <input
                        type="number"
                        min={18}
                        max={75}
                        value={currentAge}
                        onChange={(e) => {
                          setCurrentAge(Number(e.target.value) || 25);
                          setCustomBlocks(null);
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#131B18] px-3 py-2.5 text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                        Life Expectancy
                      </label>
                      <input
                        type="number"
                        min={65}
                        max={100}
                        value={lifeExpectancy}
                        onChange={(e) => {
                          setLifeExpectancy(Number(e.target.value) || 85);
                          setCustomBlocks(null);
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#131B18] px-3 py-2.5 text-sm font-mono tabular-nums"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: Inflation Assumptions */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                  Account for future inflation
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                  Compounds your yearly need every year through both accumulation and retirement drawdown.
                </p>
              </div>

              <div className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] space-y-5">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-medium text-stone-700 dark:text-stone-300">
                    Annual Inflation Rate
                  </span>
                  <span className="text-2xl font-mono font-semibold tabular-nums text-[#14532D] dark:text-emerald-400">
                    {inflationRate.toFixed(1)}%
                  </span>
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
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { label: 'Conservative', val: 5 },
                    { label: 'General CPI', val: 6 },
                    { label: 'Lifestyle', val: 8 },
                    { label: 'Education', val: 10 },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setInflationRate(opt.val)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
                        inflationRate === opt.val
                          ? 'border-[#14532D] dark:border-emerald-500 bg-[#EEF5F0] dark:bg-emerald-950/50 text-[#14532D] dark:text-emerald-300'
                          : 'border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:border-stone-300'
                      }`}
                    >
                      {opt.label} · {opt.val}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 p-4 rounded-2xl bg-stone-100/80 dark:bg-stone-900/60">
                <div>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    {goalType === 'RETIREMENT' ? 'Yearly Expense Today' : 'Cost in Today’s Rupees'}
                  </p>
                  <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {formatINR(baseTargetNeed, currencyFormat)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Future Corpus Required ({targetYear})
                  </p>
                  <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-[#B0893E] dark:text-amber-300">
                    {formatINR(preview.targetCorpus, currencyFormat)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: Expected Return Assumptions */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                  Set starting Equity & Debt return assumptions
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                  For multi-decade goals, long-term Equity and Debt returns automatically step down conservatively in later blocks (you can customize every block in Step 6).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] space-y-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium text-stone-800 dark:text-stone-200">
                      Initial Equity Return (Post-Tax)
                    </span>
                    <span className="text-xl font-mono font-semibold tabular-nums text-[#14532D] dark:text-emerald-400">
                      {equityReturn.toFixed(1)}%
                    </span>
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
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Starts at {equityReturn.toFixed(1)}% early; steps down 1% in later decades for safety.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] space-y-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium text-stone-800 dark:text-stone-200">
                      Initial Debt Return (Post-Tax)
                    </span>
                    <span className="text-xl font-mono font-semibold tabular-nums text-[#0F766E] dark:text-teal-400">
                      {debtReturn.toFixed(1)}%
                    </span>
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
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Blends with Equity allocation each year into your Expected Portfolio Return %.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: Monthly SIP & Tiered Step-Up Schedule */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                  Monthly SIP & Tiered Annual Step-Up
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                  Model higher step-ups in early career years (e.g. 10%) tapering in later years (e.g. 7%), just like a structured retirement sheet.
                </p>
              </div>

              <div className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] space-y-5">
                <div>
                  <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                    Starting Monthly SIP (₹)
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={monthlySip}
                      onChange={(e) => setMonthlySip(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full sm:w-56 min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0F1513] px-3.5 py-2.5 text-base font-mono font-semibold tabular-nums"
                    />
                    <div className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      Year 1 split: <strong className="font-mono text-stone-800 dark:text-stone-200">{formatINR(preview.firstYearEquitySip, 'FULL')}</strong> Eq ·{' '}
                      <strong className="font-mono text-stone-800 dark:text-stone-200">{formatINR(preview.firstYearDebtSip, 'FULL')}</strong> Debt
                    </div>
                  </div>
                </div>

                {/* Exact Solved Min Monthly SIP Helper */}
                <div className="p-4 rounded-xl bg-[#EEF5F0] dark:bg-emerald-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Sparkles className="w-4 h-4 text-[#14532D] dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div className="text-xs text-stone-800 dark:text-stone-200 leading-relaxed">
                      <strong>Min Monthly SIP Required:</strong> Based on your tiered step-up and cross-linked glide path returns, you need at least{' '}
                      <span className="font-mono font-semibold text-[#14532D] dark:text-emerald-300">
                        {formatINR(preview.recommendedSip, 'FULL')}/mo
                      </span>{' '}
                      to reach {formatINR(preview.targetCorpus, currencyFormat)}.
                    </div>
                  </div>
                  {monthlySip !== preview.recommendedSip && (
                    <button
                      type="button"
                      onClick={() => setMonthlySip(preview.recommendedSip)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                    >
                      Apply Min Required SIP
                    </button>
                  )}
                </div>

                {/* Tiered Step-Up Schedule Editor */}
                <div className="pt-2 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      Annual SIP Step-Up Tiers
                    </span>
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
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] dark:text-emerald-400 hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Tier
                    </button>
                  </div>

                  <div className="space-y-2">
                    {stepUpTiers.map((tier, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
                        <div className="col-span-4">
                          <label className="block text-[10px] text-stone-500 mb-0.5">From Year</label>
                          <input
                            type="number"
                            value={tier.fromYear}
                            onChange={(e) => {
                              const next = [...stepUpTiers];
                              next[idx] = { ...tier, fromYear: Number(e.target.value) };
                              setStepUpTiers(next);
                            }}
                            className="w-full min-h-[38px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1 font-mono"
                          />
                        </div>
                        <div className="col-span-4">
                          <label className="block text-[10px] text-stone-500 mb-0.5">To Year</label>
                          <input
                            type="number"
                            value={tier.toYear}
                            onChange={(e) => {
                              const next = [...stepUpTiers];
                              next[idx] = { ...tier, toYear: Number(e.target.value) };
                              setStepUpTiers(next);
                            }}
                            className="w-full min-h-[38px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1 font-mono"
                          />
                        </div>
                        <div className="col-span-3">
                          <label className="block text-[10px] text-stone-500 mb-0.5">Step-Up %</label>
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
                            className="w-full min-h-[38px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1 font-mono"
                          />
                        </div>
                        <div className="col-span-1 pt-4 flex justify-end">
                          {stepUpTiers.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setStepUpTiers(stepUpTiers.filter((_, i) => i !== idx))
                              }
                              className="p-1.5 text-stone-400 hover:text-rose-600"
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
            </div>
          )}

          {/* STEP 6: Asset Allocation & Return Blocks (Sheet 2 Pattern) */}
          {step === 5 && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div>
                  <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                    Asset Allocation & Step-Down Glide Blocks
                  </h3>
                  <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                    Each phase defines your Equity/Debt split and expected returns—automatically computing the Portfolio Return % fed into your Goal Calculator.
                  </p>
                </div>
                {customBlocks && (
                  <button
                    type="button"
                    onClick={() => setCustomBlocks(null)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] dark:text-emerald-400 hover:underline shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reset Blocks
                  </button>
                )}
              </div>

              {goalType !== 'EMERGENCY' && goalType !== 'INSURANCE' && (
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'CONSERVATIVE', label: 'Conservative', desc: '-10% equity tilt' },
                      { id: 'BALANCED', label: 'Balanced Glide', desc: '70% -> 50% -> 0%' },
                      { id: 'GROWTH', label: 'Growth Tilt', desc: '+10% early equity' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setRiskProfile(opt.id);
                        setCustomBlocks(null);
                      }}
                      className={`p-3 rounded-xl border text-left transition-colors min-h-[44px] ${
                        riskProfile === opt.id && !customBlocks
                          ? 'border-[#14532D] dark:border-emerald-500 bg-white dark:bg-[#17221E]'
                          : 'border-stone-200 dark:border-stone-800 bg-white/60 dark:bg-[#131B18]/60'
                      }`}
                    >
                      <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                        {opt.desc}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {/* Live Glide Chart */}
              <div className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18]">
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={glidePath} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.14} vertical={false} />
                      <XAxis dataKey="year" tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                      <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#78716C' }} axisLine={false} tickLine={false} />
                      <Tooltip formatter={(v) => `${v}%`} />
                      <Area type="stepAfter" dataKey="equityPercent" stackId="1" name="Equity %" stroke="#14532D" fill="#14532D" fillOpacity={0.25} />
                      <Area type="stepAfter" dataKey="debtPercent" stackId="1" name="Debt %" stroke="#B88E3F" fill="#B88E3F" fillOpacity={0.22} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Editable Multi-Year Allocation Blocks (Sheet 2 Summary) */}
              <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] text-stone-500">
                        <th className="py-2.5 px-3 font-medium">Years</th>
                        <th className="py-2.5 px-2.5 font-medium">Equity %</th>
                        <th className="py-2.5 px-2.5 font-medium text-right">Debt %</th>
                        <th className="py-2.5 px-2.5 font-medium">Eq Ret %</th>
                        <th className="py-2.5 px-2.5 font-medium">Debt Ret %</th>
                        <th className="py-2.5 px-3 font-medium text-right">Portfolio %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800 font-mono tabular-nums">
                      {activeBlocks.map((b, idx) => {
                        const debtPct = 100 - b.equityPercent;
                        const portRet = computeBlendedReturn(
                          b.equityPercent,
                          debtPct,
                          b.equityReturnPercent,
                          b.debtReturnPercent
                        );
                        return (
                          <tr key={`${b.fromYear}-${b.toYear}-${idx}`}>
                            <td className="py-2 px-3 whitespace-nowrap text-stone-900 dark:text-stone-100 font-medium">
                              {b.fromYear} – {b.toYear}
                            </td>
                            <td className="py-2 px-2.5">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={5}
                                value={b.equityPercent}
                                onChange={(e) =>
                                  updateBlock(idx, {
                                    equityPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                              />
                            </td>
                            <td className="py-2 px-2.5 text-right text-stone-500 dark:text-stone-400">
                              {debtPct}%
                            </td>
                            <td className="py-2 px-2.5">
                              <input
                                type="number"
                                step={0.5}
                                value={b.equityReturnPercent}
                                onChange={(e) =>
                                  updateBlock(idx, { equityReturnPercent: Number(e.target.value) || 0 })
                                }
                                className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                              />
                            </td>
                            <td className="py-2 px-2.5">
                              <input
                                type="number"
                                step={0.5}
                                value={b.debtReturnPercent}
                                onChange={(e) =>
                                  updateBlock(idx, { debtReturnPercent: Number(e.target.value) || 0 })
                                }
                                className="w-16 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2 py-1 text-right"
                              />
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-[#14532D] dark:text-emerald-400">
                              {portRet.toFixed(1)}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* STEP 7: Review Complete Plan */}
          {step === 6 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-display font-semibold text-stone-900 dark:text-stone-50">
                  Your Complete Two-Sheet Financial Plan
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
                  Your Goal Calculator and Asset Allocation Rebalancing schedule are synchronized and ready to track year by year.
                </p>
              </div>

              <div className="p-5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] space-y-5">
                <div className="flex items-center justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-stone-800">
                  <div className="flex items-center gap-3.5">
                    <GoalIllustration motif={motif} size={50} />
                    <div>
                      <h4 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
                        {name}
                      </h4>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
                        Target {targetYear} · {yearsHorizon} yrs · {inflationRate}% inflation ·{' '}
                        {activeBlocks.length} allocation {activeBlocks.length === 1 ? 'phase' : 'phases'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-sm font-semibold ${
                        preview.coveragePercent >= 95 && preview.result.depletionYear === null
                          ? 'text-[#14532D] dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {preview.result.depletionYear !== null
                        ? `Depletes in ${preview.result.depletionYear}`
                        : preview.coveragePercent >= 105
                          ? 'Ahead of Schedule'
                          : preview.coveragePercent >= 95
                            ? 'On Track'
                            : 'Shortfall Projected'}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
                      {preview.coveragePercent.toFixed(0)}% funded
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <p className="text-xs text-stone-500 dark:text-stone-400">Required Corpus</p>
                    <p className="mt-1 text-base font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
                      {formatINR(preview.targetCorpus, currencyFormat)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500 dark:text-stone-400">Projected Corpus</p>
                    <p className="mt-1 text-base font-mono font-semibold tabular-nums text-[#14532D] dark:text-emerald-400">
                      {formatINR(preview.result.projectedCorpusAtTarget, currencyFormat)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500 dark:text-stone-400">Min SIP vs Planned</p>
                    <p className="mt-1 text-base font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
                      {formatINR(monthlySip, 'FULL')}/mo
                    </p>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                      Min req: {formatINR(preview.recommendedSip, 'FULL')}/mo
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500 dark:text-stone-400">Year 1 Allocation</p>
                    <p className="mt-1 text-base font-mono font-semibold tabular-nums text-[#0F766E] dark:text-teal-400">
                      {glidePath[0]?.equityPercent ?? 0}E / {glidePath[0]?.debtPercent ?? 100}D
                    </p>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                      {preview.firstYearBlendedReturn.toFixed(1)}% blended ret.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Bottom Footer */}
        <div className="px-5 sm:px-7 py-4 border-t border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131B18] flex items-center justify-between gap-3 shrink-0 pb-safe">
          <button
            type="button"
            onClick={() => (step === 0 ? onClose() : setStep((s) => s - 1))}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {step === 0 ? 'Cancel' : 'Back'}
          </button>

          <div className="hidden sm:flex items-center gap-3 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            <span>Min SIP: {formatINR(preview.recommendedSip, 'FULL')}/mo</span>
            <span>·</span>
            <span>Target: {formatINR(preview.targetCorpus, currencyFormat)}</span>
          </div>

          {step < STEP_LABELS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => s + 1)}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors"
            >
              Continue
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleCreate}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors"
            >
              <Check className="w-4 h-4" />
              {submitting ? 'Creating Plan...' : 'Create Financial Goal'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
