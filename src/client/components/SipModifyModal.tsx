import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  PauseCircle,
  PlayCircle,
  SkipForward,
  Sliders,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  getFinancialYearLabel,
  isExecutedInvestment,
  simulateSipModification,
} from '../../shared/financeEngine.ts';
import { formatINR } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  GoalDoc,
  GoalHealthSummary,
  InvestmentDoc,
  SipModificationSimulationInput,
  SipStrategyChoice,
} from '../../shared/types.ts';
import { api } from '../api.ts';

interface SipModifyModalProps {
  open: boolean;
  goal: GoalDoc | null;
  goalSummary?: GoalHealthSummary;
  investments: InvestmentDoc[];
  currencyFormat: CurrencyFormat;
  defaultEffectiveDate?: string;
  onClose: () => void;
  onSaved: (updatedGoal: GoalDoc) => Promise<void>;
}

const MONTH_LABELS = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

export function SipModifyModal({
  open,
  goal,
  goalSummary,
  investments,
  currencyFormat,
  defaultEffectiveDate,
  onClose,
  onSaved,
}: SipModifyModalProps) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentYear = new Date().getFullYear();

  const isCurrentlyPaused = goal?.sipControl?.status === 'PAUSED';
  const baselineMonthlySip =
    goalSummary?.plannedMonthlySip ??
    goal?.sipControl?.currentMonthlySip ??
    goal?.initialMonthlySip ??
    10000;

  const [action, setAction] = useState<'MODIFY' | 'PAUSE' | 'RESUME' | 'SKIP_MONTHS'>(
    isCurrentlyPaused ? 'RESUME' : 'MODIFY'
  );
  const [newMonthlySip, setNewMonthlySip] = useState<number>(baselineMonthlySip);
  const [effectiveDate, setEffectiveDate] = useState<string>(defaultEffectiveDate || todayIso);
  const [sipDayOfMonth, setSipDayOfMonth] = useState<number>(
    goal?.sipControl?.sipDayOfMonth ?? 5
  );
  const [applyForwardYears, setApplyForwardYears] = useState<boolean>(true);
  const [pausedUntil, setPausedUntil] = useState<string>(goal?.sipControl?.pausedUntil ?? '');
  const [skipYear, setSkipYear] = useState<number>(currentYear);
  const [skippedMonths, setSkippedMonths] = useState<string[]>(
    goal?.sipControl?.skippedMonths ?? []
  );
  const [strategyChosen, setStrategyChosen] = useState<SipStrategyChoice>('CUSTOM');
  const [reason, setReason] = useState<string>('');
  const [confirmStep, setConfirmStep] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Sync defaults when opening for a new goal
  React.useEffect(() => {
    if (!open || !goal) return;
    const paused = goal.sipControl?.status === 'PAUSED';
    const currentSip =
      goalSummary?.plannedMonthlySip ||
      goal.sipControl?.currentMonthlySip ||
      goal.initialMonthlySip ||
      0;
    setAction(paused ? 'RESUME' : 'MODIFY');
    setNewMonthlySip(currentSip);
    setEffectiveDate(defaultEffectiveDate || new Date().toISOString().slice(0, 10));
    setSipDayOfMonth(goal.sipControl?.sipDayOfMonth ?? 5);
    setApplyForwardYears(true);
    setPausedUntil(goal.sipControl?.pausedUntil ?? '');
    setSkipYear(
      defaultEffectiveDate ? Number(defaultEffectiveDate.slice(0, 4)) || currentYear : currentYear
    );
    setSkippedMonths(goal.sipControl?.skippedMonths ?? []);
    setStrategyChosen('CUSTOM');
    setReason('');
    setConfirmStep(false);
    setError(null);
  }, [open, goal?._id, defaultEffectiveDate]);

  const actualInflowsByYear = useMemo(() => {
    const map: Record<number, number> = {};
    if (!goal) return map;
    for (const inv of investments) {
      if (inv.goalId !== goal._id || !isExecutedInvestment(inv)) continue;
      const y = Number(inv.date.slice(0, 4));
      if (Number.isFinite(y)) {
        map[y] = (map[y] ?? 0) + inv.amount;
      }
    }
    return map;
  }, [investments, goal?._id]);

  const simulationInput: SipModificationSimulationInput = useMemo(
    () => ({
      action,
      newMonthlySip: Math.max(0, Number(newMonthlySip) || 0),
      effectiveDate: effectiveDate || todayIso,
      applyForwardYears,
      sipDayOfMonth,
      pausedUntil: pausedUntil ? pausedUntil : null,
      skippedMonths,
      reason,
      strategyChosen,
    }),
    [
      action,
      newMonthlySip,
      effectiveDate,
      applyForwardYears,
      sipDayOfMonth,
      pausedUntil,
      skippedMonths,
      reason,
      strategyChosen,
      todayIso,
    ]
  );

  const impact = useMemo(() => {
    if (!goal) return null;
    return simulateSipModification({
      goal,
      input: simulationInput,
      actualAnnualInflowsByYear: actualInflowsByYear,
      actualEquityValue: goalSummary?.equityValue ?? 0,
      actualDebtValue: goalSummary?.debtValue ?? 0,
    });
  }, [goal, simulationInput, actualInflowsByYear, goalSummary]);

  if (!open || !goal || !impact) return null;

  const toggleSkipMonth = (monthIdx0: number) => {
    const ym = `${skipYear}-${String(monthIdx0 + 1).padStart(2, '0')}`;
    setSkippedMonths((prev) =>
      prev.includes(ym) ? prev.filter((m) => m !== ym) : [...prev, ym].sort()
    );
  };

  const handleConfirmSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload: SipModificationSimulationInput = {
        ...simulationInput,
        customTargetYear:
          strategyChosen === 'EXTEND_DATE'
            ? impact.outcomes.extendGoalDate.newTargetYear
            : undefined,
        customBaseTargetNeed:
          strategyChosen === 'ADJUST_TARGET'
            ? impact.outcomes.adjustGoalTarget.revisedBaseTargetNeed
            : undefined,
      };
      const res = await api.modifyGoalSip(goal._id, payload);
      await onSaved(res.goal);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save SIP plan change');
      setConfirmStep(false);
    } finally {
      setSaving(false);
    }
  };

  const effectiveSummarySip =
    strategyChosen === 'MAINTAIN_DATE'
      ? impact.outcomes.maintainGoalDate.requiredFutureMonthlySip
      : action === 'PAUSE'
        ? 0
        : action === 'SKIP_MONTHS'
          ? impact.previousMonthlySip
          : Math.max(0, Math.round(newMonthlySip));

  const effectiveTargetYear =
    strategyChosen === 'EXTEND_DATE'
      ? impact.outcomes.extendGoalDate.newTargetYear
      : goal.targetYear;

  const effectiveProjectedCorpus =
    strategyChosen === 'MAINTAIN_DATE'
      ? impact.outcomes.maintainGoalDate.projectedCorpus
      : strategyChosen === 'EXTEND_DATE'
        ? impact.outcomes.extendGoalDate.projectedCorpusAtNewDate
        : impact.projectedCorpusAtMaturity;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/80 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sip-modify-modal-title"
    >
      <div className="w-full sm:max-w-5xl max-h-[94vh] overflow-y-auto bg-[var(--paper)] text-[var(--ink)] border-[3px] border-[var(--ink)]">
        {/* TOP HEADER (INK) */}
        <div className="on-ink sticky top-0 z-10 bg-[var(--ink)] text-[var(--paper)] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 border-b-[3px] border-[var(--ink)]">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--lime)]">
              FLEXIBLE SIP MODIFICATION · {getFinancialYearLabel(effectiveDate)} · PRESERVES ORIGINAL PLAN
            </p>
            <h2
              id="sip-modify-modal-title"
              className="poster-display text-2xl sm:text-3xl uppercase leading-none mt-1 truncate"
            >
              {goal.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close SIP modification modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="bg-[var(--yellow)] text-[var(--ink)] px-5 py-3 border-b-[3px] border-[var(--ink)] font-mono text-xs font-medium">
            ▼ ERROR: {error}
          </div>
        )}

        {confirmStep ? (
          /* CONFIRMATION VIEW BEFORE SAVING MAJOR PLAN CHANGES */
          <div className="p-5 sm:p-8 space-y-6">
            <div className="bg-[var(--yellow)] border-[3px] border-[var(--ink)] p-5">
              <p className="font-mono text-xs uppercase font-medium">CONFIRM PLAN REVISION</p>
              <h3 className="poster-display text-2xl sm:text-3xl uppercase mt-1">
                REVIEW &amp; LOCK NEW PLAN VERSION
              </h3>
              <p className="mt-2 text-sm">
                Your original goal plan and historical transactions remain preserved for comparison.
                This change will be recorded as a new version in your goal history.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 border-t-[3px] border-l-[3px] border-[var(--ink)]">
              <div className="p-4 bg-[var(--paper)] border-r-[3px] border-b-[3px] border-[var(--ink)]">
                <span className="block font-mono text-[11px] uppercase">PREVIOUS MONTHLY SIP</span>
                <span className="poster-stat-value mt-1 block">
                  {formatINR(impact.previousMonthlySip, 'FULL')}
                </span>
                <span className="font-mono text-[11px] uppercase block mt-1">
                  TARGET YEAR {goal.targetYear}
                </span>
              </div>
              <div className="p-4 bg-[var(--mint)] border-r-[3px] border-b-[3px] border-[var(--ink)]">
                <span className="block font-mono text-[11px] uppercase">REVISED MONTHLY SIP</span>
                <span className="poster-stat-value mt-1 block">
                  {formatINR(effectiveSummarySip, 'FULL')}
                </span>
                <span className="font-mono text-[11px] uppercase block mt-1">
                  EFFECTIVE {effectiveDate} · DAY {sipDayOfMonth}
                </span>
              </div>
              <div className="p-4 bg-[var(--lilac)] border-r-[3px] border-b-[3px] border-[var(--ink)]">
                <span className="block font-mono text-[11px] uppercase">PROJECTED MATURITY</span>
                <span className="poster-stat-value mt-1 block">
                  {formatINR(effectiveProjectedCorpus, currencyFormat)}
                </span>
                <span className="font-mono text-[11px] uppercase block mt-1">
                  MATURITY {effectiveTargetYear} · STRATEGY {strategyChosen.replace('_', ' ')}
                </span>
              </div>
            </div>

            <div className="border-t-2 border-[var(--ink)] pt-4 font-mono text-xs space-y-1.5">
              <div className="flex justify-between">
                <span>ACTION TYPE</span>
                <span className="font-extrabold uppercase">{action.replace('_', ' ')}</span>
              </div>
              <div className="flex justify-between">
                <span>FINANCIAL YEAR</span>
                <span className="font-extrabold">{impact.financialYear}</span>
              </div>
              <div className="flex justify-between">
                <span>ORIGINAL PLAN BASELINE</span>
                <span className="font-extrabold">
                  {formatINR(impact.originalProjectedCorpusAtMaturity, currencyFormat)}
                </span>
              </div>
              {reason.trim() && (
                <div className="flex justify-between gap-4">
                  <span>REASON RECORDED</span>
                  <span className="font-extrabold text-right">{reason.trim()}</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t-[3px] border-[var(--ink)]">
              <button
                type="button"
                onClick={() => setConfirmStep(false)}
                disabled={saving}
                className="poster-btn-secondary px-5 text-xs sm:text-sm uppercase"
              >
                ← BACK TO EDIT
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={saving}
                className="poster-btn-primary inline-flex items-center gap-2 px-6 text-xs sm:text-sm uppercase"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                {saving ? 'SAVING REVISION...' : 'CONFIRM & SAVE PLAN VERSION'}
              </button>
            </div>
          </div>
        ) : (
          /* EDITOR + LIVE RECALCULATION VIEW */
          <div className="w-full">
            {/* ACTION MODE STRIP */}
            <div className="grid grid-cols-3 border-b-[3px] border-[var(--ink)] bg-[var(--paper)]">
              <button
                type="button"
                onClick={() => setAction('MODIFY')}
                className={`min-h-[48px] px-3 py-2.5 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-extrabold uppercase border-r-2 border-[var(--ink)] transition-colors ${
                  action === 'MODIFY'
                    ? 'bg-[var(--ink)] text-[var(--lime)]'
                    : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                }`}
              >
                <Sliders className="w-4 h-4 shrink-0" />
                <span>ADJUST SIP</span>
              </button>
              <button
                type="button"
                onClick={() => setAction(isCurrentlyPaused ? 'RESUME' : 'PAUSE')}
                className={`min-h-[48px] px-3 py-2.5 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-extrabold uppercase border-r-2 border-[var(--ink)] transition-colors ${
                  action === 'PAUSE' || action === 'RESUME'
                    ? 'bg-[var(--ink)] text-[var(--lime)]'
                    : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                }`}
              >
                {isCurrentlyPaused ? (
                  <PlayCircle className="w-4 h-4 shrink-0" />
                ) : (
                  <PauseCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{isCurrentlyPaused ? 'RESUME SIP' : 'PAUSE SIP'}</span>
              </button>
              <button
                type="button"
                onClick={() => setAction('SKIP_MONTHS')}
                className={`min-h-[48px] px-3 py-2.5 inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-extrabold uppercase transition-colors ${
                  action === 'SKIP_MONTHS'
                    ? 'bg-[var(--ink)] text-[var(--lime)]'
                    : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                }`}
              >
                <SkipForward className="w-4 h-4 shrink-0" />
                <span>SKIP MONTHS</span>
              </button>
            </div>

            {/* CONTROLS GRID */}
            <div className="p-5 sm:p-6 bg-[var(--paper)] border-b-[3px] border-[var(--ink)] space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {action !== 'PAUSE' && action !== 'SKIP_MONTHS' && (
                  <div>
                    <label className="block font-mono text-[11px] uppercase mb-1.5">
                      NEW MONTHLY SIP (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={newMonthlySip}
                      onChange={(e) => {
                        setNewMonthlySip(Math.max(0, Number(e.target.value) || 0));
                        setStrategyChosen('CUSTOM');
                      }}
                      className="poster-input w-full px-3 py-2 font-mono text-base font-medium"
                    />
                    <div className="mt-1.5 flex items-center gap-1">
                      {[-5000, -2000, 2000, 5000].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => {
                            setNewMonthlySip((prev) => Math.max(0, prev + delta));
                            setStrategyChosen('CUSTOM');
                          }}
                          className="flex-1 py-1 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[10px] font-bold"
                        >
                          {delta > 0 ? `+${delta / 1000}K` : `${delta / 1000}K`}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1.5">
                    EFFECTIVE DATE
                  </label>
                  <input
                    type="date"
                    value={effectiveDate}
                    onChange={(e) => setEffectiveDate(e.target.value)}
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                  <span className="block font-mono text-[10px] mt-1 uppercase">
                    APPLIES IN {getFinancialYearLabel(effectiveDate)}
                  </span>
                </div>

                <div>
                  <label className="block font-mono text-[11px] uppercase mb-1.5">
                    MONTHLY SIP DATE (1–28)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={sipDayOfMonth}
                    onChange={(e) =>
                      setSipDayOfMonth(Math.max(1, Math.min(28, Number(e.target.value) || 5)))
                    }
                    className="poster-input w-full px-3 py-2 font-mono text-sm"
                  />
                  <span className="block font-mono text-[10px] mt-1 uppercase">
                    DAY {sipDayOfMonth} OF EVERY MONTH
                  </span>
                </div>

                {action === 'PAUSE' ? (
                  <div>
                    <label className="block font-mono text-[11px] uppercase mb-1.5">
                      PAUSE UNTIL (OPTIONAL)
                    </label>
                    <input
                      type="date"
                      value={pausedUntil}
                      onChange={(e) => setPausedUntil(e.target.value)}
                      className="poster-input w-full px-3 py-2 font-mono text-sm"
                    />
                    <span className="block font-mono text-[10px] mt-1 uppercase">
                      LEAVE EMPTY FOR INDEFINITE PAUSE
                    </span>
                  </div>
                ) : (
                  <div>
                    <label className="block font-mono text-[11px] uppercase mb-1.5">
                      DURATION SCOPE
                    </label>
                    <div className="grid grid-cols-2 border-2 border-[var(--ink)] min-h-[44px]">
                      <button
                        type="button"
                        onClick={() => setApplyForwardYears(false)}
                        className={`px-2 py-2 text-[11px] font-extrabold uppercase border-r-2 border-[var(--ink)] ${
                          !applyForwardYears
                            ? 'bg-[var(--ink)] text-[var(--lime)]'
                            : 'bg-[var(--paper)] text-[var(--ink)]'
                        }`}
                      >
                        THIS YEAR
                      </button>
                      <button
                        type="button"
                        onClick={() => setApplyForwardYears(true)}
                        className={`px-2 py-2 text-[11px] font-extrabold uppercase ${
                          applyForwardYears
                            ? 'bg-[var(--ink)] text-[var(--lime)]'
                            : 'bg-[var(--paper)] text-[var(--ink)]'
                        }`}
                      >
                        FORWARD
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {action === 'SKIP_MONTHS' && (
                <div className="p-4 bg-[var(--mint)] border-2 border-[var(--ink)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold uppercase">
                      SELECT MONTHS TO SKIP IN {skipYear} ({skippedMonths.length} TOTAL SKIPPED)
                    </span>
                    <div className="flex items-center gap-1.5">
                      {[currentYear - 1, currentYear, currentYear + 1, currentYear + 2].map((yr) => (
                        <button
                          key={yr}
                          type="button"
                          onClick={() => setSkipYear(yr)}
                          className={`px-2.5 py-1 border-2 border-[var(--ink)] font-mono text-xs font-bold ${
                            skipYear === yr
                              ? 'bg-[var(--ink)] text-[var(--lime)]'
                              : 'bg-[var(--paper)] text-[var(--ink)]'
                          }`}
                        >
                          {yr}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-12 gap-1.5">
                    {MONTH_LABELS.map((label, idx) => {
                      const ym = `${skipYear}-${String(idx + 1).padStart(2, '0')}`;
                      const isSkipped = skippedMonths.includes(ym);
                      return (
                        <button
                          key={ym}
                          type="button"
                          onClick={() => toggleSkipMonth(idx)}
                          className={`min-h-[40px] border-2 border-[var(--ink)] font-mono text-xs font-bold uppercase ${
                            isSkipped
                              ? 'bg-[var(--vermilion)] text-[var(--ink)] line-through'
                              : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-mono text-[11px] uppercase mb-1.5">
                  REASON FOR MODIFICATION (OPTIONAL · SAVED IN PLAN HISTORY)
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Temporary cashflow squeeze / salary hike / sabbatical"
                  className="poster-input w-full px-3 py-2 text-sm"
                />
              </div>
            </div>

            {/* SHORTFALL OR SURPLUS WARNING BANNER */}
            {impact.hasShortfall ? (
              <div className="bg-[var(--yellow)] text-[var(--ink)] px-5 sm:px-6 py-4 border-b-[3px] border-[var(--ink)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-extrabold text-sm uppercase">
                      ▼ PROJECTED SHORTFALL OF{' '}
                      {formatINR(Math.abs(impact.expectedShortfallOrSurplus), currencyFormat)} AT{' '}
                      {goal.targetYear}
                    </p>
                    <p className="font-mono text-xs mt-0.5">
                      CHOOSE ONE OF THE THREE RECOVERY STRATEGIES BELOW, OR KEEP YOUR REVISED SIP.
                    </p>
                  </div>
                </div>
                <span className="font-mono text-xs font-extrabold uppercase whitespace-nowrap">
                  DELAY: +{impact.timelineDelayYears}Y
                </span>
              </div>
            ) : (
              <div className="bg-[var(--mint)] text-[var(--ink)] px-5 sm:px-6 py-3.5 border-b-[3px] border-[var(--ink)] flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--gain)]">
                  ▲ GOAL FULLY FUNDED · PROJECTED SURPLUS{' '}
                  {formatINR(Math.max(0, impact.expectedShortfallOrSurplus), currencyFormat)}
                </span>
                <span className="font-mono text-xs uppercase">
                  TARGET YEAR {goal.targetYear} ON TRACK
                </span>
              </div>
            )}

            {/* 7 RECALCULATED METRICS STRIP */}
            <div className="grid grid-cols-2 lg:grid-cols-4 bg-[var(--paper)] border-b-[3px] border-[var(--ink)]">
              <div className="p-4 border-r-2 border-b-2 lg:border-b-0 border-[var(--ink)]">
                <span className="block font-mono text-[11px] uppercase">PROJECTED MATURITY</span>
                <span className="poster-display text-2xl sm:text-3xl tabular-nums block mt-1">
                  {formatINR(impact.projectedCorpusAtMaturity, currencyFormat)}
                </span>
                <span className="font-mono text-[11px] block mt-0.5">
                  TARGET {formatINR(impact.requiredTargetCorpus, currencyFormat)}
                </span>
              </div>
              <div className="p-4 lg:border-r-2 border-b-2 lg:border-b-0 border-[var(--ink)]">
                <span className="block font-mono text-[11px] uppercase">REVISED SIP REQUIRED</span>
                <span className="poster-display text-2xl sm:text-3xl tabular-nums block mt-1">
                  {formatINR(impact.revisedMonthlySipRequired, 'FULL')}
                </span>
                <span className="font-mono text-[11px] block mt-0.5">
                  REQ STEP-UP {impact.requiredStepUpPercent}%/YR
                </span>
              </div>
              <div className="p-4 border-r-2 border-[var(--ink)]">
                <span className="block font-mono text-[11px] uppercase">REMAINING INVESTMENT</span>
                <span className="poster-display text-2xl sm:text-3xl tabular-nums block mt-1">
                  {formatINR(impact.remainingInvestmentRequired, currencyFormat)}
                </span>
                <span className="font-mono text-[11px] block mt-0.5">
                  EST ACHIEVEMENT {impact.estimatedGoalAchievementYear}
                </span>
              </div>
              <div className="p-4">
                <span className="block font-mono text-[11px] uppercase">
                  GLIDE SPLIT ({impact.currentGlideEquityPercent}E / {impact.currentGlideDebtPercent}D)
                </span>
                <span className="poster-display text-2xl sm:text-3xl tabular-nums block mt-1">
                  {formatINR(impact.revisedEquityMonthlySip, 'FULL')}
                </span>
                <span className="font-mono text-[11px] block mt-0.5">
                  EQ · {formatINR(impact.revisedDebtMonthlySip, 'FULL')} DEBT /MO
                </span>
              </div>
            </div>

            {/* 3 STRATEGIC OUTCOMES SELECTOR */}
            <div className="p-5 sm:p-6 bg-[var(--paper)] border-b-[3px] border-[var(--ink)] space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="poster-display text-xl uppercase">
                  CHOOSE ADJUSTMENT OUTCOME
                </h3>
                <button
                  type="button"
                  onClick={() => setStrategyChosen('CUSTOM')}
                  className={`font-mono text-xs uppercase px-3 py-1 border-2 border-[var(--ink)] font-bold ${
                    strategyChosen === 'CUSTOM'
                      ? 'bg-[var(--ink)] text-[var(--lime)]'
                      : 'bg-[var(--paper)] text-[var(--ink)]'
                  }`}
                >
                  {strategyChosen === 'CUSTOM' ? '● ' : ''}KEEP REVISED SIP (
                  {formatINR(impact.proposedMonthlySip, 'FULL')}/MO)
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Outcome 1: Maintain Goal Date */}
                <button
                  type="button"
                  onClick={() => setStrategyChosen('MAINTAIN_DATE')}
                  className={`text-left p-4 border-[3px] border-[var(--ink)] transition-colors flex flex-col justify-between gap-2 ${
                    strategyChosen === 'MAINTAIN_DATE'
                      ? 'bg-[var(--lime)]'
                      : 'bg-[var(--paper)] hover:bg-[var(--mint)]'
                  }`}
                >
                  <div>
                    <p className="font-mono text-[11px] uppercase font-bold">
                      01 · MAINTAIN GOAL DATE ({goal.targetYear})
                    </p>
                    <p className="poster-display text-2xl mt-1 tabular-nums">
                      {formatINR(impact.outcomes.maintainGoalDate.requiredFutureMonthlySip, 'FULL')}
                      /MO
                    </p>
                  </div>
                  <p className="font-mono text-xs">
                    {impact.outcomes.maintainGoalDate.additionalMonthlySip > 0
                      ? `+${formatINR(impact.outcomes.maintainGoalDate.additionalMonthlySip, 'FULL')}/MO OR ${impact.outcomes.maintainGoalDate.requiredStepUpPercent}% ANNUAL STEP-UP`
                      : 'ON TRACK AT CURRENT SIP'}
                  </p>
                </button>

                {/* Outcome 2: Extend Goal Date */}
                <button
                  type="button"
                  onClick={() => setStrategyChosen('EXTEND_DATE')}
                  className={`text-left p-4 border-[3px] border-[var(--ink)] transition-colors flex flex-col justify-between gap-2 ${
                    strategyChosen === 'EXTEND_DATE'
                      ? 'bg-[var(--lime)]'
                      : 'bg-[var(--paper)] hover:bg-[var(--mint)]'
                  }`}
                >
                  <div>
                    <p className="font-mono text-[11px] uppercase font-bold">
                      02 · EXTEND GOAL DATE
                    </p>
                    <p className="poster-display text-2xl mt-1 tabular-nums">
                      {impact.outcomes.extendGoalDate.newTargetYear}{' '}
                      {impact.outcomes.extendGoalDate.extensionYears > 0
                        ? `(+${impact.outcomes.extendGoalDate.extensionYears}Y)`
                        : '(NO DELAY)'}
                    </p>
                  </div>
                  <p className="font-mono text-xs">
                    KEEP {formatINR(impact.outcomes.extendGoalDate.monthlySip, 'FULL')}/MO · PROJ{' '}
                    {formatINR(impact.outcomes.extendGoalDate.projectedCorpusAtNewDate, currencyFormat)}
                  </p>
                </button>

                {/* Outcome 3: Adjust Goal Target */}
                <button
                  type="button"
                  onClick={() => setStrategyChosen('ADJUST_TARGET')}
                  className={`text-left p-4 border-[3px] border-[var(--ink)] transition-colors flex flex-col justify-between gap-2 ${
                    strategyChosen === 'ADJUST_TARGET'
                      ? 'bg-[var(--lime)]'
                      : 'bg-[var(--paper)] hover:bg-[var(--mint)]'
                  }`}
                >
                  <div>
                    <p className="font-mono text-[11px] uppercase font-bold">
                      03 · ADJUST GOAL TARGET
                    </p>
                    <p className="poster-display text-2xl mt-1 tabular-nums">
                      {formatINR(impact.outcomes.adjustGoalTarget.revisedInflatedTarget, currencyFormat)}
                    </p>
                  </div>
                  <p className="font-mono text-xs">
                    {impact.outcomes.adjustGoalTarget.targetReductionPercent > 0
                      ? `-${impact.outcomes.adjustGoalTarget.targetReductionPercent}% BASE NEED (${formatINR(impact.outcomes.adjustGoalTarget.revisedBaseTargetNeed, currencyFormat)} TODAY)`
                      : 'NO TARGET REDUCTION NEEDED'}
                  </p>
                </button>
              </div>
            </div>

            {/* ORIGINAL VS REVISED CHART (INK) */}
            <div className="on-ink bg-[var(--ink)] text-[var(--paper)] p-5 sm:p-6 border-b-[3px] border-[var(--ink)]">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <span className="poster-display text-xl uppercase text-[var(--paper)]">
                  ORIGINAL PLAN VS REVISED PROJECTION
                </span>
                <div className="flex items-center gap-5 font-mono text-xs uppercase">
                  <span className="inline-flex items-center gap-2 text-[var(--lime)]">
                    <span className="inline-block w-5 h-[4px] bg-[var(--lime)]" />
                    REVISED
                  </span>
                  <span className="inline-flex items-center gap-2 text-[var(--paper)]">
                    <span className="inline-block w-5 border-t-2 border-dashed border-[var(--paper)]" />
                    ORIGINAL
                  </span>
                </div>
              </div>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={impact.comparisonSeries} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                    <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="year"
                      tick={{ fill: '#F1F1EA', fontSize: 11, fontFamily: 'DM Mono, monospace' }}
                      axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={(v) => formatINR(v, 'COMPACT')}
                      tick={{ fill: '#F1F1EA', fontSize: 11, fontFamily: 'DM Mono, monospace' }}
                      axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                      tickLine={false}
                      width={70}
                    />
                    <Tooltip
                      formatter={(val, name) => [
                        formatINR(Number(val ?? 0), currencyFormat),
                        String(name ?? '').toUpperCase(),
                      ]}
                      contentStyle={{
                        backgroundColor: '#111111',
                        border: '2px solid #F1F1EA',
                        borderRadius: 0,
                        color: '#F1F1EA',
                        fontFamily: 'DM Mono, monospace',
                        fontSize: '12px',
                      }}
                      labelStyle={{ color: '#D7FF3E', fontWeight: 700 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="originalCorpus"
                      name="Original Plan"
                      stroke="#F1F1EA"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="revisedCorpus"
                      name="Revised Plan"
                      stroke="#D7FF3E"
                      strokeWidth={4}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* FOOTER ACTIONS */}
            <div className="p-5 sm:p-6 bg-[var(--paper)] flex flex-wrap items-center justify-between gap-3">
              <div className="font-mono text-xs flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                <span>
                  ORIGINAL SIP {formatINR(goal.originalPlan?.initialMonthlySip ?? goal.initialMonthlySip, 'FULL')} →{' '}
                  REVISED {formatINR(effectiveSummarySip, 'FULL')}/MO
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="poster-btn-secondary px-5 text-xs sm:text-sm uppercase"
                >
                  CANCEL
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmStep(true)}
                  className="poster-btn-primary inline-flex items-center gap-2 px-6 text-xs sm:text-sm uppercase"
                >
                  REVIEW &amp; SAVE
                  <ArrowRight className="w-4 h-4 stroke-[3]" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
