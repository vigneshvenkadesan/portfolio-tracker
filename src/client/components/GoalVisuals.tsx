import React from 'react';
import { calculateGoalProjection, getStepUpForYear } from '../../shared/financeEngine.ts';
import { formatINR } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  DashboardSummary,
  GoalDoc,
  GoalHealthSummary,
  GoalProjectionResult,
  GoalType,
  InvestmentDoc,
} from '../../shared/types.ts';

export type GoalMotifKind =
  | 'home'
  | 'education'
  | 'retirement'
  | 'car'
  | 'vacation'
  | 'emergency'
  | 'insurance'
  | 'freedom'
  | 'custom';

export type GoalStatusKey = 'AHEAD' | 'ON_TRACK' | 'NEEDS_ATTENTION';

export interface EnrichedGoalMetrics {
  goal: GoalDoc;
  summary?: GoalHealthSummary;
  projection: GoalProjectionResult;
  motif: GoalMotifKind;
  targetCorpus: number;
  currentValue: number;
  netInvested: number;
  remainingAmount: number;
  completionPercent: number;
  yearsRemaining: number;
  plannedMonthlySip: number;
  nextYearMonthlySip: number;
  currentStepUpPercent: number;
  projectedCorpusAtTarget: number;
  surplusOrShortfall: number;
  projectedCoveragePercent: number;
  actualEquityPercent: number;
  actualDebtPercent: number;
  targetEquityPercent: number;
  targetDebtPercent: number;
  driftPercent: number;
  driftAlert: boolean;
  status: GoalStatusKey;
  statusLabel: string;
  statusDescription: string;
  additionalMonthlySipNeeded: number;
}

export interface WealthInsight {
  id: string;
  title: string;
  category: string;
  tone: 'positive' | 'warning' | 'neutral';
  what: string;
  why: string;
  action: string;
  goalId?: string;
  goalName?: string;
}

export function getGoalMotifKind(type: GoalType, name: string): GoalMotifKind {
  const n = name.toLowerCase();
  if (n.includes('car') || n.includes('vehicle') || n.includes('auto') || n.includes('suv')) {
    return 'car';
  }
  if (
    n.includes('vacation') ||
    n.includes('travel') ||
    n.includes('holiday') ||
    n.includes('europe') ||
    n.includes('trip') ||
    n.includes('world')
  ) {
    return 'vacation';
  }
  if (n.includes('freedom') || n.includes('fire') || n.includes('independence')) {
    return 'freedom';
  }
  if (type === 'HOME' || n.includes('home') || n.includes('house') || n.includes('property')) {
    return 'home';
  }
  if (
    type === 'EDUCATION' ||
    n.includes('education') ||
    n.includes('college') ||
    n.includes('child') ||
    n.includes('university') ||
    n.includes('school')
  ) {
    return 'education';
  }
  if (type === 'RETIREMENT' || n.includes('retire') || n.includes('pension')) {
    return 'retirement';
  }
  if (type === 'EMERGENCY' || n.includes('emergency') || n.includes('rainy') || n.includes('buffer')) {
    return 'emergency';
  }
  if (type === 'INSURANCE' || n.includes('insurance') || n.includes('health') || n.includes('medical')) {
    return 'insurance';
  }
  return 'custom';
}

export function getGoalCategoryLabel(motif: GoalMotifKind): string {
  switch (motif) {
    case 'home':
      return 'Real Estate';
    case 'education':
      return 'Education';
    case 'retirement':
      return 'Retirement';
    case 'car':
      return 'Mobility';
    case 'vacation':
      return 'Global Travel';
    case 'emergency':
      return 'Safety Net';
    case 'insurance':
      return 'Protection';
    case 'freedom':
      return 'Financial Freedom';
    default:
      return 'Life Milestone';
  }
}

/**
 * Editorial fine-line SVG motifs designed specifically for personal wealth milestones.
 * Uses forest emerald, muted teal, and soft gold strokes on a subtle tinted architectural frame.
 */
export function GoalIllustration({
  motif,
  size = 48,
  className = '',
}: {
  motif: GoalMotifKind;
  size?: number;
  className?: string;
}) {
  const frameClasses: Record<GoalMotifKind, string> = {
    home: 'bg-[#EEF5F0] dark:bg-emerald-950/50 text-[#14532D] dark:text-emerald-300',
    education: 'bg-[#EDF5F4] dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-300',
    retirement: 'bg-[#F8F3E8] dark:bg-amber-950/40 text-[#8F6B28] dark:text-amber-300',
    car: 'bg-[#EEF4F2] dark:bg-emerald-950/45 text-[#14532D] dark:text-emerald-300',
    vacation: 'bg-[#EDF5F6] dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-300',
    emergency: 'bg-[#F2F5F1] dark:bg-emerald-950/40 text-[#166534] dark:text-emerald-300',
    insurance: 'bg-[#F5F3EC] dark:bg-stone-800/70 text-[#7C5F29] dark:text-amber-300',
    freedom: 'bg-[#F8F3E8] dark:bg-amber-950/40 text-[#14532D] dark:text-emerald-300',
    custom: 'bg-[#F2F3EF] dark:bg-stone-800/70 text-[#14532D] dark:text-emerald-300',
  };

  return (
    <div
      style={{ width: size, height: size }}
      className={`rounded-2xl flex items-center justify-center shrink-0 border border-black/[0.05] dark:border-white/[0.06] ${frameClasses[motif]} ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 40 40"
        fill="none"
        className="w-[68%] h-[68%]"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {motif === 'home' && (
          <>
            <path d="M6 19.5L20 8L34 19.5" />
            <path d="M10.5 16.5V32H29.5V16.5" />
            <path d="M17 32V23.5H23V32" stroke="#B88E3F" />
            <circle cx="20" cy="14.5" r="1.6" fill="#B88E3F" stroke="none" />
          </>
        )}
        {motif === 'education' && (
          <>
            <path d="M5 15.5L20 8.5L35 15.5L20 22.5L5 15.5Z" />
            <path d="M11 18.5V26.5C11 28.5 15 30.5 20 30.5C25 30.5 29 28.5 29 26.5V18.5" />
            <path d="M32 17V26" stroke="#B88E3F" />
            <circle cx="32" cy="27.5" r="1.6" fill="#B88E3F" stroke="none" />
          </>
        )}
        {motif === 'retirement' && (
          <>
            <path d="M6 28H34" />
            <path d="M10 32H30" strokeOpacity="0.55" />
            <path d="M11 28A9 9 0 0 1 29 28" />
            <path d="M20 9V13" stroke="#B88E3F" />
            <path d="M10.5 14L13.2 16.7" stroke="#B88E3F" />
            <path d="M29.5 14L26.8 16.7" stroke="#B88E3F" />
            <circle cx="20" cy="23.5" r="2.2" fill="#B88E3F" stroke="none" />
          </>
        )}
        {motif === 'car' && (
          <>
            <path d="M7.5 23.5L10.5 15.5C11.1 14 12.5 13 14.1 13H25.9C27.5 13 28.9 14 29.5 15.5L32.5 23.5" />
            <rect x="6" y="23" width="28" height="6" rx="2.2" />
            <circle cx="12.5" cy="29.5" r="2.5" fill="currentColor" stroke="none" />
            <circle cx="27.5" cy="29.5" r="2.5" fill="currentColor" stroke="none" />
            <path d="M15 18.5H25" stroke="#B88E3F" />
          </>
        )}
        {motif === 'vacation' && (
          <>
            <circle cx="20" cy="20" r="12" strokeOpacity="0.4" />
            <ellipse cx="20" cy="20" rx="5.5" ry="12" strokeOpacity="0.4" />
            <path d="M8.5 20H31.5" strokeOpacity="0.4" />
            <path d="M11 26L28 13" stroke="#B88E3F" strokeWidth="1.9" />
            <path d="M23.5 12.5L29 12.5L27.5 17.8" stroke="#B88E3F" strokeWidth="1.9" />
          </>
        )}
        {motif === 'emergency' && (
          <>
            <path d="M20 7.5L31 12V20.5C31 27.2 26.2 31.8 20 33.5C13.8 31.8 9 27.2 9 20.5V12L20 7.5Z" />
            <path d="M15.5 20.5L18.5 23.5L25 17" stroke="#B88E3F" strokeWidth="1.9" />
          </>
        )}
        {motif === 'insurance' && (
          <>
            <path d="M20 9C13.5 9 8.5 13.8 8.5 20H31.5C31.5 13.8 26.5 9 20 9Z" />
            <path d="M20 20V29.5C20 31.2 18.6 32.5 17 32.5C15.5 32.5 14.5 31.5 14.5 30.2" />
            <path d="M20 6.5V9" stroke="#B88E3F" />
            <path d="M15 20C15 15 17 10.5 20 9" strokeOpacity="0.45" />
            <path d="M25 20C25 15 23 10.5 20 9" strokeOpacity="0.45" />
          </>
        )}
        {motif === 'freedom' && (
          <>
            <circle cx="20" cy="20" r="12" />
            <polygon points="20,11 23,20 20,29 17,20" stroke="#B88E3F" fill="none" />
            <circle cx="20" cy="20" r="1.8" fill="#B88E3F" stroke="none" />
          </>
        )}
        {motif === 'custom' && (
          <>
            <path d="M8 29L15.5 21.5L21 25.5L31.5 13" />
            <path d="M25.5 13H31.5V19" />
            <circle cx="15.5" cy="21.5" r="2" fill="#B88E3F" stroke="none" />
            <circle cx="21" cy="25.5" r="2" fill="#B88E3F" stroke="none" />
          </>
        )}
      </svg>
    </div>
  );
}

/**
 * Large Editorial Radial Progress Visualization for the Overall Financial Future hero.
 * Renders a refined dual-track SVG progress ring with subtle tick marks and gold milestone cap.
 */
export function RadialWealthRing({
  completionPercent,
  equityPercent,
  size = 216,
  strokeWidth = 14,
  centerValue,
  centerLabel,
  subLabel,
}: {
  completionPercent: number;
  equityPercent: number;
  size?: number;
  strokeWidth?: number;
  centerValue: string;
  centerLabel: string;
  subLabel?: string;
}) {
  const clamped = Math.max(0, Math.min(100, completionPercent));
  const clampedEq = Math.max(0, Math.min(100, equityPercent));
  const center = size / 2;
  const radius = center - strokeWidth - 6;
  const innerRadius = radius - 16;
  const circumference = 2 * Math.PI * radius;
  const innerCircumference = 2 * Math.PI * innerRadius;
  const dashOffset = circumference - (clamped / 100) * circumference;
  const eqOffset = innerCircumference - (clampedEq / 100) * innerCircumference;

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id="wealthRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#14532D" />
            <stop offset="65%" stopColor="#0F766E" />
            <stop offset="100%" stopColor="#B88E3F" />
          </linearGradient>
          <linearGradient id="wealthRingGradDark" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#34D399" />
            <stop offset="65%" stopColor="#2DD4BF" />
            <stop offset="100%" stopColor="#D2AD62" />
          </linearGradient>
        </defs>

        {/* Outer completion track */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          className="text-stone-200/80 dark:text-stone-800"
          strokeWidth={strokeWidth}
        />

        {/* Outer completion arc */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="url(#wealthRingGrad)"
          className="dark:[stroke:url(#wealthRingGradDark)] transition-all duration-700 ease-out"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
        />

        {/* Inner subtle Equity vs Debt balance ring */}
        <circle
          cx={center}
          cy={center}
          r={innerRadius}
          fill="none"
          stroke="currentColor"
          className="text-stone-200/60 dark:text-stone-800/70"
          strokeWidth={3.5}
        />
        <circle
          cx={center}
          cy={center}
          r={innerRadius}
          fill="none"
          stroke="#B88E3F"
          strokeOpacity="0.7"
          strokeWidth={3.5}
          strokeDasharray={innerCircumference}
          strokeDashoffset={eqOffset}
          strokeLinecap="round"
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-5">
        <span className="text-[11px] uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400 font-medium">
          {centerLabel}
        </span>
        <span className="mt-1 text-3xl sm:text-4xl font-display font-semibold tracking-tight tabular-nums text-stone-900 dark:text-stone-50">
          {centerValue}
        </span>
        {subLabel && (
          <span className="mt-1 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            {subLabel}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Compact circular completion ring for individual goal cards and milestone markers.
 */
export function CompactProgressRing({
  percent,
  status,
  size = 56,
  strokeWidth = 5,
}: {
  percent: number;
  status: GoalStatusKey;
  size?: number;
  strokeWidth?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const center = size / 2;
  const radius = center - strokeWidth;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  const strokeColorClass =
    status === 'NEEDS_ATTENTION'
      ? 'text-amber-600 dark:text-amber-400'
      : status === 'AHEAD'
        ? 'text-[#14532D] dark:text-emerald-400'
        : 'text-[#0F766E] dark:text-teal-400';

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          className="text-stone-200/80 dark:text-stone-800"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          className={`${strokeColorClass} transition-all duration-500 ease-out`}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute text-[11px] font-mono font-semibold tabular-nums text-stone-800 dark:text-stone-100">
        {Math.round(clamped)}%
      </span>
    </div>
  );
}

/**
 * Binary-search helper to calculate the exact additional monthly SIP required
 * for a goal with a projected shortfall to reach 100% of its inflation-adjusted target.
 */
function solveAdditionalMonthlySip(
  goal: GoalDoc,
  actualAnnualInflowsByYear: Record<number, number>,
  actualEquityValue: number,
  actualDebtValue: number,
  targetCorpus: number,
  currentYear: number
): number {
  if (goal.targetYear <= currentYear) return 0;

  let low = 0;
  let high = Math.max(25000, Math.round(targetCorpus / 12));
  let best = 0;

  for (let iter = 0; iter < 18; iter++) {
    const mid = Math.round((low + high) / 2);
    const trialGoal: GoalDoc = {
      ...goal,
      initialMonthlySip: goal.initialMonthlySip + mid,
    };
    const res = calculateGoalProjection({
      goal: trialGoal,
      actualAnnualInflowsByYear,
      actualEquityValue,
      actualDebtValue,
      currentYear,
    });
    if (res.projectedCorpusAtTarget >= targetCorpus && res.depletionYear === null) {
      best = mid;
      high = mid;
    } else {
      low = mid + 500;
    }
  }

  // Round up cleanly to nearest ₹500
  return Math.ceil(best / 500) * 500;
}

/**
 * Enriches every GoalDoc with real-time financeEngine projection, status classification,
 * remaining target amount, next year's stepped-up SIP, and exact shortfall bridge SIP.
 */
export function computeAllEnrichedGoals(
  goals: GoalDoc[],
  dashboard: DashboardSummary,
  investments: InvestmentDoc[],
  currentYear = new Date().getFullYear()
): EnrichedGoalMetrics[] {
  const summaryMap = new Map(dashboard.goalSummaries.map((s) => [s.goalId, s]));

  // Pre-group annual inflows by goalId
  const inflowsByGoal = new Map<string, Record<number, number>>();
  for (const inv of investments) {
    const y = Number(inv.date.slice(0, 4));
    if (!Number.isFinite(y)) continue;
    let map = inflowsByGoal.get(inv.goalId);
    if (!map) {
      map = {};
      inflowsByGoal.set(inv.goalId, map);
    }
    map[y] = (map[y] ?? 0) + inv.amount;
  }

  return goals.map((goal) => {
    const summary = summaryMap.get(goal._id);
    const actualEquityValue = summary?.equityValue ?? 0;
    const actualDebtValue = summary?.debtValue ?? 0;
    const actualInflows = inflowsByGoal.get(goal._id) ?? {};

    const projection = calculateGoalProjection({
      goal,
      actualAnnualInflowsByYear: actualInflows,
      actualEquityValue,
      actualDebtValue,
      currentYear,
    });

    const targetCorpus = Math.max(
      1,
      goal.type === 'RETIREMENT'
        ? projection.requiredRetirementCorpus
        : projection.inflatedTargetAtGoalYear
    );
    const currentValue = summary?.currentValue ?? goal.startingCorpus;
    const netInvested = summary?.netInvested ?? 0;
    const remainingAmount = Math.max(0, targetCorpus - currentValue);
    const completionPercent = Math.min(100, Number(((currentValue / targetCorpus) * 100).toFixed(1)));
    const yearsRemaining = Math.max(0, goal.targetYear - currentYear);

    const currentRow =
      projection.rows.find((r) => r.year === currentYear) ??
      projection.rows.find((r) => r.year > currentYear) ??
      projection.rows[0];
    const nextRow = projection.rows.find((r) => r.year === currentYear + 1);

    const plannedMonthlySip = currentRow?.plannedMonthlySip ?? goal.initialMonthlySip;
    const nextYearMonthlySip = nextRow?.plannedMonthlySip ?? plannedMonthlySip;
    const currentStepUpPercent = getStepUpForYear(goal.stepUpSchedule, currentYear + 1);

    const projectedCorpusAtTarget = projection.projectedCorpusAtTarget;
    const surplusOrShortfall = projectedCorpusAtTarget - targetCorpus;
    const projectedCoveragePercent = Number(
      ((projectedCorpusAtTarget / targetCorpus) * 100).toFixed(1)
    );

    const actualEquityPercent =
      currentValue > 0
        ? projection.rebalancing.actualEquityPercent
        : projection.rebalancing.targetEquityPercent;
    const actualDebtPercent = Number((100 - actualEquityPercent).toFixed(1));

    let status: GoalStatusKey = 'ON_TRACK';
    let statusLabel = 'On Track';
    let statusDescription = 'Current investments and planned SIPs are progressing on schedule.';

    if (projection.depletionYear !== null || projectedCoveragePercent < 93) {
      status = 'NEEDS_ATTENTION';
      statusLabel = 'Needs Attention';
      statusDescription =
        projection.depletionYear !== null
          ? `Projected retirement drawdown depletes by ${projection.depletionYear}.`
          : `Projected corpus covers ${projectedCoveragePercent.toFixed(0)}% of inflated target.`;
    } else if (projectedCoveragePercent >= 108 || completionPercent >= 100) {
      status = 'AHEAD';
      statusLabel = 'Ahead of Schedule';
      statusDescription = `Projected to finish ${Math.round(projectedCoveragePercent - 100)}% ahead of target corpus.`;
    }

    const additionalMonthlySipNeeded =
      status === 'NEEDS_ATTENTION'
        ? solveAdditionalMonthlySip(
            goal,
            actualInflows,
            actualEquityValue,
            actualDebtValue,
            targetCorpus,
            currentYear
          )
        : 0;

    return {
      goal,
      summary,
      projection,
      motif: getGoalMotifKind(goal.type, goal.name),
      targetCorpus,
      currentValue,
      netInvested,
      remainingAmount,
      completionPercent,
      yearsRemaining,
      plannedMonthlySip,
      nextYearMonthlySip,
      currentStepUpPercent,
      projectedCorpusAtTarget,
      surplusOrShortfall,
      projectedCoveragePercent,
      actualEquityPercent,
      actualDebtPercent,
      targetEquityPercent: projection.rebalancing.targetEquityPercent,
      targetDebtPercent: projection.rebalancing.targetDebtPercent,
      driftPercent: projection.rebalancing.driftPercent,
      driftAlert: projection.rebalancing.driftAlert,
      status,
      statusLabel,
      statusDescription,
      additionalMonthlySipNeeded,
    };
  });
}

/**
 * Generates real, math-backed, plain-English Financial Insights explaining:
 * 1. What is happening
 * 2. Why it matters
 * 3. What action the user can take
 */
export function generateWealthInsights(
  enrichedGoals: EnrichedGoalMetrics[],
  currencyFormat: CurrencyFormat
): WealthInsight[] {
  const insights: WealthInsight[] = [];

  // 1. Highest-priority shortfall / attention insight
  const needingAttention = [...enrichedGoals]
    .filter((g) => g.status === 'NEEDS_ATTENTION')
    .sort((a, b) => a.projectedCoveragePercent - b.projectedCoveragePercent);

  if (needingAttention.length > 0) {
    const g = needingAttention[0];
    const gap = Math.abs(g.surplusOrShortfall);
    insights.push({
      id: `shortfall-${g.goal._id}`,
      title: `${g.goal.name} needs a funding boost`,
      category: 'Funding Gap',
      tone: 'warning',
      what: `At your current SIP of ${formatINR(g.plannedMonthlySip, currencyFormat)}/mo, your ${g.goal.name} corpus is projected to fall short by ${formatINR(gap, currencyFormat)} by ${g.goal.targetYear}.`,
      why: `Inflation at ${g.goal.inflationRate}% compounds your future need to ${formatINR(g.targetCorpus, currencyFormat)}, leaving a ${Math.max(1, Math.round(100 - g.projectedCoveragePercent))}% funding gap.`,
      action:
        g.additionalMonthlySipNeeded > 0
          ? `Increase your monthly SIP by ${formatINR(g.additionalMonthlySipNeeded, 'FULL')}/mo (or raise your annual step-up by 2–3%) to close the shortfall.`
          : `Review your target timeline or top up with a lump sum inside the Goal Journey simulator.`,
      goalId: g.goal._id,
      goalName: g.goal.name,
    });
  }

  // 2. Rebalancing / asset allocation drift insight
  const driftedGoals = [...enrichedGoals]
    .filter((g) => g.driftAlert && g.currentValue > 0)
    .sort((a, b) => b.driftPercent - a.driftPercent);

  if (driftedGoals.length > 0) {
    const g = driftedGoals[0];
    const overweightEq = g.projection.rebalancing.equityDiffValue > 0;
    const shiftAmt = Math.abs(g.projection.rebalancing.equityDiffValue);
    insights.push({
      id: `drift-${g.goal._id}`,
      title: `${g.goal.name} has drifted ${g.driftPercent.toFixed(1)}% off glide path`,
      category: 'Risk & Rebalancing',
      tone: 'warning',
      what: `Equity is currently ${g.actualEquityPercent.toFixed(1)}% versus your ${g.projection.rebalancing.year} glide-path target of ${g.targetEquityPercent}%.`,
      why: overweightEq
        ? `Carrying excess equity increases downside volatility as you move closer to your ${g.goal.targetYear} milestone.`
        : `Being underweight equity can slow long-term compounding relative to your planned return assumption.`,
      action:
        g.plannedMonthlySip > 0
          ? `Redirect upcoming SIPs to ${formatINR(g.projection.rebalancing.rebalancingEquityMonthlySip, 'FULL')}/mo Equity and ${formatINR(g.projection.rebalancing.rebalancingDebtMonthlySip, 'FULL')}/mo Debt to rebalance tax-efficiently without selling.`
          : `Rebalance ${formatINR(shiftAmt, currencyFormat)} ${overweightEq ? 'from Equity to Debt' : 'from Debt to Equity'} during your annual review.`,
      goalId: g.goal._id,
      goalName: g.goal.name,
    });
  }

  // 3. Ahead-of-schedule win insight
  const aheadGoals = [...enrichedGoals]
    .filter((g) => g.status === 'AHEAD')
    .sort((a, b) => b.projectedCoveragePercent - a.projectedCoveragePercent);

  if (aheadGoals.length > 0) {
    const g = aheadGoals[0];
    const aheadPct = Math.max(1, Math.round(g.projectedCoveragePercent - 100));
    insights.push({
      id: `ahead-${g.goal._id}`,
      title: `${g.goal.name} is ${aheadPct}% ahead of target`,
      category: 'Milestone Momentum',
      tone: 'positive',
      what: `Your ${g.goal.name} portfolio is on pace to reach ${formatINR(g.projectedCorpusAtTarget, currencyFormat)} against a ${formatINR(g.targetCorpus, currencyFormat)} target by ${g.goal.targetYear}.`,
      why: `Consistent contributions and compounding have built a projected surplus of ${formatINR(Math.max(0, g.surplusOrShortfall), currencyFormat)}.`,
      action:
        needingAttention.length > 0
          ? `Consider channeling part of future SIP step-ups toward ${needingAttention[0].goal.name}, or begin de-risking equity a year early.`
          : `Stay the course and lock in gains by following the scheduled equity-to-debt glide path.`,
      goalId: g.goal._id,
      goalName: g.goal.name,
    });
  }

  // 4. Upcoming SIP step-up discipline insight
  const stepUpCandidate = [...enrichedGoals]
    .filter((g) => g.plannedMonthlySip > 0 && g.currentStepUpPercent > 0 && g.yearsRemaining > 1)
    .sort((a, b) => b.plannedMonthlySip - a.plannedMonthlySip)[0];

  if (stepUpCandidate) {
    const delta = Math.max(0, stepUpCandidate.nextYearMonthlySip - stepUpCandidate.plannedMonthlySip);
    insights.push({
      id: `stepup-${stepUpCandidate.goal._id}`,
      title: `Next annual SIP step-up adds ${formatINR(delta, 'FULL')}/mo`,
      category: 'SIP Discipline',
      tone: 'neutral',
      what: `Your ${stepUpCandidate.goal.name} plan steps up by ${stepUpCandidate.currentStepUpPercent}% next year—from ${formatINR(stepUpCandidate.plannedMonthlySip, 'FULL')}/mo to ${formatINR(stepUpCandidate.nextYearMonthlySip, 'FULL')}/mo.`,
      why: `Annual SIP step-ups do the heavy lifting against inflation without straining today's cash flow.`,
      action: `Schedule an automatic SIP top-up reminder aligned with your annual appraisal or financial year reset.`,
      goalId: stepUpCandidate.goal._id,
      goalName: stepUpCandidate.goal.name,
    });
  }

  // 5. Near-term de-risking milestone insight (goals within 3 years still holding equity)
  const nearTermWithEquity = enrichedGoals.find(
    (g) => g.yearsRemaining > 0 && g.yearsRemaining <= 3 && g.actualEquityPercent > 15 && g.currentValue > 0
  );
  if (nearTermWithEquity) {
    insights.push({
      id: `derisk-${nearTermWithEquity.goal._id}`,
      title: `Protect ${nearTermWithEquity.goal.name} within ${nearTermWithEquity.yearsRemaining} yrs`,
      category: 'Capital Protection',
      tone: 'warning',
      what: `${nearTermWithEquity.goal.name} matures in ${nearTermWithEquity.goal.targetYear} and still holds ${nearTermWithEquity.actualEquityPercent.toFixed(0)}% in Equity.`,
      why: `A sudden market drawdown within 3 years of your goal date can delay or shrink the amount available when you need it.`,
      action: `Shift equity holdings gradually into short-duration debt or liquid funds to safeguard capital.`,
      goalId: nearTermWithEquity.goal._id,
      goalName: nearTermWithEquity.goal.name,
    });
  }

  return insights.slice(0, 4);
}
