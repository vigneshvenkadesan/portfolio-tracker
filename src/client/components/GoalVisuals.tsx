import React from 'react';
import {
  aggregateGoalAnnualInflows,
  calculateGoalProjection,
  getEffectiveGoalCoverage,
  getStepUpForYear,
  resolveGoalTimeline,
} from '../../shared/financeEngine.ts';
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
  timelineStartDate: string;
  timelineEndDate: string;
  durationLabel: string;
  investmentMonths: number;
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
 * Bold geometric poster SVG motifs for personal wealth milestones.
 * Square frame with 2px solid ink border and flat poster palette fills.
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
    home: 'bg-[var(--vermilion)] text-[var(--ink)]',
    education: 'bg-[var(--lilac)] text-[var(--ink)]',
    retirement: 'bg-[var(--yellow)] text-[var(--ink)]',
    car: 'bg-[var(--mint)] text-[var(--ink)]',
    vacation: 'bg-[var(--lilac)] text-[var(--ink)]',
    emergency: 'bg-[var(--mint)] text-[var(--ink)]',
    insurance: 'bg-[var(--paper)] text-[var(--ink)]',
    freedom: 'bg-[var(--lime)] text-[var(--ink)]',
    custom: 'bg-[var(--paper)] text-[var(--ink)]',
  };

  return (
    <div
      style={{ width: size, height: size }}
      className={`flex items-center justify-center shrink-0 border-2 border-[var(--ink)] ${frameClasses[motif]} ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 40 40"
        fill="none"
        className="w-[68%] h-[68%]"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="square"
        strokeLinejoin="miter"
      >
        {motif === 'home' && (
          <>
            <path d="M6 19.5L20 8L34 19.5" />
            <path d="M10.5 16.5V32H29.5V16.5" />
            <path d="M17 32V23.5H23V32" />
            <rect x="18.5" y="13.5" width="3" height="3" fill="currentColor" stroke="none" />
          </>
        )}
        {motif === 'education' && (
          <>
            <path d="M5 15.5L20 8.5L35 15.5L20 22.5L5 15.5Z" />
            <path d="M11 18.5V26.5C11 28.5 15 30.5 20 30.5C25 30.5 29 28.5 29 26.5V18.5" />
            <path d="M32 17V26" />
            <rect x="30.5" y="26" width="3" height="3" fill="currentColor" stroke="none" />
          </>
        )}
        {motif === 'retirement' && (
          <>
            <path d="M6 28H34" />
            <path d="M10 32.5H30" />
            <path d="M11 28A9 9 0 0 1 29 28" />
            <path d="M20 9V13" />
            <path d="M10.5 14L13.2 16.7" />
            <path d="M29.5 14L26.8 16.7" />
            <rect x="18" y="21.5" width="4" height="4" fill="currentColor" stroke="none" />
          </>
        )}
        {motif === 'car' && (
          <>
            <path d="M7.5 23.5L11 14H29L32.5 23.5" />
            <rect x="6" y="23" width="28" height="6" />
            <rect x="10.5" y="29" width="4" height="3.5" fill="currentColor" stroke="none" />
            <rect x="25.5" y="29" width="4" height="3.5" fill="currentColor" stroke="none" />
            <path d="M15 18.5H25" />
          </>
        )}
        {motif === 'vacation' && (
          <>
            <circle cx="20" cy="20" r="12" />
            <ellipse cx="20" cy="20" rx="5.5" ry="12" />
            <path d="M8.5 20H31.5" />
            <path d="M11 26L28 13" strokeWidth="2.6" />
            <path d="M23.5 12.5H29V18" strokeWidth="2.6" />
          </>
        )}
        {motif === 'emergency' && (
          <>
            <path d="M20 7.5L31 12V20.5C31 27.2 26.2 31.8 20 33.5C13.8 31.8 9 27.2 9 20.5V12L20 7.5Z" />
            <path d="M15.5 20.5L18.5 23.5L25 17" strokeWidth="2.6" />
          </>
        )}
        {motif === 'insurance' && (
          <>
            <path d="M20 9C13.5 9 8.5 13.8 8.5 20H31.5C31.5 13.8 26.5 9 20 9Z" />
            <path d="M20 20V31H15" />
            <path d="M20 6V9" />
          </>
        )}
        {motif === 'freedom' && (
          <>
            <rect x="8" y="8" width="24" height="24" />
            <polygon points="20,11 24,20 20,29 16,20" fill="none" />
            <rect x="18.5" y="18.5" width="3" height="3" fill="currentColor" stroke="none" />
          </>
        )}
        {motif === 'custom' && (
          <>
            <path d="M8 29L15.5 21.5L21 25.5L31.5 13" />
            <path d="M25.5 13H31.5V19" />
            <rect x="14" y="20" width="3" height="3" fill="currentColor" stroke="none" />
            <rect x="19.5" y="24" width="3" height="3" fill="currentColor" stroke="none" />
          </>
        )}
      </svg>
    </div>
  );
}

/**
 * Stark high-contrast poster gauge block (retained for backwards compatibility).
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
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0 bg-[var(--ink)] text-[var(--paper)] border-[3px] border-[var(--ink)]"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="#2E2E2B"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="#D7FF3E"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="butt"
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
        <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--paper)]">
          {centerLabel}
        </span>
        <span className="mt-1 poster-display text-4xl text-[var(--lime)] tabular-nums">
          {centerValue}
        </span>
        <span className="mt-1 font-mono text-[11px] text-[var(--paper)] tabular-nums">
          {subLabel || `EQ ${clampedEq.toFixed(0)}%`}
        </span>
      </div>
    </div>
  );
}

/**
 * Compact square poster completion readout badge for goal cards and strips.
 */
export function CompactProgressRing({
  percent,
  status,
  size = 56,
}: {
  percent: number;
  status: GoalStatusKey;
  size?: number;
  strokeWidth?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percent));

  const bgClass =
    status === 'NEEDS_ATTENTION'
      ? 'bg-[var(--yellow)] text-[var(--ink)]'
      : status === 'AHEAD'
        ? 'bg-[var(--lime)] text-[var(--ink)]'
        : 'bg-[var(--mint)] text-[var(--ink)]';

  const symbol = status === 'NEEDS_ATTENTION' ? '▼' : status === 'AHEAD' ? '▲' : '●';

  return (
    <div
      className={`inline-flex flex-col items-center justify-center shrink-0 border-2 border-[var(--ink)] ${bgClass}`}
      style={{ width: size, height: size }}
    >
      <span className="font-mono text-[10px] leading-none">{symbol}</span>
      <span className="poster-display text-lg leading-none mt-0.5 tabular-nums">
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
  const todayIso = new Date().toISOString().slice(0, 10);
  const sipEndTimeline = resolveGoalTimeline({
    type: goal.type,
    startDate: goal.startDate,
    endDate: goal.endDate,
    durationMonths: goal.durationMonths,
    durationYears: goal.durationYears,
    startYear: goal.startYear,
    targetYear: goal.targetYear,
    payoutDurationYears: goal.payoutDurationYears ?? 1,
  });
  const effectiveEndDate = sipEndTimeline.sipEndDate ?? goal.endDate;
  if (effectiveEndDate ? effectiveEndDate <= todayIso : goal.targetYear <= currentYear) return 0;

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
    const eff = getEffectiveGoalCoverage(res);
    if (eff.effectiveProjectedCorpus >= eff.targetCorpus && res.depletionYear === null) {
      best = mid;
      high = mid;
    } else {
      low = mid + 500;
    }
  }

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
  const todayIso = new Date().toISOString().slice(0, 10);

  return goals.map((goal) => {
    const summary = summaryMap.get(goal._id);
    const actualEquityValue = summary?.equityValue ?? 0;
    const actualDebtValue = summary?.debtValue ?? 0;
    const actualInflows = aggregateGoalAnnualInflows(goal, investments, goal._id);

    const timeline = resolveGoalTimeline({
      type: goal.type,
      startDate: goal.startDate,
      endDate: goal.endDate,
      durationMonths: goal.durationMonths,
      durationYears: goal.durationYears,
      startYear: goal.startYear,
      targetYear: goal.targetYear,
      currentAge: goal.currentAge,
      lifeExpectancy: goal.lifeExpectancy,
      payoutDurationYears: goal.payoutDurationYears ?? 1,
      sipControl: goal.sipControl,
    });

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
      projection.rows.find((r) =>
        r.periodStartDate && r.periodEndDate
          ? todayIso >= r.periodStartDate && todayIso <= r.periodEndDate
          : r.year === currentYear
      ) ??
      projection.rows.find((r) =>
        r.periodStartDate ? r.periodStartDate >= todayIso : r.year >= currentYear
      ) ??
      projection.rows[0];
    const currentIdx = currentRow
      ? projection.rows.findIndex((r) => r.year === currentRow.year)
      : -1;
    const nextRow =
      currentIdx >= 0 && currentIdx + 1 < projection.rows.length
        ? projection.rows[currentIdx + 1]
        : undefined;

    const plannedMonthlySip = currentRow?.plannedMonthlySip ?? goal.initialMonthlySip;
    const nextYearMonthlySip = nextRow?.plannedMonthlySip ?? plannedMonthlySip;
    const currentStepUpPercent = getStepUpForYear(
      goal.stepUpSchedule,
      nextRow?.year ?? (currentRow?.year ?? currentYear) + 1
    );

    const effectiveCoverage = getEffectiveGoalCoverage(projection);
    const projectedCorpusAtTarget = projection.projectedCorpusAtTarget;
    const surplusOrShortfall = effectiveCoverage.surplusOrShortfall;
    const projectedCoveragePercent = Number(
      effectiveCoverage.coveragePercent.toFixed(1)
    );

    const actualEquityPercent =
      currentValue > 0
        ? projection.rebalancing.actualEquityPercent
        : projection.rebalancing.targetEquityPercent;
    const actualDebtPercent = Number((100 - actualEquityPercent).toFixed(1));

    let status: GoalStatusKey = 'ON_TRACK';
    let statusLabel = 'On Track';
    let statusDescription = 'On pace';

    const isCompletedCustomSavings =
      goal.type === 'CUSTOM' &&
      Boolean(goal.isCompletedSavings) &&
      goal.initialMonthlySip === 0 &&
      (currentValue >= goal.baseTargetNeed ||
        goal.startingCorpus >= goal.baseTargetNeed ||
        projectedCoveragePercent >= 100);

    if (isCompletedCustomSavings) {
      status = projectedCoveragePercent >= 108 || completionPercent >= 100 ? 'AHEAD' : 'ON_TRACK';
      statusLabel = completionPercent >= 100 || currentValue >= targetCorpus ? 'Completed' : 'Saved';
      statusDescription = 'Completed savings · ₹0/mo SIP';
    } else if (projection.depletionYear !== null || projectedCoveragePercent < 93) {
      status = 'NEEDS_ATTENTION';
      statusLabel = 'Attention';
      statusDescription =
        projection.depletionYear !== null
          ? `Depletes ${projection.depletionYear}`
          : `${projectedCoveragePercent.toFixed(0)}% of target`;
    } else if (projectedCoveragePercent >= 108 || completionPercent >= 100) {
      status = 'AHEAD';
      statusLabel = 'Ahead';
      statusDescription = `+${Math.round(projectedCoveragePercent - 100)}% surplus`;
    }

    const additionalMonthlySipNeeded =
      status === 'NEEDS_ATTENTION' && !isCompletedCustomSavings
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
      timelineStartDate: timeline.startDate,
      timelineEndDate: timeline.endDate,
      durationLabel: timeline.durationLabel,
      investmentMonths: timeline.investmentMonths,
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
 * Generates real, math-backed, plain-English Financial Insights.
 */
export function generateWealthInsights(
  enrichedGoals: EnrichedGoalMetrics[],
  currencyFormat: CurrencyFormat
): WealthInsight[] {
  const insights: WealthInsight[] = [];

  const needingAttention = [...enrichedGoals]
    .filter((g) => g.status === 'NEEDS_ATTENTION')
    .sort((a, b) => a.projectedCoveragePercent - b.projectedCoveragePercent);

  if (needingAttention.length > 0) {
    const g = needingAttention[0];
    const gap = Math.abs(g.surplusOrShortfall);
    insights.push({
      id: `shortfall-${g.goal._id}`,
      title: `${g.goal.name} · ${formatINR(gap, currencyFormat)} gap`,
      category: 'Shortfall',
      tone: 'warning',
      what: `Projected ${g.projectedCoveragePercent.toFixed(0)}% of ${formatINR(g.targetCorpus, currencyFormat)} (${g.goal.targetYear})`,
      why: '',
      action:
        g.additionalMonthlySipNeeded > 0
          ? `+${formatINR(g.additionalMonthlySipNeeded, 'FULL')}/mo SIP`
          : `Adjust plan`,
      goalId: g.goal._id,
      goalName: g.goal.name,
    });
  }

  const driftedGoals = [...enrichedGoals]
    .filter((g) => g.driftAlert && g.currentValue > 0)
    .sort((a, b) => b.driftPercent - a.driftPercent);

  if (driftedGoals.length > 0) {
    const g = driftedGoals[0];
    const overweightEq = g.projection.rebalancing.equityDiffValue > 0;
    const shiftAmt = Math.abs(g.projection.rebalancing.equityDiffValue);
    insights.push({
      id: `drift-${g.goal._id}`,
      title: `${g.goal.name} · ${g.driftPercent.toFixed(1)}% drift`,
      category: 'Rebalance',
      tone: 'warning',
      what: `Eq ${g.actualEquityPercent.toFixed(0)}% vs ${g.targetEquityPercent}% target`,
      why: '',
      action:
        g.plannedMonthlySip > 0
          ? `SIP: ${formatINR(g.projection.rebalancing.rebalancingEquityMonthlySip, 'FULL')} Eq / ${formatINR(g.projection.rebalancing.rebalancingDebtMonthlySip, 'FULL')} Dt`
          : `Shift ${formatINR(shiftAmt, currencyFormat)} ${overweightEq ? 'Eq → Dt' : 'Dt → Eq'}`,
      goalId: g.goal._id,
      goalName: g.goal.name,
    });
  }

  const aheadGoals = [...enrichedGoals]
    .filter((g) => g.status === 'AHEAD')
    .sort((a, b) => b.projectedCoveragePercent - a.projectedCoveragePercent);

  if (aheadGoals.length > 0) {
    const g = aheadGoals[0];
    const aheadPct = Math.max(1, Math.round(g.projectedCoveragePercent - 100));
    insights.push({
      id: `ahead-${g.goal._id}`,
      title: `${g.goal.name} · +${aheadPct}% ahead`,
      category: 'Surplus',
      tone: 'positive',
      what: `${formatINR(g.projectedCorpusAtTarget, currencyFormat)} vs ${formatINR(g.targetCorpus, currencyFormat)} (${g.goal.targetYear})`,
      why: '',
      action: `+${formatINR(Math.max(0, g.surplusOrShortfall), currencyFormat)} buffer`,
      goalId: g.goal._id,
      goalName: g.goal.name,
    });
  }

  const stepUpCandidate = [...enrichedGoals]
    .filter((g) => g.plannedMonthlySip > 0 && g.currentStepUpPercent > 0 && g.yearsRemaining > 1)
    .sort((a, b) => b.plannedMonthlySip - a.plannedMonthlySip)[0];

  if (stepUpCandidate) {
    const delta = Math.max(0, stepUpCandidate.nextYearMonthlySip - stepUpCandidate.plannedMonthlySip);
    insights.push({
      id: `stepup-${stepUpCandidate.goal._id}`,
      title: `${stepUpCandidate.goal.name} · +${stepUpCandidate.currentStepUpPercent}% step-up`,
      category: 'Next SIP',
      tone: 'neutral',
      what: `${formatINR(stepUpCandidate.plannedMonthlySip, 'FULL')} → ${formatINR(stepUpCandidate.nextYearMonthlySip, 'FULL')}/mo`,
      why: '',
      action: `+${formatINR(delta, 'FULL')}/mo next year`,
      goalId: stepUpCandidate.goal._id,
      goalName: stepUpCandidate.goal.name,
    });
  }

  const nearTermWithEquity = enrichedGoals.find(
    (g) => g.yearsRemaining > 0 && g.yearsRemaining <= 3 && g.actualEquityPercent > 15 && g.currentValue > 0
  );
  if (nearTermWithEquity) {
    insights.push({
      id: `derisk-${nearTermWithEquity.goal._id}`,
      title: `${nearTermWithEquity.goal.name} · ${nearTermWithEquity.yearsRemaining}y left`,
      category: 'De-risk',
      tone: 'warning',
      what: `${nearTermWithEquity.actualEquityPercent.toFixed(0)}% Equity with ${nearTermWithEquity.goal.targetYear} target`,
      why: '',
      action: `Shift to Debt / Liquid`,
      goalId: nearTermWithEquity.goal._id,
      goalName: nearTermWithEquity.goal.name,
    });
  }

  return insights.slice(0, 4);
}
