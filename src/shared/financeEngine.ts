import type {
  AllocationBlock,
  ComputedHolding,
  CurrentRebalancingStatus,
  CurrentYearActualSipResolution,
  EmergencyTopUpMode,
  FundBenchmarkVerdict,
  FundReturnMethod,
  FundType,
  GlidePathEntry,
  GoalCheckFundEvaluation,
  GoalDoc,
  GoalFundHoldingBreakdownRow,
  GoalMonthlyScheduleEntry,
  GoalPeriodBreakdown,
  GoalPeriodLumpSumDetail,
  GoalProjectionResult,
  GoalProjectionRow,
  GoalSipAlignmentAnalysis,
  GoalSipScheduleBreakdownRow,
  GoalTimelinePeriod,
  GoalTimelineSummary,
  GoalType,
  GoalYearlyCheckResult,
  HoldingDoc,
  InvestmentDoc,
  OriginalGoalPlanSnapshot,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipModificationImpact,
  SipModificationSimulationInput,
  SipScheduleDoc,
  StepUpTier,
} from './types.ts';

// =========================================================================
// TIMEZONE-SAFE UTC ISO DATE & GOAL TIMELINE UTILITIES
// =========================================================================

function parseIsoDateParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso).trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function daysInMonthUtc(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function formatUtcDateParts(year: number, month1To12: number, day: number): string {
  const d = new Date(Date.UTC(year, month1To12 - 1, day));
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function formatIsoDateParts(year: number, month1To12: number, day: number): string {
  const safeDay = Math.max(1, Math.min(daysInMonthUtc(year, month1To12), day));
  return `${String(year).padStart(4, '0')}-${String(month1To12).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export function addMonthsIso(isoDate: string, months: number): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return isoDate;
  const totalMonths = parts.year * 12 + (parts.month - 1) + Math.round(months);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const safeDay = Math.min(parts.day, daysInMonthUtc(nextYear, nextMonth));
  return formatUtcDateParts(nextYear, nextMonth, safeDay);
}

export function addDaysIso(isoDate: string, days: number): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return isoDate;
  return formatUtcDateParts(parts.year, parts.month, parts.day + Math.round(days));
}

/**
 * Calculates the exact inclusive goal end date from a start date and duration in months.
 * Examples:
 * - 2027-01-01 + 12 months => 2027-12-31
 * - 2027-01-01 + 24 months => 2028-12-31
 * - 2027-04-01 + 12 months => 2028-03-31
 */
export function calculateGoalEndDate(startDate: string, durationMonths: number): string {
  const parts = parseIsoDateParts(startDate);
  if (!parts) return startDate;
  const safeMonths = Math.max(1, Math.round(durationMonths));
  const totalMonths = parts.year * 12 + (parts.month - 1) + safeMonths;
  const endYear = Math.floor(totalMonths / 12);
  const endMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const maxDay = daysInMonthUtc(endYear, endMonth);
  if (parts.day > maxDay) {
    return formatUtcDateParts(endYear, endMonth, maxDay);
  }
  return formatUtcDateParts(endYear, endMonth, parts.day - 1);
}

/**
 * Calculates total duration months between startDate and inclusive endDate.
 * Examples:
 * - 2027-01-01 .. 2027-12-31 => 12
 * - 2027-01-01 .. 2028-12-31 => 24
 */
export function calculateDurationMonthsFromDates(startDate: string, endDate: string): number {
  const start = parseIsoDateParts(startDate);
  const end = parseIsoDateParts(endDate);
  if (!start || !end) return 12;
  if (endDate < startDate) return 1;

  const endMaxDay = daysInMonthUtc(end.year, end.month);
  if (end.day === endMaxDay && start.day > end.day) {
    return Math.max(1, (end.year - start.year) * 12 + (end.month - start.month));
  }

  const nextDayIso = addDaysIso(endDate, 1);
  const next = parseIsoDateParts(nextDayIso)!;
  let months = (next.year - start.year) * 12 + (next.month - start.month);
  if (next.day > start.day) {
    months += 1;
  }
  return Math.max(1, months);
}

export function formatDurationLabel(durationMonths: number): string {
  const safe = Math.max(1, Math.round(durationMonths));
  const yrs = Math.floor(safe / 12);
  const mos = safe % 12;
  if (yrs > 0 && mos > 0) {
    return `${yrs} ${yrs === 1 ? 'Yr' : 'Yrs'} ${mos} ${mos === 1 ? 'Mo' : 'Mos'}`;
  }
  if (yrs > 0) {
    return `${yrs} ${yrs === 1 ? 'Year' : 'Years'}`;
  }
  return `${mos} ${mos === 1 ? 'Month' : 'Months'}`;
}

function formatPeriodLabel(periodStartDate: string, periodEndDate: string): string {
  const start = parseIsoDateParts(periodStartDate);
  const end = parseIsoDateParts(periodEndDate);
  if (!start || !end) return periodStartDate;
  if (start.year === end.year && start.month === 1 && start.day === 1 && end.month === 12 && end.day === 31) {
    return String(start.year);
  }
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[start.month - 1]} ${start.year} – ${months[end.month - 1]} ${end.year}`;
}

export function resolveGoalTimeline(params: {
  type: GoalType;
  startDate?: string;
  endDate?: string;
  durationMonths?: number;
  durationYears?: number;
  startYear: number;
  targetYear: number;
  currentAge?: number;
  lifeExpectancy?: number;
  payoutDurationYears?: number;
  sipControl?: { sipDayOfMonth?: number } | null;
}): GoalTimelineSummary {
  const isRetirement = params.type === 'RETIREMENT';
  const safePayoutYears = isRetirement
    ? 1
    : Math.max(1, Math.min(10, Math.round(params.payoutDurationYears ?? 1)));
  const hasMultiYearDrawdown = isRetirement || safePayoutYears > 1;

  const parsedStart = params.startDate ? parseIsoDateParts(params.startDate) : null;
  const isTimelineAnchored = Boolean(
    parsedStart && (params.endDate || params.durationMonths || params.durationYears)
  );

  if (isTimelineAnchored && parsedStart && params.startDate) {
    const startDate = params.startDate.slice(0, 10);
    let durationMonths = 12;
    if (params.durationMonths !== undefined && Number.isFinite(params.durationMonths)) {
      durationMonths = Math.max(1, Math.round(params.durationMonths));
    } else if (params.durationYears !== undefined && Number.isFinite(params.durationYears)) {
      durationMonths = Math.max(1, Math.round(params.durationYears * 12));
    } else if (params.endDate) {
      durationMonths = calculateDurationMonthsFromDates(startDate, params.endDate.slice(0, 10));
    }

    const endDate =
      params.endDate &&
      params.durationMonths === undefined &&
      params.durationYears === undefined
        ? params.endDate.slice(0, 10)
        : calculateGoalEndDate(startDate, durationMonths);

    const periods: GoalTimelinePeriod[] = [];
    let offset = 0;
    let idx = 1;
    while (offset < durationMonths) {
      const monthsCount = Math.min(12, durationMonths - offset);
      const pStart = addMonthsIso(startDate, offset);
      const pEnd =
        offset + monthsCount >= durationMonths
          ? endDate
          : calculateGoalEndDate(pStart, monthsCount);
      periods.push({
        yearIndex: idx,
        year: parsedStart.year + (idx - 1),
        periodLabel: formatPeriodLabel(pStart, pEnd),
        periodStartDate: pStart,
        periodEndDate: pEnd,
        monthsCount,
        rebalanceDate: idx > 1 ? pStart : null,
        phase: 'ACCUMULATION',
      });
      offset += monthsCount;
      idx += 1;
    }

    const drawdownPeriods: GoalTimelinePeriod[] = [];
    if (hasMultiYearDrawdown) {
      const accumYearsCount = periods.length;
      const drawdownCount = isRetirement
        ? params.currentAge !== undefined && params.lifeExpectancy !== undefined
          ? Math.max(1, params.lifeExpectancy - params.currentAge - accumYearsCount + 1)
          : 25
        : safePayoutYears;
      const drawdownStart = addDaysIso(endDate, 1);
      const baseNextYear = (periods[periods.length - 1]?.year ?? parsedStart.year) + 1;
      for (let d = 0; d < drawdownCount; d++) {
        const pStart = addMonthsIso(drawdownStart, d * 12);
        const pEnd = calculateGoalEndDate(pStart, 12);
        drawdownPeriods.push({
          yearIndex: periods.length + d + 1,
          year: baseNextYear + d,
          periodLabel: formatPeriodLabel(pStart, pEnd),
          periodStartDate: pStart,
          periodEndDate: pEnd,
          monthsCount: 12,
          rebalanceDate: pStart,
          phase: 'DRAWDOWN',
        });
      }
    }

    const sipDay = Math.max(
      1,
      Math.min(28, params.sipControl?.sipDayOfMonth ?? parsedStart.day ?? 5)
    );
    const firstCandidates = computeScheduleDatesInRange(
      {
        startDate,
        endDate,
        dayOfMonth: sipDay,
        frequency: 'MONTHLY',
        skippedDates: [],
      },
      startDate,
      endDate,
      true
    );
    const firstSipDate = firstCandidates[0] ?? startDate;

    const rebalanceDates = [...periods, ...drawdownPeriods]
      .map((p) => p.rebalanceDate)
      .filter((d): d is string => Boolean(d));

    const sipContinuesDuringDrawdown = !isRetirement && hasMultiYearDrawdown;
    const sipEndDate =
      sipContinuesDuringDrawdown && drawdownPeriods.length > 0
        ? drawdownPeriods[drawdownPeriods.length - 1].periodEndDate
        : endDate;
    const totalSipMonths =
      sipContinuesDuringDrawdown && drawdownPeriods.length > 0
        ? durationMonths + drawdownPeriods.reduce((sum, p) => sum + p.monthsCount, 0)
        : durationMonths;

    return {
      startDate,
      endDate,
      durationMonths,
      durationYears: Number((durationMonths / 12).toFixed(2)),
      durationLabel: formatDurationLabel(durationMonths),
      investmentMonths: durationMonths,
      firstSipDate,
      sipEndDate,
      totalSipMonths,
      rebalanceDates,
      periods,
      drawdownPeriods,
      isTimelineAnchored: true,
    };
  }

  // Legacy year-only fallback for existing goals without explicit startDate/durationMonths
  const safeStartYear = Number(params.startYear) || new Date().getFullYear();
  const safeTargetYear = Math.max(safeStartYear + 1, Number(params.targetYear) || safeStartYear + 1);
  const accumEndYear = hasMultiYearDrawdown ? safeTargetYear - 1 : safeTargetYear;
  const periods: GoalTimelinePeriod[] = [];
  for (let y = safeStartYear; y <= accumEndYear; y++) {
    const pStart = `${String(y).padStart(4, '0')}-01-01`;
    const pEnd = `${String(y).padStart(4, '0')}-12-31`;
    const idx = y - safeStartYear + 1;
    periods.push({
      yearIndex: idx,
      year: y,
      periodLabel: String(y),
      periodStartDate: pStart,
      periodEndDate: pEnd,
      monthsCount: 12,
      rebalanceDate: idx > 1 ? pStart : null,
      phase: 'ACCUMULATION',
    });
  }

  const drawdownPeriods: GoalTimelinePeriod[] = [];
  if (hasMultiYearDrawdown) {
    const finalEndYear =
      isRetirement && params.currentAge !== undefined && params.lifeExpectancy !== undefined
        ? safeStartYear + Math.max(safeTargetYear - safeStartYear, params.lifeExpectancy - params.currentAge)
        : safeTargetYear + safePayoutYears - 1;
    for (let y = safeTargetYear; y <= finalEndYear; y++) {
      const pStart = `${String(y).padStart(4, '0')}-01-01`;
      const pEnd = `${String(y).padStart(4, '0')}-12-31`;
      drawdownPeriods.push({
        yearIndex: y - safeStartYear + 1,
        year: y,
        periodLabel: String(y),
        periodStartDate: pStart,
        periodEndDate: pEnd,
        monthsCount: 12,
        rebalanceDate: pStart,
        phase: 'DRAWDOWN',
      });
    }
  }

  const startDate = `${String(safeStartYear).padStart(4, '0')}-01-01`;
  const endDate = periods[periods.length - 1]?.periodEndDate ?? `${String(safeTargetYear).padStart(4, '0')}-12-31`;
  const durationMonths = periods.length * 12;
  const sipDay = Math.max(1, Math.min(28, params.sipControl?.sipDayOfMonth ?? 5));
  const rebalanceDates = [...periods, ...drawdownPeriods]
    .map((p) => p.rebalanceDate)
    .filter((d): d is string => Boolean(d));

  const sipContinuesDuringDrawdown = !isRetirement && hasMultiYearDrawdown;
  const sipEndDate =
    sipContinuesDuringDrawdown && drawdownPeriods.length > 0
      ? drawdownPeriods[drawdownPeriods.length - 1].periodEndDate
      : endDate;
  const totalSipMonths =
    sipContinuesDuringDrawdown && drawdownPeriods.length > 0
      ? durationMonths + drawdownPeriods.reduce((sum, p) => sum + p.monthsCount, 0)
      : durationMonths;

  return {
    startDate,
    endDate,
    durationMonths,
    durationYears: Number((durationMonths / 12).toFixed(2)),
    durationLabel: formatDurationLabel(durationMonths),
    investmentMonths: durationMonths,
    firstSipDate: formatIsoDateParts(safeStartYear, 1, sipDay),
    sipEndDate,
    totalSipMonths,
    rebalanceDates,
    periods,
    drawdownPeriods,
    isTimelineAnchored: false,
  };
}

export function aggregateGoalPeriodBreakdown(
  goal: Pick<
    GoalDoc,
    | 'type'
    | 'startDate'
    | 'endDate'
    | 'durationMonths'
    | 'durationYears'
    | 'startYear'
    | 'targetYear'
    | 'currentAge'
    | 'lifeExpectancy'
    | 'payoutDurationYears'
    | 'sipControl'
  >,
  investments: Array<
    Pick<InvestmentDoc, 'goalId' | 'date' | 'amount' | 'executionStatus'> &
      Partial<Pick<InvestmentDoc, 'transactionType' | 'schemeName' | 'fundType'>>
  >,
  filterGoalId?: string
): GoalPeriodBreakdown {
  const totalInflowsByYear: Record<number, number> = {};
  const sipOnlyInflowsByYear: Record<number, number> = {};
  const sipMonthSetsByYear: Record<number, Set<string>> = {};
  const lumpSumAddedByYear: Record<number, number> = {};
  const preStartLumpSumByYear: Record<number, number> = {};
  const lumpSumDetailsByYear: Record<number, GoalPeriodLumpSumDetail[]> = {};
  let totalLumpSumAdded = 0;

  const timeline = resolveGoalTimeline(goal);
  const allPeriods = [...timeline.periods, ...timeline.drawdownPeriods];
  const firstPeriod = allPeriods[0];

  for (const inv of investments) {
    if (filterGoalId && inv.goalId !== filterGoalId) continue;
    if (!isExecutedInvestment(inv)) continue;
    const iso = String(inv.date).slice(0, 10);
    const amount = Math.max(0, Number(inv.amount) || 0);
    if (amount <= 0) continue;

    let matchedYear: number | null = null;
    if (timeline.isTimelineAnchored) {
      const matched = allPeriods.find(
        (p) => iso >= p.periodStartDate && iso <= p.periodEndDate
      );
      if (matched) matchedYear = matched.year;
    }
    if (matchedYear === null) {
      const y = Number(iso.slice(0, 4));
      if (Number.isFinite(y)) matchedYear = y;
    }
    if (matchedYear === null) continue;

    totalInflowsByYear[matchedYear] = (totalInflowsByYear[matchedYear] ?? 0) + amount;

    const txType = inv.transactionType;
    if (txType === 'SIP') {
      sipOnlyInflowsByYear[matchedYear] = (sipOnlyInflowsByYear[matchedYear] ?? 0) + amount;
      const ym = iso.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        if (!sipMonthSetsByYear[matchedYear]) {
          sipMonthSetsByYear[matchedYear] = new Set();
        }
        sipMonthSetsByYear[matchedYear].add(ym);
      }
    } else if (txType === 'PURCHASE' || txType === 'SWITCH_IN') {
      const isPreStart = Boolean(
        firstPeriod &&
          (timeline.isTimelineAnchored
            ? iso < firstPeriod.periodStartDate
            : Number(iso.slice(0, 4)) < firstPeriod.year)
      );
      const displayYear = isPreStart && firstPeriod ? firstPeriod.year : matchedYear;
      lumpSumAddedByYear[displayYear] = (lumpSumAddedByYear[displayYear] ?? 0) + amount;
      totalLumpSumAdded += amount;
      if (isPreStart) {
        preStartLumpSumByYear[displayYear] = (preStartLumpSumByYear[displayYear] ?? 0) + amount;
      }
      if (!lumpSumDetailsByYear[displayYear]) {
        lumpSumDetailsByYear[displayYear] = [];
      }
      lumpSumDetailsByYear[displayYear].push({
        date: iso,
        schemeName: inv.schemeName ?? 'Lump Sum Investment',
        fundType: inv.fundType ?? 'EQUITY',
        amount,
        isPreStart,
      });
    }
  }

  const sipMonthsCountByYear: Record<number, number> = {};
  for (const [yStr, set] of Object.entries(sipMonthSetsByYear)) {
    sipMonthsCountByYear[Number(yStr)] = set.size;
  }

  return {
    totalInflowsByYear,
    sipOnlyInflowsByYear,
    sipMonthsCountByYear,
    lumpSumAddedByYear,
    preStartLumpSumByYear,
    lumpSumDetailsByYear,
    totalLumpSumAdded,
  };
}

/**
 * Aggregates executed investment amounts into Goal Period keys so mid-year goal start dates
 * match their exact period window [periodStartDate, periodEndDate].
 */
export function aggregateGoalAnnualInflows(
  goal: Pick<
    GoalDoc,
    | 'type'
    | 'startDate'
    | 'endDate'
    | 'durationMonths'
    | 'durationYears'
    | 'startYear'
    | 'targetYear'
    | 'currentAge'
    | 'lifeExpectancy'
    | 'payoutDurationYears'
    | 'sipControl'
  >,
  investments: Array<
    Pick<InvestmentDoc, 'goalId' | 'date' | 'amount' | 'executionStatus'> &
      Partial<Pick<InvestmentDoc, 'transactionType' | 'schemeName' | 'fundType'>>
  >,
  filterGoalId?: string
): Record<number, number> {
  return aggregateGoalPeriodBreakdown(goal, investments, filterGoalId).totalInflowsByYear;
}

export function isExecutedInvestment(inv: Pick<InvestmentDoc, 'executionStatus'>): boolean {
  return !inv.executionStatus || inv.executionStatus === 'EXECUTED';
}

export function getFinancialYearLabel(dateOrYear: string | number): string {
  if (typeof dateOrYear === 'number') {
    const nextShort = String(dateOrYear + 1).slice(-2);
    return `FY ${dateOrYear}-${nextShort}`;
  }
  const match = /^(\d{4})-(\d{2})/.exec(String(dateOrYear).trim());
  if (!match) {
    const y = new Date().getFullYear();
    return `FY ${y}-${String(y + 1).slice(-2)}`;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const fyStart = month >= 4 ? year : year - 1;
  return `FY ${fyStart}-${String(fyStart + 1).slice(-2)}`;
}

export function isEquityFundType(fundType: FundType): boolean {
  return fundType === 'EQUITY';
}

export function doesSipContinueDuringDrawdown(
  type: GoalType,
  payoutDurationYears = 1
): boolean {
  return type !== 'RETIREMENT' && Math.max(1, Math.round(payoutDurationYears)) > 1;
}

export function getEffectiveGoalCoverage(projection: GoalProjectionResult): {
  targetCorpus: number;
  effectiveProjectedCorpus: number;
  surplusOrShortfall: number;
  coveragePercent: number;
  drawdownSipPresentValue: number;
  drawdownSipNominalTotal: number;
} {
  const targetCorpus =
    projection.goal.type === 'RETIREMENT'
      ? projection.requiredRetirementCorpus
      : projection.inflatedTargetAtGoalYear;
  const drawdownSipPresentValue = projection.sipContinuesDuringDrawdown
    ? projection.drawdownSipPresentValueAtTarget ?? 0
    : 0;
  const drawdownSipNominalTotal = projection.sipContinuesDuringDrawdown
    ? projection.plannedDrawdownSipTotal ?? 0
    : 0;
  const effectiveProjectedCorpus = projection.projectedCorpusAtTarget + drawdownSipPresentValue;
  const surplusOrShortfall = effectiveProjectedCorpus - targetCorpus;
  const coveragePercent = targetCorpus > 0 ? (effectiveProjectedCorpus / targetCorpus) * 100 : 100;
  return {
    targetCorpus,
    effectiveProjectedCorpus,
    surplusOrShortfall,
    coveragePercent,
    drawdownSipPresentValue,
    drawdownSipNominalTotal,
  };
}

export function computeBlendedReturn(
  equityPercent: number,
  debtPercent: number,
  equityReturnPercent: number,
  debtReturnPercent: number
): number {
  return Number(
    ((equityPercent * equityReturnPercent + debtPercent * debtReturnPercent) / 100).toFixed(2)
  );
}

export function getStepUpForYear(schedule: StepUpTier[], year: number): number {
  if (!schedule || schedule.length === 0) return 0;
  for (const tier of schedule) {
    if (year >= tier.fromYear && year <= tier.toYear) {
      return tier.stepUpPercent;
    }
  }
  return schedule[schedule.length - 1]?.stepUpPercent ?? 0;
}

/**
 * Generates a multi-block step-down Equity-to-Debt glide path & return decay schedule:
 * - Retirement: block-stepped de-risking matching institutional Indian retirement planning:
 *     >15 yrs to retire: 70% Eq / 30% Debt (initial Eq & Debt returns)
 *     11–15 yrs:         65% Eq / 35% Debt (long-term Eq return steps down 1%)
 *     6–10 yrs:          60% Eq / 40% Debt
 *     1–5 yrs:           50% Eq / 50% Debt
 *     Retirement Yrs 0–9:   50% Eq / 50% Debt (Debt return steps down 1% for conservative instruments)
 *     Retirement Yrs 10–14: 40% Eq / 60% Debt
 *     Retirement Yrs 15–19: 35% Eq / 65% Debt
 *     Retirement Yrs 20–24: 25% Eq / 75% Debt
 *     Final Years 25+:      0% Eq / 100% Debt
 * - Long-term non-retirement goals: block-stepped 70% -> 60% -> 50% -> 35% -> 20% -> 0% in final 2 years.
 * - Short-term / Emergency / Insurance goals: 0% equity, 100% debt/liquid.
 */
export function buildDefaultGlidePath(params: {
  type: GoalType;
  startYear: number;
  targetYear: number;
  startDate?: string;
  endDate?: string;
  durationMonths?: number;
  durationYears?: number;
  currentAge?: number;
  retirementAge?: number;
  lifeExpectancy?: number;
  payoutDurationYears?: number;
  equityReturnAssumption: number;
  debtReturnAssumption: number;
}): GlidePathEntry[] {
  const {
    type,
    startYear,
    targetYear,
    startDate,
    endDate,
    durationMonths,
    durationYears,
    currentAge,
    retirementAge,
    lifeExpectancy,
    payoutDurationYears = 1,
    equityReturnAssumption,
    debtReturnAssumption,
  } = params;

  const timeline = resolveGoalTimeline({
    type,
    startDate,
    endDate,
    durationMonths,
    durationYears,
    startYear,
    targetYear,
    currentAge,
    lifeExpectancy,
    payoutDurationYears,
  });

  if (timeline.isTimelineAnchored) {
    const allPeriods = [...timeline.periods, ...timeline.drawdownPeriods];
    const accumCount = timeline.periods.length;
    const rows: GlidePathEntry[] = [];

    for (let i = 0; i < allPeriods.length; i++) {
      const period = allPeriods[i];
      const isDrawdown = period.phase === 'DRAWDOWN';
      const age = currentAge !== undefined ? currentAge + i : undefined;
      let equityPercent = 0;
      let eqRet = equityReturnAssumption;
      let debtRet = debtReturnAssumption;

      if (type === 'EMERGENCY' || type === 'INSURANCE') {
        equityPercent = 0;
      } else if (type === 'RETIREMENT') {
        if (!isDrawdown) {
          const yearsToRetire = accumCount - i;
          if (yearsToRetire > 15) {
            equityPercent = 70;
          } else if (yearsToRetire > 10) {
            equityPercent = 65;
            eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
          } else if (yearsToRetire > 5) {
            equityPercent = 60;
            eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
          } else {
            equityPercent = 50;
            eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
            if (yearsToRetire === 1) {
              debtRet = Math.max(5, Number((debtReturnAssumption - 1).toFixed(2)));
            }
          }
        } else {
          const retireYears = i - accumCount;
          eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
          debtRet = Math.max(5, Number((debtReturnAssumption - 1).toFixed(2)));
          if (retireYears < 10) {
            equityPercent = 50;
          } else if (retireYears < 15) {
            equityPercent = 40;
          } else if (retireYears < 20) {
            equityPercent = 35;
          } else if (retireYears < 25) {
            equityPercent = 25;
          } else {
            equityPercent = 0;
          }
        }
      } else {
        if (isDrawdown) {
          equityPercent = 0;
          debtRet = Math.max(5, Number((debtReturnAssumption - 0.5).toFixed(2)));
        } else {
          const yearsLeft = accumCount - 1 - i;
          if (accumCount <= 3) {
            equityPercent = 0;
          } else if (yearsLeft <= 1) {
            equityPercent = 0;
          } else if (yearsLeft === 2) {
            equityPercent = 20;
          } else if (yearsLeft === 3) {
            equityPercent = 35;
          } else if (yearsLeft <= 5) {
            equityPercent = 50;
          } else if (yearsLeft <= 9) {
            equityPercent = 60;
          } else {
            equityPercent = 70;
          }
        }
      }

      equityPercent = Math.max(0, Math.min(100, equityPercent));
      rows.push({
        year: period.year,
        age,
        equityPercent,
        debtPercent: 100 - equityPercent,
        equityReturnPercent: eqRet,
        debtReturnPercent: debtRet,
        actualMonthlySipOverride: null,
        actualInvestedEquity: null,
        actualInvestedDebt: null,
      });
    }

    void retirementAge;
    return rows;
  }

  const safePayoutYears = type === 'RETIREMENT' ? 1 : Math.max(1, Math.min(10, Math.round(payoutDurationYears)));
  const endYear =
    type === 'RETIREMENT' && currentAge && lifeExpectancy
      ? startYear + Math.max(targetYear - startYear, lifeExpectancy - currentAge)
      : targetYear + safePayoutYears - 1;

  const totalAccumYears = Math.max(1, targetYear - startYear);
  const rows: GlidePathEntry[] = [];

  for (let year = startYear; year <= endYear; year++) {
    const offset = year - startYear;
    const age = currentAge !== undefined ? currentAge + offset : undefined;
    let equityPercent = 0;
    let eqRet = equityReturnAssumption;
    let debtRet = debtReturnAssumption;

    if (type === 'EMERGENCY' || type === 'INSURANCE') {
      equityPercent = 0;
    } else if (type === 'RETIREMENT') {
      const yearsToRetire = targetYear - year;
      if (yearsToRetire > 15) {
        equityPercent = 70;
      } else if (yearsToRetire > 10) {
        equityPercent = 65;
        eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
      } else if (yearsToRetire > 5) {
        equityPercent = 60;
        eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
      } else if (yearsToRetire > 0) {
        equityPercent = 50;
        eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
        if (yearsToRetire === 1) {
          debtRet = Math.max(5, Number((debtReturnAssumption - 1).toFixed(2)));
        }
      } else {
        const retireYears = year - targetYear;
        eqRet = Math.max(8, Number((equityReturnAssumption - 1).toFixed(2)));
        debtRet = Math.max(5, Number((debtReturnAssumption - 1).toFixed(2)));
        if (retireYears < 10) {
          equityPercent = 50;
        } else if (retireYears < 15) {
          equityPercent = 40;
        } else if (retireYears < 20) {
          equityPercent = 35;
        } else if (retireYears < 25) {
          equityPercent = 25;
        } else {
          equityPercent = 0;
        }
      }
    } else {
      const yearsLeft = targetYear - year;
      if (yearsLeft <= 0) {
        // Payout / spend years: 100% Debt / Liquid for capital protection
        equityPercent = 0;
        debtRet = Math.max(5, Number((debtReturnAssumption - 0.5).toFixed(2)));
      } else if (totalAccumYears <= 3) {
        equityPercent = 0;
      } else if (yearsLeft <= 2) {
        equityPercent = 0;
      } else if (yearsLeft === 3) {
        equityPercent = 20;
      } else if (yearsLeft === 4) {
        equityPercent = 35;
      } else if (yearsLeft <= 6) {
        equityPercent = 50;
      } else if (yearsLeft <= 10) {
        equityPercent = 60;
      } else {
        equityPercent = 70;
      }
    }

    equityPercent = Math.max(0, Math.min(100, equityPercent));
    rows.push({
      year,
      age,
      equityPercent,
      debtPercent: 100 - equityPercent,
      equityReturnPercent: eqRet,
      debtReturnPercent: debtRet,
      actualMonthlySipOverride: null,
      actualInvestedEquity: null,
      actualInvestedDebt: null,
    });
  }

  void retirementAge;
  return rows;
}

/**
 * Extracts contiguous Allocation & Return blocks from a year-by-year glidePath array
 * (e.g., 2025-2035 @ 70% Eq / 11% / 7%, 2036-2040 @ 65% Eq / 10% / 7%, etc.).
 */
export function extractAllocationBlocks(glidePath: GlidePathEntry[]): AllocationBlock[] {
  if (!glidePath || glidePath.length === 0) return [];
  const sorted = [...glidePath].sort((a, b) => a.year - b.year);
  const blocks: AllocationBlock[] = [];

  for (const row of sorted) {
    const prev = blocks[blocks.length - 1];
    if (
      prev &&
      prev.toYear + 1 === row.year &&
      prev.equityPercent === row.equityPercent &&
      prev.equityReturnPercent === row.equityReturnPercent &&
      prev.debtReturnPercent === row.debtReturnPercent
    ) {
      prev.toYear = row.year;
    } else {
      blocks.push({
        fromYear: row.year,
        toYear: row.year,
        equityPercent: row.equityPercent,
        equityReturnPercent: row.equityReturnPercent,
        debtReturnPercent: row.debtReturnPercent,
      });
    }
  }
  return blocks;
}

/**
 * Applies edited multi-year Allocation & Return blocks onto a year-by-year glidePath,
 * preserving any existing per-year actual SIP overrides or recorded annual review balances.
 */
export function applyAllocationBlocksToGlidePath(
  existingGlidePath: GlidePathEntry[],
  blocks: AllocationBlock[]
): GlidePathEntry[] {
  const existingMap = new Map(existingGlidePath.map((e) => [e.year, e]));
  const sortedBlocks = [...blocks].sort((a, b) => a.fromYear - b.fromYear);
  const minYear = Math.min(
    ...existingGlidePath.map((e) => e.year),
    ...sortedBlocks.map((b) => b.fromYear)
  );
  const maxYear = Math.max(
    ...existingGlidePath.map((e) => e.year),
    ...sortedBlocks.map((b) => b.toYear)
  );
  const baseAgeRow = existingGlidePath.find((e) => e.age !== undefined);

  const result: GlidePathEntry[] = [];
  for (let year = minYear; year <= maxYear; year++) {
    const prev = existingMap.get(year);
    const block =
      sortedBlocks.find((b) => year >= b.fromYear && year <= b.toYear) ??
      sortedBlocks[sortedBlocks.length - 1];
    const eq = Math.max(0, Math.min(100, block?.equityPercent ?? prev?.equityPercent ?? 0));
    const age =
      prev?.age !== undefined
        ? prev.age
        : baseAgeRow?.age !== undefined
          ? baseAgeRow.age + (year - baseAgeRow.year)
          : undefined;

    result.push({
      year,
      age,
      equityPercent: eq,
      debtPercent: 100 - eq,
      equityReturnPercent: block?.equityReturnPercent ?? prev?.equityReturnPercent ?? 10,
      debtReturnPercent: block?.debtReturnPercent ?? prev?.debtReturnPercent ?? 6.5,
      actualMonthlySipOverride: prev?.actualMonthlySipOverride ?? null,
      actualInvestedEquity: prev?.actualInvestedEquity ?? null,
      actualInvestedDebt: prev?.actualInvestedDebt ?? null,
    });
  }
  return result;
}

/**
 * Generates default tiered SIP step-up schedule matching realistic income growth:
 * - Long goals (>12 yrs): 10% early phase -> 7% later phase
 * - Medium goals (5-12 yrs): 8% throughout
 * - Short/Emergency goals: 0-5%
 */
export function buildDefaultStepUpSchedule(
  type: GoalType,
  startYear: number,
  targetYear: number,
  primaryStepUp?: number
): StepUpTier[] {
  const safeTarget = Math.max(startYear, targetYear);
  const horizon = Math.max(1, safeTarget - startYear + 1);
  if (type === 'EMERGENCY' || type === 'INSURANCE') {
    return [{ fromYear: startYear, toYear: safeTarget, stepUpPercent: primaryStepUp ?? 0 }];
  }
  if (horizon > 12) {
    const splitYear = startYear + Math.min(15, Math.floor(horizon * 0.6));
    return [
      { fromYear: startYear, toYear: splitYear, stepUpPercent: primaryStepUp ?? 10 },
      { fromYear: splitYear + 1, toYear: safeTarget, stepUpPercent: Math.max(5, (primaryStepUp ?? 10) - 3) },
    ];
  }
  return [{ fromYear: startYear, toYear: safeTarget, stepUpPercent: primaryStepUp ?? 8 }];
}

export function makeHoldingKey(goalId: string, schemeName: string, folioNumber: string): string {
  return `${goalId}::${schemeName.trim().toLowerCase()}::${folioNumber.trim().toLowerCase()}`;
}

interface FifoLot {
  units: number;
  costPerUnit: number;
  amountRemaining: number;
}

/**
 * Exact FIFO Cost-Basis Tracking across Investments, Redemptions, and Holdings valuations.
 * Ensures remaining net invested principal never drops below 0 while keeping realized gains
 * strictly separated from unrealized gains.
 */
export function calculateFifoHoldings(params: {
  goals: GoalDoc[];
  investments: InvestmentDoc[];
  redemptions: RedemptionDoc[];
  holdingsValuations: HoldingDoc[];
}): ComputedHolding[] {
  const { goals, investments, redemptions, holdingsValuations } = params;
  const goalMap = new Map(goals.map((g) => [g._id, g]));
  const valuationMap = new Map<string, HoldingDoc>();

  for (const h of holdingsValuations) {
    valuationMap.set(makeHoldingKey(h.goalId, h.schemeName, h.folioNumber), h);
  }

  type GroupBucket = {
    goalId: string;
    fundHouse: string;
    fundType: FundType;
    category: string;
    schemeName: string;
    folioNumber: string;
    isin: string;
    inflows: InvestmentDoc[];
    outflows: RedemptionDoc[];
  };

  const buckets = new Map<string, GroupBucket>();

  for (const inv of investments) {
    // Strictly ignore pending, skipped, or missed scheduled SIPs in FIFO principal/units
    if (!isExecutedInvestment(inv)) continue;
    const key = makeHoldingKey(inv.goalId, inv.schemeName, inv.folioNumber);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        goalId: inv.goalId,
        fundHouse: inv.fundHouse,
        fundType: inv.fundType,
        category: inv.category,
        schemeName: inv.schemeName,
        folioNumber: inv.folioNumber,
        isin: inv.isin,
        inflows: [],
        outflows: [],
      };
      buckets.set(key, bucket);
    }
    bucket.inflows.push(inv);
  }

  for (const red of redemptions) {
    const key = makeHoldingKey(red.goalId, red.schemeName, red.folioNumber);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        goalId: red.goalId,
        fundHouse: red.fundHouse,
        fundType: red.fundType,
        category: red.category,
        schemeName: red.schemeName,
        folioNumber: red.folioNumber,
        isin: red.isin,
        inflows: [],
        outflows: [],
      };
      buckets.set(key, bucket);
    }
    bucket.outflows.push(red);
  }

  // Also ensure manually tracked valuations without transactions appear if active
  for (const val of holdingsValuations) {
    const key = makeHoldingKey(val.goalId, val.schemeName, val.folioNumber);
    if (!buckets.has(key)) {
      buckets.set(key, {
        goalId: val.goalId,
        fundHouse: val.fundHouse,
        fundType: val.fundType,
        category: val.category,
        schemeName: val.schemeName,
        folioNumber: val.folioNumber,
        isin: val.isin,
        inflows: [],
        outflows: [],
      });
    }
  }

  const computed: ComputedHolding[] = [];

  for (const [key, bucket] of buckets.entries()) {
    const goal = goalMap.get(bucket.goalId);
    const valuation = valuationMap.get(key);

    // Sort chronologically for exact FIFO matching
    const sortedInflows = [...bucket.inflows].sort((a, b) => a.date.localeCompare(b.date));
    const sortedOutflows = [...bucket.outflows].sort((a, b) => a.date.localeCompare(b.date));

    const lots: FifoLot[] = [];
    let totalInvestedRaw = 0;
    let latestTxNav = 0;

    for (const inv of sortedInflows) {
      const amount = Math.max(0, Number(inv.amount) || 0);
      totalInvestedRaw += amount;
      const units = Number(inv.units) > 0 ? Number(inv.units) : inv.nav > 0 ? amount / inv.nav : amount;
      const nav = Number(inv.nav) > 0 ? Number(inv.nav) : units > 0 ? amount / units : 1;
      latestTxNav = nav;
      lots.push({
        units,
        costPerUnit: nav,
        amountRemaining: amount,
      });
    }

    let totalRedeemedAmount = 0;
    let realizedGains = 0;

    for (const red of sortedOutflows) {
      const proceeds = Math.max(0, Number(red.amount) || 0);
      totalRedeemedAmount += proceeds;
      let unitsToRedeem =
        Number(red.units) > 0 ? Number(red.units) : red.nav > 0 ? proceeds / red.nav : 0;

      if (unitsToRedeem > 0 && lots.length > 0) {
        let costBasisRedeemed = 0;
        while (unitsToRedeem > 1e-6 && lots.length > 0) {
          const head = lots[0];
          const consumed = Math.min(head.units, unitsToRedeem);
          const costOfConsumed =
            head.units > 0 ? (consumed / head.units) * head.amountRemaining : 0;
          costBasisRedeemed += costOfConsumed;
          head.units -= consumed;
          head.amountRemaining = Math.max(0, head.amountRemaining - costOfConsumed);
          unitsToRedeem -= consumed;
          if (head.units <= 1e-6) {
            lots.shift();
          }
        }
        realizedGains += proceeds - costBasisRedeemed;
      } else {
        // Fallback when units aren't tracked (e.g. FD/EPF partial withdrawal)
        let principalLeftToReduce = Math.min(
          proceeds,
          lots.reduce((sum, l) => sum + l.amountRemaining, 0)
        );
        const reportedGain = Number.isFinite(red.realizedGains) ? red.realizedGains : 0;
        const principalPart = Math.max(0, proceeds - Math.max(0, reportedGain));
        principalLeftToReduce = Math.min(
          principalPart,
          lots.reduce((sum, l) => sum + l.amountRemaining, 0)
        );
        let remainingToCut = principalLeftToReduce;
        for (const lot of lots) {
          if (remainingToCut <= 0) break;
          const cut = Math.min(lot.amountRemaining, remainingToCut);
          lot.amountRemaining -= cut;
          remainingToCut -= cut;
        }
        realizedGains += proceeds - principalLeftToReduce;
      }
    }

    const remainingUnits = Math.max(
      0,
      lots.reduce((sum, lot) => sum + lot.units, 0)
    );
    const netInvested = Math.max(
      0,
      lots.reduce((sum, lot) => sum + lot.amountRemaining, 0)
    );
    const averageCostNav = remainingUnits > 0 ? netInvested / remainingUnits : latestTxNav || 0;
    const currentNav =
      valuation && valuation.currentNav > 0 ? valuation.currentNav : latestTxNav || averageCostNav;

    const isRedeemed =
      valuation?.status === 'REDEEMED' ||
      (remainingUnits <= 0.001 && netInvested <= 1 && totalRedeemedAmount > 0);

    let currentValue = 0;
    if (isRedeemed) {
      currentValue = 0;
    } else if (
      valuation &&
      valuation.currentValueOverride !== undefined &&
      valuation.currentValueOverride !== null &&
      valuation.currentValueOverride >= 0
    ) {
      currentValue = valuation.currentValueOverride;
    } else if (remainingUnits > 0 && currentNav > 0) {
      currentValue = remainingUnits * currentNav;
    } else {
      currentValue = netInvested;
    }

    const unrealizedGains = isRedeemed ? 0 : currentValue - netInvested;
    const totalGains = realizedGains + unrealizedGains;
    const denominator = netInvested > 0 ? netInvested : totalInvestedRaw;
    const returnPercent = denominator > 0 ? (totalGains / denominator) * 100 : 0;

    computed.push({
      key,
      holdingId: valuation?._id,
      goalId: bucket.goalId,
      goalName: goal?.name ?? 'Unassigned Goal',
      goalType: goal?.type ?? 'CUSTOM',
      fundHouse: bucket.fundHouse,
      fundType: bucket.fundType,
      assetClass: isEquityFundType(bucket.fundType) ? 'EQUITY' : 'DEBT',
      category: bucket.category,
      schemeName: bucket.schemeName,
      folioNumber: bucket.folioNumber,
      isin: bucket.isin,
      status: isRedeemed ? 'REDEEMED' : 'ACTIVE',
      totalInvestedRaw: Math.round(totalInvestedRaw),
      netInvested: Math.round(netInvested),
      totalRedeemedAmount: Math.round(totalRedeemedAmount),
      remainingUnits: Number(remainingUnits.toFixed(4)),
      averageCostNav: Number(averageCostNav.toFixed(4)),
      currentNav: Number(currentNav.toFixed(4)),
      currentValue: Math.round(currentValue),
      realizedGains: Math.round(realizedGains),
      unrealizedGains: Math.round(unrealizedGains),
      totalGains: Math.round(totalGains),
      returnPercent: Number(returnPercent.toFixed(2)),
      notes: valuation?.notes ?? '',
    });
  }

  return computed.sort((a, b) => {
    const goalCmp = a.goalName.localeCompare(b.goalName);
    if (goalCmp !== 0) return goalCmp;
    return b.currentValue - a.currentValue;
  });
}

/**
 * Full Freefincal / Pattu Goal Planner & Year-by-Year Glide Path Projection Engine.
 * Supports:
 * - Tiered annual SIP step-ups
 * - Dynamic blended return pulled per-year from the goal's glidePath array
 * - Accumulation -> Retirement Drawdown transition with gap/depletion detection
 * - Minimum Corpus Required backward trajectory & Goal Funding Ratio
 * - Corpus Rebalancing (with drift alerts) & Inflow Rebalancing (monthly SIP split)
 */
export function calculateGoalProjection(params: {
  goal: GoalDoc;
  actualAnnualInflowsByYear: Record<number, number>;
  actualEquityValue: number;
  actualDebtValue: number;
  currentYear?: number;
  lumpSumAddedByYear?: Record<number, number>;
  preStartLumpSumByYear?: Record<number, number>;
}): GoalProjectionResult {
  const {
    goal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear = new Date().getFullYear(),
    lumpSumAddedByYear,
    preStartLumpSumByYear,
  } = params;

  const isRetirement = goal.type === 'RETIREMENT';
  const payoutDurationYears = isRetirement
    ? Math.max(1, (goal.lifeExpectancy ?? 85) - (goal.retirementAge ?? 60) + 1)
    : Math.max(1, Math.min(10, Math.round(goal.payoutDurationYears ?? 1)));
  const hasMultiYearDrawdown = isRetirement || payoutDurationYears > 1;
  const continueSipDuringDrawdown = doesSipContinueDuringDrawdown(goal.type, payoutDurationYears);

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
    payoutDurationYears,
    sipControl: goal.sipControl,
  });

  const allTimelinePeriods = [...timeline.periods, ...timeline.drawdownPeriods];
  const defaultAlignedGlide = buildDefaultGlidePath({
    type: goal.type,
    startYear: goal.startYear,
    targetYear: goal.targetYear,
    startDate: goal.startDate,
    endDate: goal.endDate,
    durationMonths: goal.durationMonths,
    durationYears: goal.durationYears,
    currentAge: goal.currentAge,
    retirementAge: goal.retirementAge,
    lifeExpectancy: goal.lifeExpectancy,
    payoutDurationYears,
    equityReturnAssumption: goal.equityReturnAssumption,
    debtReturnAssumption: goal.debtReturnAssumption,
  });

  let glidePath: GlidePathEntry[];
  if (timeline.isTimelineAnchored) {
    const existingByYear = new Map((goal.glidePath ?? []).map((g) => [g.year, g]));
    glidePath = allTimelinePeriods.map((period, idx) => {
      const existing = existingByYear.get(period.year);
      const def = defaultAlignedGlide[idx];
      if (existing) {
        return {
          ...existing,
          year: period.year,
          age: existing.age ?? def?.age,
        };
      }
      return (
        def ?? {
          year: period.year,
          age: goal.currentAge !== undefined ? goal.currentAge + idx : undefined,
          equityPercent: period.phase === 'DRAWDOWN' ? 0 : 60,
          debtPercent: period.phase === 'DRAWDOWN' ? 100 : 40,
          equityReturnPercent: goal.equityReturnAssumption,
          debtReturnPercent: goal.debtReturnAssumption,
          actualMonthlySipOverride: null,
          actualInvestedEquity: null,
          actualInvestedDebt: null,
        }
      );
    });
  } else {
    const baseGlidePath =
      goal.glidePath && goal.glidePath.length > 0
        ? [...goal.glidePath].sort((a, b) => a.year - b.year)
        : defaultAlignedGlide;

    glidePath = [...baseGlidePath];
    if (!isRetirement && payoutDurationYears > 1) {
      const requiredEndYear = goal.targetYear + payoutDurationYears - 1;
      const lastEntry = glidePath[glidePath.length - 1];
      const lastYear = lastEntry?.year ?? goal.targetYear;
      for (let y = lastYear + 1; y <= requiredEndYear; y++) {
        glidePath.push({
          year: y,
          age: lastEntry?.age !== undefined ? lastEntry.age + (y - lastYear) : undefined,
          equityPercent: 0,
          debtPercent: 100,
          equityReturnPercent: goal.equityReturnAssumption,
          debtReturnPercent: Math.max(5, Number((goal.debtReturnAssumption - 0.5).toFixed(2))),
          actualMonthlySipOverride: null,
          actualInvestedEquity: null,
          actualInvestedDebt: null,
        });
      }
    }
  }

  const preInflation = (goal.inflationRate ?? 6) / 100;
  const postInflation = isRetirement
    ? (goal.postRetirementInflationRate ?? goal.inflationRate ?? 6) / 100
    : preInflation;
  const totalActualCorpusToday = Math.max(0, actualEquityValue + actualDebtValue);

  const periodMonthsAt = (idx: number): number =>
    timeline.isTimelineAnchored ? (allTimelinePeriods[idx]?.monthsCount ?? 12) : 12;

  // 1. Pre-compute per-year blended returns & inflated target/expenses
  const blendedReturns = glidePath.map((entry) =>
    computeBlendedReturn(
      entry.equityPercent,
      entry.debtPercent,
      entry.equityReturnPercent,
      entry.debtReturnPercent
    )
  );

  const periodGrowthFactorAt = (idx: number): number => {
    const r = blendedReturns[idx] / 100;
    const months = periodMonthsAt(idx);
    return months === 12 ? 1 + r : Math.pow(1 + r, months / 12);
  };

  // 2. Compute required corpus at target maturity
  const targetIdx = timeline.isTimelineAnchored
    ? hasMultiYearDrawdown
      ? Math.min(glidePath.length - 1, timeline.periods.length)
      : Math.max(0, timeline.periods.length - 1)
    : Math.max(
        0,
        glidePath.findIndex((g) => g.year === goal.targetYear)
      );

  const yearsToTarget = timeline.isTimelineAnchored
    ? timeline.durationMonths / 12
    : Math.max(0, goal.targetYear - goal.startYear);
  const firstYearRetirementExpense = Math.round(
    goal.baseTargetNeed * Math.pow(1 + preInflation, yearsToTarget)
  );

  let inflatedNeeds: number[];
  if (timeline.isTimelineAnchored) {
    let cumMonths = 0;
    inflatedNeeds = glidePath.map((_entry, idx) => {
      if (idx < timeline.periods.length) {
        cumMonths += periodMonthsAt(idx);
        return goal.baseTargetNeed * Math.pow(1 + preInflation, cumMonths / 12);
      }
      const yearsAfterTarget = idx - timeline.periods.length;
      return firstYearRetirementExpense * Math.pow(1 + postInflation, yearsAfterTarget);
    });
  } else {
    inflatedNeeds = glidePath.map((entry) => {
      if (entry.year <= goal.targetYear) {
        const yearsFromStart = Math.max(0, entry.year - goal.startYear);
        return goal.baseTargetNeed * Math.pow(1 + preInflation, yearsFromStart);
      }
      const yearsAfterTarget = entry.year - goal.targetYear;
      return firstYearRetirementExpense * Math.pow(1 + postInflation, yearsAfterTarget);
    });
  }

  // Average post-target nominal & real return (Fisher equation: (1 + r) / (1 + i) - 1)
  const drawdownReturns = blendedReturns.slice(targetIdx);
  const avgPostReturn =
    drawdownReturns.length > 0
      ? drawdownReturns.reduce((sum, r) => sum + r, 0) / drawdownReturns.length
      : goal.debtReturnAssumption;
  const postRetirementRealReturn = Number(
    (((1 + avgPostReturn / 100) / (1 + postInflation) - 1) * 100).toFixed(2)
  );

  // Backward-solve Minimum Corpus Required for EVERY period
  const minCorpusRequiredByIdx = new Array<number>(glidePath.length).fill(0);
  let requiredRetirementCorpus = inflatedNeeds[targetIdx] ?? goal.baseTargetNeed;

  if (hasMultiYearDrawdown) {
    let grossNeededEndOfYear = 0;
    for (let i = glidePath.length - 1; i >= targetIdx; i--) {
      const gf = periodGrowthFactorAt(i);
      const neededStartOfYear = inflatedNeeds[i] + grossNeededEndOfYear / gf;
      minCorpusRequiredByIdx[i] = neededStartOfYear;
      grossNeededEndOfYear = neededStartOfYear;
    }
    requiredRetirementCorpus = minCorpusRequiredByIdx[targetIdx] ?? 0;

    let runningMonthlySipForMin = goal.initialMonthlySip;
    const plannedYearlySips: number[] = [];
    for (let i = 0; i < glidePath.length; i++) {
      const entry = glidePath[i];
      const isAccum = i < targetIdx;
      const sipActive = isAccum || continueSipDuringDrawdown;
      if (i > 0 && sipActive) {
        const stepUp = getStepUpForYear(goal.stepUpSchedule, entry.year);
        runningMonthlySipForMin = runningMonthlySipForMin * (1 + stepUp / 100);
      }
      if (
        sipActive &&
        entry.plannedMonthlySipOverride !== undefined &&
        entry.plannedMonthlySipOverride !== null &&
        Number.isFinite(entry.plannedMonthlySipOverride)
      ) {
        runningMonthlySipForMin = Math.max(0, Number(entry.plannedMonthlySipOverride));
      }
      plannedYearlySips[i] = sipActive ? runningMonthlySipForMin * periodMonthsAt(i) : 0;
    }

    if (continueSipDuringDrawdown) {
      let netNeededEnd = 0;
      for (let i = glidePath.length - 1; i >= targetIdx; i--) {
        const gf = periodGrowthFactorAt(i);
        const neededStartNet = Math.max(0, inflatedNeeds[i] - plannedYearlySips[i] + netNeededEnd / gf);
        minCorpusRequiredByIdx[i] = neededStartNet;
        netNeededEnd = neededStartNet;
      }
    }

    let neededAtEndOfPrevYear = minCorpusRequiredByIdx[targetIdx] ?? requiredRetirementCorpus;
    for (let i = targetIdx - 1; i >= 0; i--) {
      const gf = periodGrowthFactorAt(i);
      minCorpusRequiredByIdx[i] = neededAtEndOfPrevYear;
      const neededStart = Math.max(0, neededAtEndOfPrevYear / gf - plannedYearlySips[i]);
      neededAtEndOfPrevYear = neededStart;
    }
  } else {
    const goalTargetAmount = inflatedNeeds[targetIdx] ?? goal.baseTargetNeed;
    requiredRetirementCorpus = goalTargetAmount;

    let runningMonthlySipForMin = goal.initialMonthlySip;
    const plannedYearlySips: number[] = [];
    for (let i = 0; i < glidePath.length; i++) {
      const entry = glidePath[i];
      const isAccum = timeline.isTimelineAnchored
        ? i <= targetIdx
        : entry.year <= goal.targetYear;
      if (i > 0 && isAccum) {
        const stepUp = getStepUpForYear(goal.stepUpSchedule, entry.year);
        runningMonthlySipForMin = runningMonthlySipForMin * (1 + stepUp / 100);
      }
      plannedYearlySips[i] = isAccum ? runningMonthlySipForMin * periodMonthsAt(i) : 0;
    }

    let neededEnd = goalTargetAmount;
    for (let i = glidePath.length - 1; i >= 0; i--) {
      const gf = periodGrowthFactorAt(i);
      minCorpusRequiredByIdx[i] = neededEnd;
      neededEnd = Math.max(0, neededEnd / gf - plannedYearlySips[i]);
    }
  }

  const todayIso = `${String(currentYear).padStart(4, '0')}-${new Date().toISOString().slice(5, 10)}`;
  const isPreStartGoal =
    timeline.isTimelineAnchored && allTimelinePeriods.length > 0
      ? todayIso < allTimelinePeriods[0].periodStartDate
      : glidePath.length > 0 && currentYear < glidePath[0].year;
  const effectiveStartingCorpus =
    isPreStartGoal && totalActualCorpusToday > goal.startingCorpus
      ? totalActualCorpusToday
      : goal.startingCorpus;

  const isEmergency = goal.type === 'EMERGENCY';
  const isCompletedSavingsCustom =
    goal.type === 'CUSTOM' && Boolean(goal.isCompletedSavings);
  const effectiveCorpusBasis = Math.max(effectiveStartingCorpus, totalActualCorpusToday);
  const isEmergencyGoalReached =
    isEmergency && goal.baseTargetNeed > 0 && effectiveCorpusBasis >= goal.baseTargetNeed;
  const resolvedEmergencyMode: EmergencyTopUpMode =
    goal.emergencyTopUpMode ??
    (isEmergencyGoalReached
      ? goal.initialMonthlySip > 0
        ? 'AUTO_INFLATION_SIP'
        : 'ANNUAL_LUMP_SUM'
      : 'STANDARD_SIP');

  if (isEmergency && isEmergencyGoalReached) {
    for (let i = 0; i < glidePath.length; i++) {
      minCorpusRequiredByIdx[i] = Math.round(inflatedNeeds[i] ?? goal.baseTargetNeed);
    }
  }

  // Per-year annual inflation top-up calculation for Emergency Fund goals
  const emergencyAnnualTopUpByIdx = new Array<number>(glidePath.length).fill(0);
  if (isEmergency) {
    let emergPrev = effectiveCorpusBasis;
    for (let i = 0; i < glidePath.length; i++) {
      const gf = periodGrowthFactorAt(i);
      const targetNeed = Math.round(inflatedNeeds[i] ?? goal.baseTargetNeed);
      const gapAfterGrowth = Math.max(0, targetNeed - emergPrev * gf);
      const topUp = gapAfterGrowth > 0 ? Math.ceil(gapAfterGrowth / gf) : 0;
      emergencyAnnualTopUpByIdx[i] = topUp;
      emergPrev = Math.max(targetNeed, (emergPrev + topUp) * gf);
    }
  }

  // 2.5 Solve exact Minimum Starting Monthly SIP Required
  // Uses the exact same integer rounding as the rows projection loop so setting
  // initialMonthlySip = minStartingMonthlySipRequired guarantees >= 100% target coverage
  // and depletionYear === null without rounding drift.
  const accumEndIdx = hasMultiYearDrawdown ? Math.max(0, targetIdx - 1) : glidePath.length - 1;
  const simulateOutcomeWithStartingSip = (
    startSip: number
  ): { corpusAtTarget: number; minDrawdownEnd: number; allEmergencyYearsCovered: boolean } => {
    let corpus = isEmergency && isEmergencyGoalReached ? effectiveCorpusBasis : effectiveStartingCorpus;
    let mSip = startSip;
    let corpusAtTarget = corpus;
    let minDrawdownEnd = Number.POSITIVE_INFINITY;
    let allEmergencyYearsCovered = true;

    for (let i = 0; i < glidePath.length; i++) {
      const entry = glidePath[i];
      const isDraw = hasMultiYearDrawdown && i >= targetIdx;
      const sipActive = !isDraw || continueSipDuringDrawdown;
      if (i > 0 && sipActive) {
        const step = getStepUpForYear(goal.stepUpSchedule, entry.year);
        mSip = mSip * (1 + step / 100);
      }
      const gf = periodGrowthFactorAt(i);
      const roundedMonthly = sipActive ? Math.round(mSip) : 0;
      const sipFlow = sipActive ? Math.round(roundedMonthly * periodMonthsAt(i)) : 0;
      const needRounded = Math.round(inflatedNeeds[i]);
      if (!isDraw) {
        corpus = (corpus + sipFlow) * gf;
        if (isEmergency && corpus + 1 < needRounded) {
          allEmergencyYearsCovered = false;
        }
        if (i === accumEndIdx) {
          corpusAtTarget = corpus;
        }
      } else {
        corpus = (corpus + sipFlow - needRounded) * gf;
        minDrawdownEnd = Math.min(minDrawdownEnd, corpus);
      }
    }

    if (!hasMultiYearDrawdown) {
      corpusAtTarget = corpus;
      minDrawdownEnd = corpus;
    }

    return { corpusAtTarget, minDrawdownEnd, allEmergencyYearsCovered };
  };

  const zeroSipOutcome = simulateOutcomeWithStartingSip(0);
  const existingCorpusFutureValue = Math.round(zeroSipOutcome.corpusAtTarget);
  const netCorpusGap = Math.max(0, Math.round(requiredRetirementCorpus - existingCorpusFutureValue));

  const passesMinSipRequirement = (startSip: number): boolean => {
    const sim = simulateOutcomeWithStartingSip(startSip);
    if (continueSipDuringDrawdown) {
      return sim.minDrawdownEnd >= 0;
    }
    if (isEmergency && isEmergencyGoalReached) {
      return sim.allEmergencyYearsCovered && sim.corpusAtTarget >= requiredRetirementCorpus;
    }
    return sim.corpusAtTarget >= requiredRetirementCorpus;
  };

  const solveMinSipInteger = (): number => {
    if (passesMinSipRequirement(0)) return 0;
    let lo = 0;
    let hi = Math.max(10000, Math.ceil(requiredRetirementCorpus / 12));
    while (!passesMinSipRequirement(hi) && hi < 1e9) {
      hi *= 2;
    }
    for (let iter = 0; iter < 32; iter++) {
      const mid = (lo + hi) / 2;
      if (passesMinSipRequirement(mid)) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    let solved = Math.ceil(hi);
    // Ensure integer rounding of monthly SIP never leaves a 1-rupee shortfall at boundary
    while (!passesMinSipRequirement(solved) && solved < 1e9) {
      solved += 1;
    }
    return solved;
  };

  const solvedInflationMonthlySip = solveMinSipInteger();
  // When Emergency goal amount is already reached in ANNUAL_LUMP_SUM mode, recurring monthly SIP needed is 0.
  // Same for a Custom goal storing existing completed savings once saved corpus meets target today.
  const minStartingMonthlySipRequired =
    (isEmergency && isEmergencyGoalReached && resolvedEmergencyMode === 'ANNUAL_LUMP_SUM') ||
    (isCompletedSavingsCustom &&
      goal.baseTargetNeed > 0 &&
      effectiveCorpusBasis >= goal.baseTargetNeed)
      ? 0
      : solvedInflationMonthlySip;

  // 3. Forward period-by-period projection
  const rows: GoalProjectionRow[] = [];
  let runningMonthlySip = goal.initialMonthlySip;
  let runningMinMonthlySip = minStartingMonthlySipRequired;
  let projectedCorpusPrev = goal.startingCorpus;
  let anchoredCorpusPrev = effectiveStartingCorpus;
  let minPlanCorpusPrev = effectiveStartingCorpus;
  let depletionYear: number | null = null;

  const skippedMonthSet = new Set(goal.sipControl?.skippedMonths ?? []);
  const skippedByYear = new Map<number, number>();
  for (const ym of skippedMonthSet) {
    const m = /^(\d{4})-(\d{2})$/.exec(ym);
    if (m) {
      const y = Number(m[1]);
      skippedByYear.set(y, (skippedByYear.get(y) ?? 0) + 1);
    }
  }
  const sipPaused = goal.sipControl?.status === 'PAUSED';
  const pausedFromYm = goal.sipControl?.pausedFrom
    ? goal.sipControl.pausedFrom.slice(0, 7)
    : `${String(currentYear).padStart(4, '0')}-01`;
  const pausedUntilYm = goal.sipControl?.pausedUntil
    ? goal.sipControl.pausedUntil.slice(0, 7)
    : null;
  const pausedFromYear = Number(pausedFromYm.slice(0, 4));
  const pausedFromMonth = Number(pausedFromYm.slice(5, 7));
  const pausedUntilYear = pausedUntilYm ? Number(pausedUntilYm.slice(0, 4)) : null;
  const pausedUntilMonth = pausedUntilYm ? Number(pausedUntilYm.slice(5, 7)) : null;

  for (let i = 0; i < glidePath.length; i++) {
    const entry = glidePath[i];
    const period = allTimelinePeriods[i];
    const periodMonths = periodMonthsAt(i);
    const isDrawdown = timeline.isTimelineAnchored
      ? hasMultiYearDrawdown && i >= timeline.periods.length
      : hasMultiYearDrawdown && entry.year >= goal.targetYear;
    const sipActive = !isDrawdown || continueSipDuringDrawdown;
    const stepUpPercent =
      i === 0 || !sipActive ? 0 : getStepUpForYear(goal.stepUpSchedule, entry.year);

    if (i > 0 && sipActive) {
      runningMonthlySip = runningMonthlySip * (1 + stepUpPercent / 100);
      runningMinMonthlySip = runningMinMonthlySip * (1 + stepUpPercent / 100);
    }

    const hasPlannedSipOverride =
      sipActive &&
      entry.plannedMonthlySipOverride !== undefined &&
      entry.plannedMonthlySipOverride !== null &&
      Number.isFinite(entry.plannedMonthlySipOverride);
    if (hasPlannedSipOverride) {
      runningMonthlySip = Math.max(0, Number(entry.plannedMonthlySipOverride));
    }

    let activeMonths = periodMonths;
    let isPausedYear = false;
    let skippedCount = 0;

    if (timeline.isTimelineAnchored && period) {
      if (sipActive) {
        let activeCounter = 0;
        let pausedCounter = 0;
        for (let mOff = 0; mOff < periodMonths; mOff++) {
          const ym = addMonthsIso(period.periodStartDate, mOff).slice(0, 7);
          const inPauseWindow =
            sipPaused &&
            ym >= pausedFromYm &&
            (pausedUntilYm === null || ym <= pausedUntilYm);
          const isSkipped = skippedMonthSet.has(ym);
          if (inPauseWindow) pausedCounter += 1;
          if (isSkipped) skippedCount += 1;
          if (!inPauseWindow && !isSkipped) activeCounter += 1;
        }
        activeMonths = activeCounter;
        isPausedYear = pausedCounter > 0;
      } else {
        activeMonths = 0;
      }
    } else {
      skippedCount = Math.min(12, skippedByYear.get(entry.year) ?? 0);
      if (sipActive && sipPaused && entry.year >= pausedFromYear) {
        if (pausedUntilYear === null) {
          if (entry.year > pausedFromYear) {
            activeMonths = 0;
            isPausedYear = true;
          } else {
            activeMonths = Math.max(0, pausedFromMonth - 1);
            isPausedYear = activeMonths < 12;
          }
        } else if (entry.year >= pausedFromYear && entry.year <= pausedUntilYear) {
          const startM = entry.year === pausedFromYear ? pausedFromMonth : 1;
          const endM = entry.year === pausedUntilYear ? (pausedUntilMonth ?? 12) : 12;
          const pausedMonths = Math.max(0, endM - startM + 1);
          activeMonths = Math.max(0, 12 - pausedMonths);
          isPausedYear = pausedMonths > 0;
        }
      }
      activeMonths = Math.max(0, activeMonths - skippedCount);
    }

    const baseMonthlySip = sipActive ? Math.round(runningMonthlySip) : 0;
    const plannedMonthlySip = sipActive ? (activeMonths === 0 ? 0 : baseMonthlySip) : 0;
    const plannedYearlySip = sipActive ? Math.round(baseMonthlySip * activeMonths) : 0;
    const minMonthlySipRequired = sipActive ? Math.round(runningMinMonthlySip) : 0;
    const minYearlySipRequired = minMonthlySipRequired * periodMonths;

    const dbYearlyActual = actualAnnualInflowsByYear[entry.year] ?? 0;
    const actualYearlySip = !sipActive
      ? 0
      : entry.actualMonthlySipOverride !== undefined && entry.actualMonthlySipOverride !== null
        ? Math.round(entry.actualMonthlySipOverride * periodMonths)
        : Math.round(dbYearlyActual);
    const actualMonthlySip = periodMonths > 0 ? Math.round(actualYearlySip / periodMonths) : 0;

    const blendedReturn = blendedReturns[i];
    const growthFactor = periodGrowthFactorAt(i);
    const inflatedNeed = Math.round(inflatedNeeds[i]);

    const openingCorpus = Math.round(projectedCorpusPrev);
    let projectedCorpusEnd = 0;
    let anchoredCorpusEnd = 0;
    let minPlanCorpusEnd = 0;

    const isCurrentPeriod = timeline.isTimelineAnchored && period
      ? todayIso >= period.periodStartDate && todayIso <= period.periodEndDate
      : entry.year === currentYear;

    const hasExplicitYearActuals =
      (entry.actualInvestedEquity !== undefined && entry.actualInvestedEquity !== null) ||
      (entry.actualInvestedDebt !== undefined && entry.actualInvestedDebt !== null);

    let investedEquityCorpus: number | null = null;
    let investedDebtCorpus: number | null = null;

    if (hasExplicitYearActuals) {
      investedEquityCorpus = Math.max(0, Math.round(entry.actualInvestedEquity ?? 0));
      investedDebtCorpus = Math.max(0, Math.round(entry.actualInvestedDebt ?? 0));
    } else if (isCurrentPeriod && totalActualCorpusToday > 0) {
      investedEquityCorpus = Math.round(actualEquityValue);
      investedDebtCorpus = Math.round(actualDebtValue);
    }

    const investedTotalCorpus =
      investedEquityCorpus !== null && investedDebtCorpus !== null
        ? investedEquityCorpus + investedDebtCorpus
        : null;

    const emergTopUp = isEmergency ? (emergencyAnnualTopUpByIdx[i] ?? 0) : 0;
    const emergMonthlyEq = periodMonths > 0 ? Math.ceil(emergTopUp / periodMonths) : 0;
    const effectivePlannedYearlyInflow =
      isEmergency && isEmergencyGoalReached && resolvedEmergencyMode === 'ANNUAL_LUMP_SUM'
        ? Math.max(plannedYearlySip, emergTopUp)
        : plannedYearlySip;
    const effectiveMinYearlyInflow =
      isEmergency && isEmergencyGoalReached && resolvedEmergencyMode === 'ANNUAL_LUMP_SUM'
        ? Math.max(minYearlySipRequired, emergTopUp)
        : minYearlySipRequired;

    if (!isDrawdown) {
      projectedCorpusEnd = (projectedCorpusPrev + effectivePlannedYearlyInflow) * growthFactor;
      minPlanCorpusEnd = (minPlanCorpusPrev + effectiveMinYearlyInflow) * growthFactor;

      if (investedTotalCorpus !== null && investedTotalCorpus > 0) {
        anchoredCorpusEnd = investedTotalCorpus;
      } else if (isCurrentPeriod) {
        const usedInflow =
          actualYearlySip > 0 ? actualYearlySip : effectivePlannedYearlyInflow;
        anchoredCorpusEnd =
          totalActualCorpusToday > 0
            ? isEmergency && isEmergencyGoalReached && actualYearlySip === 0
              ? (totalActualCorpusToday + effectivePlannedYearlyInflow) * growthFactor
              : totalActualCorpusToday
            : (anchoredCorpusPrev + usedInflow) * growthFactor;
      } else {
        const usedInflow =
          actualYearlySip > 0 ? actualYearlySip : effectivePlannedYearlyInflow;
        anchoredCorpusEnd = (anchoredCorpusPrev + usedInflow) * growthFactor;
      }
    } else {
      const drawdownPlannedSip = continueSipDuringDrawdown ? plannedYearlySip : 0;
      const drawdownActualSip = continueSipDuringDrawdown
        ? actualYearlySip > 0
          ? actualYearlySip
          : plannedYearlySip
        : 0;
      const drawdownMinSip = continueSipDuringDrawdown ? minYearlySipRequired : 0;

      projectedCorpusEnd =
        (projectedCorpusPrev + drawdownPlannedSip - inflatedNeed) * growthFactor;
      anchoredCorpusEnd =
        (anchoredCorpusPrev + drawdownActualSip - inflatedNeed) * growthFactor;
      minPlanCorpusEnd =
        (minPlanCorpusPrev + drawdownMinSip - inflatedNeed) * growthFactor;
    }

    const isFinalFiniteDrawdown =
      !isRetirement && hasMultiYearDrawdown && i === glidePath.length - 1;
    const isDepleted =
      isDrawdown &&
      (isFinalFiniteDrawdown
        ? anchoredCorpusEnd < -Math.max(500, inflatedNeed * 0.005)
        : anchoredCorpusEnd <= 0);
    if (isDepleted && depletionYear === null) {
      depletionYear = entry.year;
    }

    const minReq = Math.max(1, Math.round(minCorpusRequiredByIdx[i]));
    const fundingRatio = Number(((Math.max(0, anchoredCorpusEnd) / minReq) * 100).toFixed(1));

    const expectedTotalCorpus = Math.max(0, Math.round(minPlanCorpusEnd));
    const basisCorpus = Math.max(0, expectedTotalCorpus > 0 ? expectedTotalCorpus : anchoredCorpusEnd);
    const expectedEquityCorpus = Math.round((basisCorpus * entry.equityPercent) / 100);
    const expectedDebtCorpus = Math.round((basisCorpus * entry.debtPercent) / 100);

    const investedEquityPercent =
      investedTotalCorpus !== null && investedTotalCorpus > 0 && investedEquityCorpus !== null
        ? Number(((investedEquityCorpus / investedTotalCorpus) * 100).toFixed(2))
        : null;
    const investedDebtPercent =
      investedEquityPercent !== null ? Number((100 - investedEquityPercent).toFixed(2)) : null;
    const totalCorpusDiff =
      investedTotalCorpus !== null ? Math.round(investedTotalCorpus - expectedTotalCorpus) : null;
    const equityCorpusDiff =
      investedEquityCorpus !== null ? Math.round(investedEquityCorpus - expectedEquityCorpus) : null;
    const debtCorpusDiff =
      investedDebtCorpus !== null ? Math.round(investedDebtCorpus - expectedDebtCorpus) : null;

    const targetEquityMonthlySip = Math.round((plannedMonthlySip * entry.equityPercent) / 100);
    const targetDebtMonthlySip = Math.max(0, plannedMonthlySip - targetEquityMonthlySip);

    rows.push({
      year: entry.year,
      yearIndex: i + 1,
      periodStartDate: period?.periodStartDate,
      periodEndDate: period?.periodEndDate,
      periodLabel: period?.periodLabel ?? String(entry.year),
      monthsInPeriod: periodMonths,
      rebalanceDate: period?.rebalanceDate ?? null,
      age: entry.age,
      phase: isDrawdown ? 'DRAWDOWN' : 'ACCUMULATION',
      stepUpPercent,
      minMonthlySipRequired,
      minYearlySipRequired,
      plannedMonthlySip,
      plannedYearlySip,
      actualMonthlySip,
      actualYearlySip,
      lumpSumAdded: Math.round(lumpSumAddedByYear?.[entry.year] ?? 0),
      preStartLumpSumAdded: Math.round(preStartLumpSumByYear?.[entry.year] ?? 0),
      inflationTopUpNeeded: isEmergency ? emergTopUp : undefined,
      monthlyInflationTopUpSip: isEmergency ? emergMonthlyEq : undefined,
      inflatedTargetNeed: inflatedNeed,
      targetEquityPercent: entry.equityPercent,
      targetDebtPercent: entry.debtPercent,
      equityReturnPercent: entry.equityReturnPercent,
      debtReturnPercent: entry.debtReturnPercent,
      blendedReturnPercent: blendedReturn,
      openingCorpus,
      expectedTotalCorpus,
      projectedCorpus: Math.round(projectedCorpusEnd),
      actualOrAnchoredCorpus: Math.round(anchoredCorpusEnd),
      minimumCorpusRequired: minReq,
      goalFundingRatio: fundingRatio,
      expectedEquityCorpus,
      expectedDebtCorpus,
      investedTotalCorpus,
      investedEquityCorpus,
      investedDebtCorpus,
      investedEquityPercent,
      investedDebtPercent,
      totalCorpusDiff,
      equityCorpusDiff,
      debtCorpusDiff,
      targetEquityMonthlySip,
      targetDebtMonthlySip,
      skippedMonthsCount: skippedCount,
      isPausedYear,
      hasPlannedSipOverride,
      isDepleted,
      isCurrentYear: isCurrentPeriod,
    });

    projectedCorpusPrev = Math.max(0, projectedCorpusEnd);
    anchoredCorpusPrev = Math.max(0, anchoredCorpusEnd);
    minPlanCorpusPrev = Math.max(0, minPlanCorpusEnd);
  }

  // Current period row (or next upcoming period if goal starts in the future)
  const currentRow = timeline.isTimelineAnchored
    ? rows.find((r) => r.isCurrentYear) ??
      rows.find((r) => (r.periodStartDate ?? '') > todayIso) ??
      rows[rows.length - 1]
    : rows.find((r) => r.year === currentYear) ??
      rows.find((r) => r.year > currentYear) ??
      rows[rows.length - 1];

  const targetRow = rows[targetIdx] ?? rows[rows.length - 1];
  const accumLastRow = hasMultiYearDrawdown
    ? rows[Math.max(0, targetIdx - 1)] ?? targetRow
    : targetRow;

  // 4. Current-Year Corpus & Inflow Rebalancing
  const hasActualHoldings = actualEquityValue + actualDebtValue > 0;
  const rebalanceEquityValue = hasActualHoldings
    ? actualEquityValue
    : Math.max(0, goal.startingEquityCorpus ?? 0);
  const rebalanceDebtValue = hasActualHoldings
    ? actualDebtValue
    : Math.max(0, goal.startingDebtCorpus ?? 0);
  const actualCorpus = Math.max(0, rebalanceEquityValue + rebalanceDebtValue);
  const actualEquityPercent =
    actualCorpus > 0 ? Number(((rebalanceEquityValue / actualCorpus) * 100).toFixed(1)) : 0;
  const actualDebtPercent =
    actualCorpus > 0 ? Number((100 - actualEquityPercent).toFixed(1)) : 0;

  const targetEquityPercent = currentRow?.targetEquityPercent ?? 0;
  const targetDebtPercent = currentRow?.targetDebtPercent ?? 100;
  const targetEquityValue = Math.round((actualCorpus * targetEquityPercent) / 100);
  const targetDebtValue = Math.round((actualCorpus * targetDebtPercent) / 100);
  const equityDiffValue = Math.round(rebalanceEquityValue - targetEquityValue);
  const debtDiffValue = Math.round(rebalanceDebtValue - targetDebtValue);
  const driftPercent =
    actualCorpus > 0
      ? Number(Math.abs(actualEquityPercent - targetEquityPercent).toFixed(1))
      : 0;
  const driftThreshold = goal.rebalanceDriftThreshold ?? 5;
  const driftAlert = actualCorpus > 0 && driftPercent >= driftThreshold;

  let actionSummary = 'On target';
  if (actualCorpus === 0) {
    actionSummary = 'No holdings yet';
  } else if (driftAlert && equityDiffValue > 0) {
    actionSummary = `Shift ₹${Math.abs(equityDiffValue).toLocaleString('en-IN')} Eq → Debt`;
  } else if (driftAlert && equityDiffValue < 0) {
    actionSummary = `Shift ₹${Math.abs(equityDiffValue).toLocaleString('en-IN')} Debt → Eq`;
  }

  const plannedMonthlySip = currentRow?.plannedMonthlySip ?? 0;
  const standardEquityMonthlySip = currentRow?.targetEquityMonthlySip ?? 0;
  const standardDebtMonthlySip = currentRow?.targetDebtMonthlySip ?? 0;

  let rebalancingEquityMonthlySip = standardEquityMonthlySip;
  let rebalancingDebtMonthlySip = standardDebtMonthlySip;
  let inflowAdvice = `₹${standardEquityMonthlySip.toLocaleString('en-IN')} Eq · ₹${standardDebtMonthlySip.toLocaleString('en-IN')} Debt /mo`;

  if (plannedMonthlySip > 0 && actualCorpus > 0 && Math.abs(equityDiffValue) > 1000) {
    const monthlyAdjustment = Math.round(equityDiffValue / 12);
    rebalancingEquityMonthlySip = Math.max(
      0,
      Math.min(plannedMonthlySip, standardEquityMonthlySip - monthlyAdjustment)
    );
    rebalancingDebtMonthlySip = Math.max(0, plannedMonthlySip - rebalancingEquityMonthlySip);
    inflowAdvice = `Tilt SIP: ₹${rebalancingEquityMonthlySip.toLocaleString('en-IN')} Eq · ₹${rebalancingDebtMonthlySip.toLocaleString('en-IN')} Debt /mo`;
  }

  const rebalancing: CurrentRebalancingStatus = {
    year: currentRow?.year ?? currentYear,
    actualCorpus: Math.round(actualCorpus),
    actualEquityValue: Math.round(rebalanceEquityValue),
    actualDebtValue: Math.round(rebalanceDebtValue),
    actualEquityPercent,
    actualDebtPercent,
    targetEquityPercent,
    targetDebtPercent,
    targetEquityValue,
    targetDebtValue,
    equityDiffValue,
    debtDiffValue,
    driftPercent,
    driftThreshold,
    driftAlert,
    actionSummary,
    plannedMonthlySip,
    standardEquityMonthlySip,
    standardDebtMonthlySip,
    rebalancingEquityMonthlySip,
    rebalancingDebtMonthlySip,
    inflowAdvice,
  };

  let drawdownSipPresentValueAtTarget = 0;
  let plannedDrawdownSipTotal = 0;
  if (continueSipDuringDrawdown) {
    for (let idx = rows.length - 1; idx >= targetIdx; idx--) {
      const rowSip = rows[idx]?.plannedYearlySip ?? 0;
      plannedDrawdownSipTotal += rowSip;
      drawdownSipPresentValueAtTarget =
        rowSip + drawdownSipPresentValueAtTarget / periodGrowthFactorAt(idx);
    }
  }
  const requiredCorpusAtAccumEnd = Math.max(
    0,
    Math.round(requiredRetirementCorpus - drawdownSipPresentValueAtTarget)
  );

  const firstEmergencyRowIdx = Math.max(
    0,
    rows.findIndex((r) => r.year === (currentRow?.year ?? rows[0]?.year))
  );
  const firstEmergencyReturnPct =
    blendedReturns[firstEmergencyRowIdx] ?? goal.debtReturnAssumption;
  const firstEmergencyTopUp = emergencyAnnualTopUpByIdx[firstEmergencyRowIdx] ?? 0;
  const monthlyInflationEqForCurrent =
    resolvedEmergencyMode === 'AUTO_INFLATION_SIP' && solvedInflationMonthlySip > 0
      ? solvedInflationMonthlySip
      : (periodMonthsAt(firstEmergencyRowIdx) > 0
          ? Math.ceil(firstEmergencyTopUp / periodMonthsAt(firstEmergencyRowIdx))
          : 0);

  return {
    goal,
    timeline,
    rows,
    minStartingMonthlySipRequired,
    requiredRetirementCorpus: Math.round(requiredRetirementCorpus),
    projectedCorpusAtTarget: accumLastRow?.actualOrAnchoredCorpus ?? 0,
    inflatedTargetAtGoalYear: Math.round(requiredRetirementCorpus),
    firstYearRetirementExpense,
    postRetirementRealReturn,
    existingCorpusFutureValue,
    netCorpusGap,
    payoutDurationYears,
    sipContinuesDuringDrawdown: continueSipDuringDrawdown,
    plannedDrawdownSipTotal: Math.round(plannedDrawdownSipTotal),
    drawdownSipPresentValueAtTarget: Math.round(drawdownSipPresentValueAtTarget),
    requiredCorpusAtAccumEnd,
    currentFundingRatio: currentRow?.goalFundingRatio ?? 0,
    depletionYear,
    rebalancing,
    ...(isEmergency
      ? {
          emergencyStatus: {
            isGoalAmountReached: isEmergencyGoalReached,
            mode: resolvedEmergencyMode,
            currentOrStartingCorpus: Math.round(effectiveCorpusBasis),
            targetToday: Math.round(goal.baseTargetNeed),
            inflationRatePercent: goal.inflationRate,
            expectedReturnPercent: firstEmergencyReturnPct,
            returnCoversInflation: firstEmergencyReturnPct >= goal.inflationRate,
            annualInflationTopUp: firstEmergencyTopUp,
            monthlyInflationTopUpSip:
              solvedInflationMonthlySip > 0
                ? solvedInflationMonthlySip
                : monthlyInflationEqForCurrent,
          },
        }
      : {}),
  };
}

/**
 * Generates a deterministic monthly SIP schedule aligned with the goal's custom start date,
 * exact duration, annual step-ups, glide path allocations, and annual rebalance boundaries.
 */
export function buildGoalMonthlySchedule(
  goal: GoalDoc,
  projectionInput?: GoalProjectionResult
): GoalMonthlyScheduleEntry[] {
  const proj =
    projectionInput ??
    calculateGoalProjection({
      goal,
      actualAnnualInflowsByYear: {},
      actualEquityValue: 0,
      actualDebtValue: 0,
    });
  const timeline = proj.timeline ?? resolveGoalTimeline(goal);
  const parsedStart = parseIsoDateParts(timeline.startDate);
  const sipDay = Math.max(
    1,
    Math.min(28, goal.sipControl?.sipDayOfMonth ?? parsedStart?.day ?? 5)
  );
  const continueSip =
    proj.sipContinuesDuringDrawdown ??
    doesSipContinueDuringDrawdown(goal.type, goal.payoutDurationYears);
  const lastDrawdown = timeline.drawdownPeriods[timeline.drawdownPeriods.length - 1];
  const sipScheduleEndDate =
    continueSip && lastDrawdown ? lastDrawdown.periodEndDate : timeline.sipEndDate ?? timeline.endDate;

  const dates = computeScheduleDatesInRange(
    {
      startDate: timeline.startDate,
      endDate: sipScheduleEndDate,
      dayOfMonth: sipDay,
      frequency: 'MONTHLY',
      skippedDates: [],
    },
    timeline.startDate,
    sipScheduleEndDate,
    true
  );

  const activeSipRows = proj.rows.filter((r) => r.phase === 'ACCUMULATION' || continueSip);
  const skippedSet = new Set(goal.sipControl?.skippedMonths ?? []);
  const sipPaused = goal.sipControl?.status === 'PAUSED';
  const pausedFromYm = goal.sipControl?.pausedFrom?.slice(0, 7) ?? null;
  const pausedUntilYm = goal.sipControl?.pausedUntil?.slice(0, 7) ?? null;
  const seenGoalYears = new Set<number>();

  return dates.map((date, idx) => {
    const row =
      activeSipRows.find(
        (r) =>
          r.periodStartDate &&
          r.periodEndDate &&
          date >= r.periodStartDate &&
          date <= r.periodEndDate
      ) ??
      activeSipRows.find((r) => r.year === Number(date.slice(0, 4))) ??
      activeSipRows[activeSipRows.length - 1];

    const goalYearIndex = row?.yearIndex ?? 1;
    const isFirstInGoalYear = !seenGoalYears.has(goalYearIndex);
    seenGoalYears.add(goalYearIndex);

    const ym = date.slice(0, 7);
    const isSkipped = skippedSet.has(ym);
    const isPaused = Boolean(
      sipPaused &&
        pausedFromYm &&
        ym >= pausedFromYm &&
        (pausedUntilYm === null || ym <= pausedUntilYm)
    );
    const plannedMonthlySip = isSkipped || isPaused ? 0 : (row?.plannedMonthlySip ?? goal.initialMonthlySip);
    const targetEquityPercent = row?.targetEquityPercent ?? 0;
    const targetDebtPercent = row?.targetDebtPercent ?? 100;
    const equitySipAmount = Math.round((plannedMonthlySip * targetEquityPercent) / 100);
    const debtSipAmount = Math.max(0, plannedMonthlySip - equitySipAmount);

    return {
      monthIndex: idx + 1,
      date,
      goalYearIndex,
      year: row?.year ?? Number(date.slice(0, 4)),
      plannedMonthlySip,
      targetEquityPercent,
      targetDebtPercent,
      equitySipAmount,
      debtSipAmount,
      isRebalanceBoundary: goalYearIndex > 1 && isFirstInGoalYear,
      isSkipped,
      isPaused,
    };
  });
}

/**
 * Freezes an immutable baseline snapshot of a goal's original investment strategy
 * before any SIP modification or plan adjustment is applied.
 */
export function buildOriginalPlanSnapshot(
  goal: GoalDoc,
  projection?: GoalProjectionResult
): OriginalGoalPlanSnapshot {
  const proj =
    projection ??
    calculateGoalProjection({
      goal,
      actualAnnualInflowsByYear: {},
      actualEquityValue: 0,
      actualDebtValue: 0,
    });

  return {
    initialMonthlySip: goal.initialMonthlySip,
    startDate: goal.startDate,
    endDate: goal.endDate,
    durationMonths: goal.durationMonths,
    targetYear: goal.targetYear,
    baseTargetNeed: goal.baseTargetNeed,
    stepUpSchedule: goal.stepUpSchedule.map((t) => ({ ...t })),
    glidePath: goal.glidePath.map((g) => ({
      ...g,
      plannedMonthlySipOverride: null,
    })),
    projectedCorpusAtTarget: proj.projectedCorpusAtTarget,
    requiredCorpusAtTarget: proj.requiredRetirementCorpus,
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Reconstructs a GoalDoc representing the original unmodified plan so original vs revised
 * trajectories can always be compared side-by-side.
 */
export function reconstructOriginalGoal(goal: GoalDoc): GoalDoc {
  if (!goal.originalPlan) {
    return {
      ...goal,
      sipControl: null,
      glidePath: goal.glidePath.map((g) => ({ ...g, plannedMonthlySipOverride: null })),
    };
  }
  return {
    ...goal,
    initialMonthlySip: goal.originalPlan.initialMonthlySip,
    startDate: goal.originalPlan.startDate ?? goal.startDate,
    endDate: goal.originalPlan.endDate ?? goal.endDate,
    durationMonths: goal.originalPlan.durationMonths ?? goal.durationMonths,
    targetYear: goal.originalPlan.targetYear,
    baseTargetNeed: goal.originalPlan.baseTargetNeed,
    stepUpSchedule: goal.originalPlan.stepUpSchedule.map((t) => ({ ...t })),
    glidePath: goal.originalPlan.glidePath.map((g) => ({
      ...g,
      plannedMonthlySipOverride: null,
    })),
    sipControl: null,
  };
}

/**
 * Applies a flexible SIP modification to a copy of GoalDoc without mutating historical entries.
 */
export function applySipModificationToGoal(
  goal: GoalDoc,
  input: SipModificationSimulationInput
): GoalDoc {
  const rawEffectiveYear = Number(input.effectiveDate.slice(0, 4)) || new Date().getFullYear();
  const applyForward = input.applyForwardYears ?? true;

  let nextTargetYear = input.customTargetYear ?? goal.targetYear;
  let nextDurationMonths = goal.durationMonths;
  let nextEndDate = goal.endDate;
  const nextBaseTargetNeed = input.customBaseTargetNeed ?? goal.baseTargetNeed;

  // Deep clone glidePath so we never mutate the original object
  let nextGlidePath: GlidePathEntry[] = goal.glidePath.map((g) => ({ ...g }));
  const firstGlideYear = nextGlidePath[0]?.year ?? goal.startYear;
  const effectiveYear = rawEffectiveYear < firstGlideYear ? firstGlideYear : rawEffectiveYear;
  const effectiveFromDate =
    rawEffectiveYear < firstGlideYear && goal.startDate ? goal.startDate : input.effectiveDate;
  let nextInitialMonthlySip = goal.initialMonthlySip;

  // If extending target year beyond existing glidePath, extend glidePath cleanly
  if (nextTargetYear !== goal.targetYear) {
    if (goal.startDate && goal.durationMonths) {
      const extraYears = nextTargetYear - goal.targetYear;
      nextDurationMonths = Math.max(1, goal.durationMonths + extraYears * 12);
      nextEndDate = calculateGoalEndDate(goal.startDate, nextDurationMonths);
    }
    const newRetirementAge =
      goal.type === 'RETIREMENT' && goal.currentAge !== undefined
        ? goal.currentAge + (nextTargetYear - goal.startYear)
        : goal.retirementAge;
    const rebuilt = buildDefaultGlidePath({
      type: goal.type,
      startYear: goal.startYear,
      targetYear: nextTargetYear,
      startDate: goal.startDate,
      endDate: nextEndDate,
      durationMonths: nextDurationMonths,
      currentAge: goal.currentAge,
      retirementAge: newRetirementAge,
      lifeExpectancy: goal.lifeExpectancy,
      payoutDurationYears: goal.payoutDurationYears,
      equityReturnAssumption: goal.equityReturnAssumption,
      debtReturnAssumption: goal.debtReturnAssumption,
    });
    const prevMap = new Map(nextGlidePath.map((e) => [e.year, e]));
    nextGlidePath = rebuilt.map((entry) => {
      const old = prevMap.get(entry.year);
      if (!old) return entry;
      return {
        ...entry,
        plannedMonthlySipOverride: old.plannedMonthlySipOverride ?? null,
        actualMonthlySipOverride: old.actualMonthlySipOverride ?? null,
        actualInvestedEquity: old.actualInvestedEquity ?? null,
        actualInvestedDebt: old.actualInvestedDebt ?? null,
      };
    });
  }

  const nextSipControl = {
    status: goal.sipControl?.status ?? ('ACTIVE' as const),
    currentMonthlySip: goal.sipControl?.currentMonthlySip ?? goal.initialMonthlySip,
    sipDayOfMonth: input.sipDayOfMonth ?? goal.sipControl?.sipDayOfMonth ?? 5,
    effectiveFromDate,
    pausedFrom: goal.sipControl?.pausedFrom ?? null,
    pausedUntil: goal.sipControl?.pausedUntil ?? null,
    skippedMonths: [...(goal.sipControl?.skippedMonths ?? [])],
  };

  if (input.action === 'PAUSE') {
    nextSipControl.status = 'PAUSED';
    nextSipControl.pausedFrom = input.effectiveDate;
    nextSipControl.pausedUntil = input.pausedUntil ?? null;
  } else if (input.action === 'RESUME') {
    nextSipControl.status = 'ACTIVE';
    nextSipControl.pausedFrom = null;
    nextSipControl.pausedUntil = null;
    if (Number.isFinite(input.newMonthlySip) && input.newMonthlySip >= 0) {
      const safeSip = Math.max(0, Math.round(input.newMonthlySip));
      nextSipControl.currentMonthlySip = safeSip;
      if (applyForward && effectiveYear === firstGlideYear) {
        nextInitialMonthlySip = safeSip;
      }
      nextGlidePath = nextGlidePath.map((entry) => {
        if (entry.year === effectiveYear) {
          return { ...entry, plannedMonthlySipOverride: safeSip };
        }
        if (applyForward && entry.year > effectiveYear) {
          // Clear future overrides so step-ups compound naturally from the new resumed base
          return { ...entry, plannedMonthlySipOverride: null };
        }
        return entry;
      });
    }
  } else if (input.action === 'SKIP_MONTHS') {
    const merged = new Set([...nextSipControl.skippedMonths, ...(input.skippedMonths ?? [])]);
    nextSipControl.skippedMonths = Array.from(merged).sort();
  } else {
    // MODIFY monthly SIP amount
    nextSipControl.status = 'ACTIVE';
    nextSipControl.pausedFrom = null;
    nextSipControl.pausedUntil = null;
    const safeSip = Math.max(0, Math.round(input.newMonthlySip));
    nextSipControl.currentMonthlySip = safeSip;
    if (applyForward && effectiveYear === firstGlideYear) {
      nextInitialMonthlySip = safeSip;
    }

    // Preserve previous year's natural SIP before setting override so only >= effectiveYear changes
    const baselineBeforeMod = calculateGoalProjection({
      goal,
      actualAnnualInflowsByYear: {},
      actualEquityValue: 0,
      actualDebtValue: 0,
    });
    const nextYearRow = baselineBeforeMod.rows.find((r) => r.year === effectiveYear + 1);

    nextGlidePath = nextGlidePath.map((entry) => {
      if (entry.year === effectiveYear) {
        return {
          ...entry,
          plannedMonthlySipOverride: safeSip,
        };
      }
      if (applyForward && entry.year > effectiveYear) {
        // Clear later overrides so step-ups compound cleanly from the new revised SIP
        return { ...entry, plannedMonthlySipOverride: null };
      }
      if (!applyForward && entry.year === effectiveYear + 1 && entry.plannedMonthlySipOverride == null) {
        // Only apply modification to effectiveYear: restore planned trajectory in effectiveYear + 1
        return {
          ...entry,
          plannedMonthlySipOverride: nextYearRow ? nextYearRow.plannedMonthlySip : null,
        };
      }
      return entry;
    });

    if (input.skippedMonths) {
      nextSipControl.skippedMonths = Array.from(new Set(input.skippedMonths)).sort();
    }
  }

  return {
    ...goal,
    initialMonthlySip: nextInitialMonthlySip,
    endDate: nextEndDate,
    durationMonths: nextDurationMonths,
    durationYears:
      nextDurationMonths !== undefined
        ? Number((nextDurationMonths / 12).toFixed(2))
        : goal.durationYears,
    targetYear: nextTargetYear,
    retirementAge:
      goal.type === 'RETIREMENT' && goal.currentAge !== undefined
        ? goal.currentAge + (nextTargetYear - goal.startYear)
        : goal.retirementAge,
    baseTargetNeed: Math.max(1000, Math.round(nextBaseTargetNeed)),
    glidePath: nextGlidePath,
    sipControl: nextSipControl,
  };
}

/**
 * Centralized Goal Plan Recalculation Engine (Requirement 3).
 * Computes all 7 impact metrics + 3 actionable strategies (Maintain Date, Extend Date, Adjust Target)
 * plus Original vs Revised year-by-year projection series.
 */
export function simulateSipModification(params: {
  goal: GoalDoc;
  input: SipModificationSimulationInput;
  actualAnnualInflowsByYear: Record<number, number>;
  actualEquityValue: number;
  actualDebtValue: number;
  currentYear?: number;
}): SipModificationImpact {
  const {
    goal,
    input,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear = new Date().getFullYear(),
  } = params;

  const effectiveYear = Number(input.effectiveDate.slice(0, 4)) || currentYear;
  const financialYear = getFinancialYearLabel(input.effectiveDate);

  const originalGoal = reconstructOriginalGoal(goal);
  const originalProjection = calculateGoalProjection({
    goal: originalGoal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear,
  });

  const currentProjection = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear,
  });

  const prevRow =
    currentProjection.rows.find((r) => r.year === effectiveYear) ??
    currentProjection.rows.find((r) => r.year === currentYear) ??
    currentProjection.rows[0];
  const previousMonthlySip = prevRow?.plannedMonthlySip ?? goal.initialMonthlySip;

  const candidateGoal = applySipModificationToGoal(goal, input);
  const revisedProjection = calculateGoalProjection({
    goal: candidateGoal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear,
  });

  const effectiveRow =
    revisedProjection.rows.find((r) => r.year === effectiveYear) ??
    revisedProjection.rows.find((r) => r.year === currentYear) ??
    revisedProjection.rows[0];

  const requiredTargetCorpus = revisedProjection.requiredRetirementCorpus;
  const projectedCorpusAtMaturity = revisedProjection.projectedCorpusAtTarget;
  const expectedShortfallOrSurplus = Math.round(projectedCorpusAtMaturity - requiredTargetCorpus);
  const hasShortfall = expectedShortfallOrSurplus < -1000;

  // 1. Solve revisedMonthlySipRequired from effectiveYear onward to hit requiredTargetCorpus on targetYear
  const evalWithEffectiveSip = (monthlySip: number): GoalProjectionResult => {
    const testGoal = applySipModificationToGoal(goal, {
      ...input,
      action: 'MODIFY',
      newMonthlySip: monthlySip,
      applyForwardYears: true,
    });
    return calculateGoalProjection({
      goal: testGoal,
      actualAnnualInflowsByYear,
      actualEquityValue,
      actualDebtValue,
      currentYear,
    });
  };

  let revisedMonthlySipRequired = Math.max(0, Math.round(input.newMonthlySip));
  const zeroSipProj = evalWithEffectiveSip(0);
  if (zeroSipProj.projectedCorpusAtTarget >= requiredTargetCorpus) {
    revisedMonthlySipRequired = 0;
  } else {
    let lo = 0;
    let hi = Math.max(25000, previousMonthlySip * 3, Math.ceil(requiredTargetCorpus / 24));
    while (evalWithEffectiveSip(hi).projectedCorpusAtTarget < requiredTargetCorpus && hi < 5e7) {
      hi *= 2;
    }
    for (let iter = 0; iter < 28; iter++) {
      const mid = (lo + hi) / 2;
      if (evalWithEffectiveSip(mid).projectedCorpusAtTarget >= requiredTargetCorpus) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    revisedMonthlySipRequired = Math.ceil(hi / 100) * 100;
  }

  // Remaining total investment required from effectiveYear to targetYear under Maintain Date plan
  const maintainProj = evalWithEffectiveSip(revisedMonthlySipRequired);
  const remainingInvestmentRequired = maintainProj.rows
    .filter((r) => r.year >= effectiveYear && r.phase === 'ACCUMULATION')
    .reduce((sum, r) => sum + r.plannedYearlySip, 0);

  // 2. Solve required annual SIP step-up % (keeping proposed monthly SIP and original targetYear)
  const proposedBaseSip = Math.max(
    0,
    input.action === 'PAUSE' ? 0 : Math.round(input.newMonthlySip)
  );
  let requiredStepUpPercent = getStepUpForYear(goal.stepUpSchedule, effectiveYear);
  if (hasShortfall && proposedBaseSip > 0) {
    const evalStepUp = (stepPct: number): number => {
      const steppedGoal: GoalDoc = {
        ...candidateGoal,
        stepUpSchedule: [{ fromYear: goal.startYear, toYear: goal.targetYear + 15, stepUpPercent: stepPct }],
      };
      return calculateGoalProjection({
        goal: steppedGoal,
        actualAnnualInflowsByYear,
        actualEquityValue,
        actualDebtValue,
        currentYear,
      }).projectedCorpusAtTarget;
    };
    if (evalStepUp(40) >= requiredTargetCorpus) {
      let lo = 0;
      let hi = 40;
      for (let iter = 0; iter < 24; iter++) {
        const mid = (lo + hi) / 2;
        if (evalStepUp(mid) >= requiredTargetCorpus) hi = mid;
        else lo = mid;
      }
      requiredStepUpPercent = Number(hi.toFixed(1));
    } else {
      requiredStepUpPercent = 40;
    }
  }

  // 3. Outcome B: Extend Goal Date — find earliest targetYear >= goal.targetYear where revised SIP meets target
  let newTargetYear = goal.targetYear;
  let extendedProjected = projectedCorpusAtMaturity;
  let extendedRequired = requiredTargetCorpus;
  if (hasShortfall) {
    for (let extra = 1; extra <= 15; extra++) {
      const testYear = goal.targetYear + extra;
      const extGoal = applySipModificationToGoal(goal, {
        ...input,
        customTargetYear: testYear,
      });
      const extProj = calculateGoalProjection({
        goal: extGoal,
        actualAnnualInflowsByYear,
        actualEquityValue,
        actualDebtValue,
        currentYear,
      });
      newTargetYear = testYear;
      extendedProjected = extProj.projectedCorpusAtTarget;
      extendedRequired = extProj.requiredRetirementCorpus;
      if (extProj.projectedCorpusAtTarget >= extProj.requiredRetirementCorpus) {
        break;
      }
    }
  }
  const extensionYears = Math.max(0, newTargetYear - goal.targetYear);

  // 4. Outcome C: Adjust Goal Target — scale baseTargetNeed to what revised SIP can sustainably fund
  const ratio =
    requiredTargetCorpus > 0 ? Math.min(1, projectedCorpusAtMaturity / requiredTargetCorpus) : 1;
  const revisedBaseTargetNeed = hasShortfall
    ? Math.max(1000, Math.floor((goal.baseTargetNeed * ratio) / 1000) * 1000)
    : goal.baseTargetNeed;
  const revisedInflatedTarget = hasShortfall ? projectedCorpusAtMaturity : requiredTargetCorpus;
  const targetReductionPercent =
    hasShortfall && goal.baseTargetNeed > 0
      ? Number((((goal.baseTargetNeed - revisedBaseTargetNeed) / goal.baseTargetNeed) * 100).toFixed(1))
      : 0;

  // Build Original vs Revised year-by-year comparison series
  const origMap = new Map(originalProjection.rows.map((r) => [r.year, r]));
  const revMap = new Map(revisedProjection.rows.map((r) => [r.year, r]));
  const allYears = Array.from(new Set([...origMap.keys(), ...revMap.keys()])).sort((a, b) => a - b);

  const comparisonSeries = allYears.map((y) => {
    const o = origMap.get(y);
    const r = revMap.get(y);
    return {
      year: y,
      originalCorpus: o?.projectedCorpus ?? 0,
      revisedCorpus: r?.actualOrAnchoredCorpus ?? 0,
      originalMonthlySip: o?.plannedMonthlySip ?? 0,
      revisedMonthlySip: r?.plannedMonthlySip ?? 0,
      targetEquityPercent: r?.targetEquityPercent ?? o?.targetEquityPercent ?? 0,
    };
  });

  const currentGlideEquityPercent = effectiveRow?.targetEquityPercent ?? 0;
  const currentGlideDebtPercent = effectiveRow?.targetDebtPercent ?? 100;
  const revisedEquityMonthlySip = Math.round((proposedBaseSip * currentGlideEquityPercent) / 100);
  const revisedDebtMonthlySip = Math.max(0, proposedBaseSip - revisedEquityMonthlySip);

  return {
    effectiveYear,
    financialYear,
    previousMonthlySip,
    proposedMonthlySip: proposedBaseSip,
    remainingInvestmentRequired,
    revisedMonthlySipRequired,
    projectedCorpusAtMaturity,
    originalProjectedCorpusAtMaturity: originalProjection.projectedCorpusAtTarget,
    requiredTargetCorpus,
    expectedShortfallOrSurplus,
    hasShortfall,
    requiredStepUpPercent,
    currentGlideEquityPercent,
    currentGlideDebtPercent,
    revisedEquityMonthlySip,
    revisedDebtMonthlySip,
    estimatedGoalAchievementYear: newTargetYear,
    timelineDelayYears: extensionYears,
    outcomes: {
      maintainGoalDate: {
        requiredFutureMonthlySip: revisedMonthlySipRequired,
        additionalMonthlySip: Math.max(0, revisedMonthlySipRequired - proposedBaseSip),
        requiredStepUpPercent,
        projectedCorpus: maintainProj.projectedCorpusAtTarget,
        targetYear: goal.targetYear,
      },
      extendGoalDate: {
        newTargetYear,
        extensionYears,
        monthlySip: proposedBaseSip,
        projectedCorpusAtNewDate: extendedProjected,
        requiredCorpusAtNewDate: extendedRequired,
      },
      adjustGoalTarget: {
        revisedBaseTargetNeed,
        revisedInflatedTarget,
        targetReductionPercent,
        monthlySip: proposedBaseSip,
        targetYear: goal.targetYear,
      },
    },
    comparisonSeries,
    revisedProjection,
    originalProjection,
  };
}

/**
 * Solves the exact forward monthly SIP required from today's live corpus
 * (e.g., after an advance lump sum deposit) so a goal still meets its
 * constant target corpus cleanly without altering the goal target.
 */
export function solveRequiredMonthlySipFromCurrentCorpus(params: {
  goal: GoalDoc;
  actualAnnualInflowsByYear: Record<number, number>;
  actualEquityValue: number;
  actualDebtValue: number;
  effectiveDate?: string;
  currentYear?: number;
}): {
  recommendedMonthlySip: number;
  currentPlannedMonthlySip: number;
  effectiveDate: string;
  projectedWithCurrentSip: GoalProjectionResult;
  projectedWithRecommendedSip: GoalProjectionResult;
} {
  const {
    goal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear = new Date().getFullYear(),
  } = params;

  const todayIso = `${String(currentYear).padStart(4, '0')}-${new Date().toISOString().slice(5, 10)}`;
  const rawDate = params.effectiveDate ?? todayIso;
  const effectiveDate =
    goal.startDate && rawDate < goal.startDate ? goal.startDate : rawDate;

  const projectedWithCurrentSip = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear,
  });

  const effectiveYear = Number(effectiveDate.slice(0, 4)) || currentYear;
  const activeRow =
    projectedWithCurrentSip.rows.find((r) => r.year === effectiveYear) ??
    projectedWithCurrentSip.rows.find((r) => r.year >= effectiveYear) ??
    projectedWithCurrentSip.rows[0];
  const currentPlannedMonthlySip =
    activeRow?.plannedMonthlySip ?? goal.sipControl?.currentMonthlySip ?? goal.initialMonthlySip;

  const evalForSip = (monthlySip: number): GoalProjectionResult => {
    const trialGoal = applySipModificationToGoal(goal, {
      action: 'MODIFY',
      newMonthlySip: monthlySip,
      effectiveDate,
      applyForwardYears: true,
    });
    return calculateGoalProjection({
      goal: trialGoal,
      actualAnnualInflowsByYear,
      actualEquityValue,
      actualDebtValue,
      currentYear,
    });
  };

  const meetsTarget = (res: GoalProjectionResult): boolean => {
    const eff = getEffectiveGoalCoverage(res);
    return eff.effectiveProjectedCorpus >= eff.targetCorpus && res.depletionYear === null;
  };

  let recommendedMonthlySip = currentPlannedMonthlySip;
  const zeroProj = evalForSip(0);
  if (meetsTarget(zeroProj)) {
    recommendedMonthlySip = 0;
  } else {
    let lo = 0;
    let hi = Math.max(
      25000,
      currentPlannedMonthlySip * 2,
      Math.ceil(projectedWithCurrentSip.requiredRetirementCorpus / 12)
    );
    while (!meetsTarget(evalForSip(hi)) && hi < 5e7) {
      hi *= 2;
    }
    for (let iter = 0; iter < 30; iter++) {
      const mid = (lo + hi) / 2;
      if (meetsTarget(evalForSip(mid))) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    recommendedMonthlySip = Math.ceil(hi);
  }

  return {
    recommendedMonthlySip,
    currentPlannedMonthlySip,
    effectiveDate,
    projectedWithCurrentSip,
    projectedWithRecommendedSip: evalForSip(recommendedMonthlySip),
  };
}

// =========================================================================
// DETERMINISTIC SIP SCHEDULE CALENDAR ENGINE (Handles MONTHLY / QUARTERLY / YEARLY)
// =========================================================================

/**
 * Generates all scheduled execution dates (YYYY-MM-DD) for a SipScheduleDoc
 * falling within [fromDate, toDate] inclusive, respecting startDate, endDate, frequency,
 * and skippedDates. Safe across leap years and application downtime catch-up.
 */
export function computeScheduleDatesInRange(
  schedule: Pick<
    SipScheduleDoc,
    'startDate' | 'endDate' | 'dayOfMonth' | 'frequency' | 'skippedDates'
  >,
  fromDate: string,
  toDate: string,
  includeSkipped = false
): string[] {
  const startParts = parseIsoDateParts(schedule.startDate);
  const endLimitParts = parseIsoDateParts(toDate);
  if (!startParts || !endLimitParts) return [];

  const effectiveEnd =
    schedule.endDate && schedule.endDate < toDate ? schedule.endDate : toDate;
  if (effectiveEnd < schedule.startDate || effectiveEnd < fromDate) return [];

  const stepMonths =
    schedule.frequency === 'YEARLY' ? 12 : schedule.frequency === 'QUARTERLY' ? 3 : 1;
  const skippedSet = new Set(schedule.skippedDates ?? []);

  const dates: string[] = [];
  let cursorYear = startParts.year;
  let cursorMonth = startParts.month;

  // Guard maximum iterations (up to 60 years of monthly schedules = 720 iterations)
  for (let i = 0; i < 800; i++) {
    const candidate = formatIsoDateParts(cursorYear, cursorMonth, schedule.dayOfMonth);
    if (candidate > effectiveEnd) break;
    if (candidate >= schedule.startDate && candidate >= fromDate) {
      if (includeSkipped || !skippedSet.has(candidate)) {
        dates.push(candidate);
      }
    }
    const nextMonthZero = cursorMonth - 1 + stepMonths;
    cursorYear += Math.floor(nextMonthZero / 12);
    cursorMonth = (nextMonthZero % 12) + 1;
  }

  return dates;
}

/**
 * Returns the next non-skipped scheduled SIP date strictly on or after `fromDate`.
 */
export function getNextScheduledSipDate(
  schedule: Pick<
    SipScheduleDoc,
    'startDate' | 'endDate' | 'dayOfMonth' | 'frequency' | 'skippedDates' | 'status'
  >,
  fromDate: string
): string | null {
  if (schedule.status !== 'ACTIVE') return null;
  const fromParts = parseIsoDateParts(fromDate);
  if (!fromParts) return null;
  const horizon = formatIsoDateParts(fromParts.year + 2, fromParts.month, fromParts.day);
  const dates = computeScheduleDatesInRange(schedule, fromDate, horizon, false);
  return dates[0] ?? null;
}

/**
 * Computes annualized commitment from any SIP frequency.
 */
export function getAnnualizedSipAmount(amount: number, frequency: SipScheduleDoc['frequency']): number {
  const safe = Math.max(0, Number(amount) || 0);
  if (frequency === 'YEARLY') return safe;
  if (frequency === 'QUARTERLY') return safe * 4;
  return safe * 12;
}

/**
 * Computes monthly equivalent commitment from any SIP frequency.
 */
export function getMonthlyEquivalentSipAmount(
  amount: number,
  frequency: SipScheduleDoc['frequency']
): number {
  return Math.round(getAnnualizedSipAmount(amount, frequency) / 12);
}

function isGenericScheduleLabel(text: string | undefined | null, goalName?: string): boolean {
  const t = (text ?? '').trim();
  if (!t) return true;
  const lower = t.toLowerCase();
  const gName = (goalName ?? '').trim().toLowerCase();
  if (
    gName &&
    (lower === `${gName} equity portfolio` ||
      lower === `${gName} debt portfolio` ||
      lower === `${gName} equity sip` ||
      lower === `${gName} debt sip` ||
      lower === `${gName} debt rebalance sip` ||
      lower === `${gName} equity rebalance sip`)
  ) {
    return true;
  }
  return /^(equity|debt)\s+(portfolio|sip|rebalance sip)$/i.test(t);
}

function canonicalizeFundName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(
      /\b(direct|regular|plan|growth|gr|option|idcw|dividend|payout|reinvestment|mutual fund|mf|fund|scheme)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function canonicalFundNamesMatch(a: string, b: string): boolean {
  const ca = canonicalizeFundName(a);
  const cb = canonicalizeFundName(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const shorter = ca.length <= cb.length ? ca : cb;
  const longer = ca.length <= cb.length ? cb : ca;
  if (shorter.length >= 10 && longer.startsWith(`${shorter} `)) {
    return true;
  }
  return false;
}

/**
 * Resolves the human-readable Mutual Fund / Scheme name for a SIP schedule or ledger entry,
 * stripping generic placeholder names like "<Goal> Equity Portfolio" and falling back to live
 * holdings matching the same goal, asset class & folio when available.
 */
export function resolveScheduleFundName(params: {
  goalName?: string;
  schemeName?: string | null;
  portfolioName?: string | null;
  folioNumber?: string | null;
  assetAllocation?: 'EQUITY' | 'DEBT';
  goalHoldings?: Array<
    Pick<ComputedHolding, 'goalId' | 'folioNumber' | 'schemeName' | 'status' | 'assetClass'>
  >;
  goalId?: string;
}): string {
  const scheme = (params.schemeName ?? '').trim();
  const portfolio = (params.portfolioName ?? '').trim();
  if (scheme && !isGenericScheduleLabel(scheme, params.goalName)) return scheme;
  if (portfolio && !isGenericScheduleLabel(portfolio, params.goalName)) return portfolio;

  const folio = (params.folioNumber ?? '').trim().toLowerCase();
  if (folio && folio !== 'auto-sip' && folio !== 'lumpsum' && params.goalHoldings) {
    const byFolioAndAsset = params.goalHoldings.filter(
      (h) =>
        h.status === 'ACTIVE' &&
        (!params.goalId || h.goalId === params.goalId) &&
        h.folioNumber.toLowerCase() === folio &&
        (!params.assetAllocation || h.assetClass === params.assetAllocation)
    );
    if (byFolioAndAsset.length === 1 && byFolioAndAsset[0].schemeName) {
      return byFolioAndAsset[0].schemeName;
    }
    const anyAsset = params.goalHoldings.filter(
      (h) =>
        h.status === 'ACTIVE' &&
        (!params.goalId || h.goalId === params.goalId) &&
        h.folioNumber.toLowerCase() === folio
    );
    if (anyAsset.length === 1 && anyAsset[0].schemeName) {
      return anyAsset[0].schemeName;
    }
  }

  return scheme || portfolio || 'SIP Fund';
}

function distributeMonthlyTargetAcrossSchedules(
  schedules: Array<{ scheduleId: string; currentMonthly: number }>,
  targetTotalMonthly: number
): Map<string, number> {
  const result = new Map<string, number>();
  if (schedules.length === 0) return result;
  const safeTarget = Math.max(0, Math.round(targetTotalMonthly));
  if (safeTarget === 0) {
    for (const s of schedules) result.set(s.scheduleId, 0);
    return result;
  }

  const currentTotal = schedules.reduce((sum, s) => sum + s.currentMonthly, 0);
  if (currentTotal <= 0) {
    const perSched = Math.floor(safeTarget / schedules.length);
    let rem = safeTarget - perSched * schedules.length;
    for (const s of schedules) {
      const add = rem > 0 ? 1 : 0;
      if (rem > 0) rem -= 1;
      result.set(s.scheduleId, perSched + add);
    }
    return result;
  }

  let runningAllocated = 0;
  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i];
    if (i === schedules.length - 1) {
      result.set(s.scheduleId, Math.max(0, safeTarget - runningAllocated));
    } else {
      const share = Math.round((safeTarget * s.currentMonthly) / currentTotal);
      const bounded = Math.min(share, safeTarget - runningAllocated);
      result.set(s.scheduleId, bounded);
      runningAllocated += bounded;
    }
  }
  return result;
}

const PLACEHOLDER_SCHEDULE_FOLIOS = new Set([
  'auto-sip',
  'lumpsum',
  'ppf',
  'epf',
  'fd',
  'rd',
  'rebalance-sip',
]);

function pickBestHoldingForSchedule(
  schedule: {
    displayFundName?: string;
    schemeName: string;
    portfolioName: string;
    folioNumber: string;
    assetAllocation: 'EQUITY' | 'DEBT';
  },
  goalName: string,
  goalHoldings: ComputedHolding[]
): ComputedHolding | null {
  if (goalHoldings.length === 0) return null;
  const candidates = [schedule.displayFundName, schedule.schemeName, schedule.portfolioName]
    .map((c) => (c ?? '').trim())
    .filter((c) => Boolean(c) && !isGenericScheduleLabel(c, goalName));
  const srFolio = schedule.folioNumber.trim().toLowerCase();
  const hasSpecificFolio = Boolean(srFolio) && !PLACEHOLDER_SCHEDULE_FOLIOS.has(srFolio);
  const matchesFolio = (h: ComputedHolding) =>
    hasSpecificFolio && h.folioNumber.trim().toLowerCase() === srFolio;

  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    const exactSameAsset = goalHoldings.filter(
      (h) => h.schemeName.trim().toLowerCase() === lower && h.assetClass === schedule.assetAllocation
    );
    if (exactSameAsset.length > 0) {
      return exactSameAsset.find(matchesFolio) ?? exactSameAsset[0];
    }
  }

  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    const exactAny = goalHoldings.filter((h) => h.schemeName.trim().toLowerCase() === lower);
    if (exactAny.length > 0) {
      return exactAny.find(matchesFolio) ?? exactAny[0];
    }
  }

  for (const cand of candidates) {
    const canonicalSameAsset = goalHoldings.filter(
      (h) =>
        h.assetClass === schedule.assetAllocation && canonicalFundNamesMatch(h.schemeName, cand)
    );
    if (canonicalSameAsset.length > 0) {
      return canonicalSameAsset.find(matchesFolio) ?? canonicalSameAsset[0];
    }
  }

  if (candidates.length === 0 && hasSpecificFolio) {
    const byFolioAndAsset = goalHoldings.filter(
      (h) => matchesFolio(h) && h.assetClass === schedule.assetAllocation
    );
    if (byFolioAndAsset.length > 0) {
      return byFolioAndAsset[0];
    }
  }

  return null;
}

/**
 * Analyzes automated SIP schedules for a goal against its current Equity/Debt rebalancing
 * target, computes exact monthly Eq/Debt adjustments to rebalance over the current year,
 * and breaks down fund holdings vs SIP allocations.
 */
export function analyzeGoalSipAlignment(params: {
  goal: GoalDoc;
  projection: GoalProjectionResult;
  sipSchedules: SipScheduleDoc[];
  holdings: ComputedHolding[];
  currentDate?: Date;
}): GoalSipAlignmentAnalysis {
  const { goal, projection, sipSchedules, holdings, currentDate = new Date() } = params;
  const reb = projection.rebalancing;
  const currentCalendarYear = currentDate.getFullYear();
  const currentCalendarMonth = currentDate.getMonth() + 1;

  const goalHoldings = holdings
    .filter((h) => h.goalId === goal._id && h.status === 'ACTIVE')
    .sort((a, b) => b.currentValue - a.currentValue);

  const actualEquityHeld = goalHoldings
    .filter((h) => h.assetClass === 'EQUITY')
    .reduce((sum, h) => sum + h.currentValue, 0);
  const actualDebtHeld = goalHoldings
    .filter((h) => h.assetClass === 'DEBT')
    .reduce((sum, h) => sum + h.currentValue, 0);
  const holdingsTotal = actualEquityHeld + actualDebtHeld;

  const effectiveTotalHeld = holdingsTotal > 0 ? holdingsTotal : reb.actualCorpus;
  const effectiveEqHeld = holdingsTotal > 0 ? actualEquityHeld : reb.actualEquityValue;
  const effectiveDtHeld = holdingsTotal > 0 ? actualDebtHeld : reb.actualDebtValue;
  const effectiveEqPct =
    effectiveTotalHeld > 0
      ? Number(((effectiveEqHeld / effectiveTotalHeld) * 100).toFixed(1))
      : 0;
  const effectiveDtPct =
    effectiveTotalHeld > 0 ? Number((100 - effectiveEqPct).toFixed(1)) : 0;

  const goalSchedulesAll = sipSchedules.filter(
    (s) => s.goalId === goal._id && s.status !== 'CANCELLED' && s.status !== 'COMPLETED'
  );
  const activeSchedules = goalSchedulesAll.filter((s) => s.status === 'ACTIVE');
  const pausedSchedules = goalSchedulesAll.filter((s) => s.status === 'PAUSED');

  const rawRows = activeSchedules.map((s) => {
    const monthlyEq = getMonthlyEquivalentSipAmount(s.amount, s.frequency);
    const displayFundName = resolveScheduleFundName({
      goalName: goal.name,
      schemeName: s.schemeName,
      portfolioName: s.portfolioName,
      folioNumber: s.folioNumber,
      assetAllocation: s.assetAllocation,
      goalHoldings,
      goalId: goal._id,
    });
    return { schedule: s, monthlyEq, displayFundName };
  });

  const scheduledMonthlyTotal = rawRows.reduce((sum, r) => sum + r.monthlyEq, 0);
  const scheduledEquityMonthly = rawRows
    .filter((r) => r.schedule.assetAllocation === 'EQUITY')
    .reduce((sum, r) => sum + r.monthlyEq, 0);
  const scheduledDebtMonthly = rawRows
    .filter((r) => r.schedule.assetAllocation === 'DEBT')
    .reduce((sum, r) => sum + r.monthlyEq, 0);

  const scheduledEquityPercent =
    scheduledMonthlyTotal > 0
      ? Number(((scheduledEquityMonthly / scheduledMonthlyTotal) * 100).toFixed(1))
      : 0;
  const scheduledDebtPercent =
    scheduledMonthlyTotal > 0 ? Number((100 - scheduledEquityPercent).toFixed(1)) : 0;

  const analysisYear = reb.year;
  const rawRemainingMonths =
    analysisYear > currentCalendarYear ? 12 : Math.max(1, 13 - currentCalendarMonth);
  const useFullYearPace = analysisYear === currentCalendarYear && rawRemainingMonths < 3;
  const rebalanceHorizonMonths = useFullYearPace ? 12 : rawRemainingMonths;
  const horizonLabel =
    analysisYear > currentCalendarYear
      ? `12M (${analysisYear} PLAN YEAR)`
      : useFullYearPace
        ? '12M ANNUAL REBALANCE PACE'
        : `NEXT ${rebalanceHorizonMonths}M IN ${analysisYear}`;

  const sipBasisTotal = scheduledMonthlyTotal > 0 ? scheduledMonthlyTotal : reb.plannedMonthlySip;
  const targetEqPct = reb.targetEquityPercent;
  const targetDtPct = reb.targetDebtPercent;

  // Solve Eq/Debt monthly SIP split so portfolio converges toward target mix over rebalanceHorizonMonths
  let recommendedEquityMonthly = Math.round((sipBasisTotal * targetEqPct) / 100);
  let recommendedDebtMonthly = Math.max(0, sipBasisTotal - recommendedEquityMonthly);

  if (sipBasisTotal > 0 && effectiveTotalHeld > 0) {
    const projectedHorizonCorpus = effectiveTotalHeld + sipBasisTotal * rebalanceHorizonMonths;
    const desiredHorizonEq = projectedHorizonCorpus * (targetEqPct / 100);
    const neededEqInflow = desiredHorizonEq - effectiveEqHeld;
    recommendedEquityMonthly = Math.max(
      0,
      Math.min(sipBasisTotal, Math.round(neededEqInflow / rebalanceHorizonMonths))
    );
    recommendedDebtMonthly = Math.max(0, sipBasisTotal - recommendedEquityMonthly);
  }

  const recommendedEquityPercent =
    sipBasisTotal > 0
      ? Number(((recommendedEquityMonthly / sipBasisTotal) * 100).toFixed(1))
      : targetEqPct;
  const recommendedDebtPercent = Number((100 - recommendedEquityPercent).toFixed(1));

  const equityDeltaMonthly = recommendedEquityMonthly - scheduledEquityMonthly;
  const debtDeltaMonthly = recommendedDebtMonthly - scheduledDebtMonthly;
  const sipVsPlannedGapMonthly = scheduledMonthlyTotal - reb.plannedMonthlySip;

  const calcHorizonMix = (eqMonthly: number, totalMonthly: number) => {
    const totalEnd = effectiveTotalHeld + totalMonthly * rebalanceHorizonMonths;
    if (totalEnd <= 0) {
      return { equityPercent: targetEqPct, debtPercent: targetDtPct, driftPercent: 0 };
    }
    const eqEnd = effectiveEqHeld + eqMonthly * rebalanceHorizonMonths;
    const eqPct = Number(((eqEnd / totalEnd) * 100).toFixed(1));
    const dtPct = Number((100 - eqPct).toFixed(1));
    const drift = Number(Math.abs(eqPct - targetEqPct).toFixed(1));
    return { equityPercent: eqPct, debtPercent: dtPct, driftPercent: drift };
  };

  const projectedYearEndWithCurrentSip = calcHorizonMix(
    scheduledEquityMonthly,
    scheduledMonthlyTotal
  );
  const projectedYearEndWithAdjustedSip = calcHorizonMix(recommendedEquityMonthly, sipBasisTotal);

  const hasEqSchedule = rawRows.some((r) => r.schedule.assetAllocation === 'EQUITY');
  const hasDtSchedule = rawRows.some((r) => r.schedule.assetAllocation === 'DEBT');
  let missingAssetLeg: 'EQUITY' | 'DEBT' | null = null;
  if (activeSchedules.length > 0) {
    if (recommendedEquityMonthly > 0 && !hasEqSchedule) missingAssetLeg = 'EQUITY';
    else if (recommendedDebtMonthly > 0 && !hasDtSchedule) missingAssetLeg = 'DEBT';
  }

  const eqSuggestions = distributeMonthlyTargetAcrossSchedules(
    rawRows
      .filter((r) => r.schedule.assetAllocation === 'EQUITY')
      .map((r) => ({ scheduleId: r.schedule._id, currentMonthly: r.monthlyEq })),
    recommendedEquityMonthly
  );
  const dtSuggestions = distributeMonthlyTargetAcrossSchedules(
    rawRows
      .filter((r) => r.schedule.assetAllocation === 'DEBT')
      .map((r) => ({ scheduleId: r.schedule._id, currentMonthly: r.monthlyEq })),
    recommendedDebtMonthly
  );

  const scheduleRows: GoalSipScheduleBreakdownRow[] = rawRows.map((r) => {
    const s = r.schedule;
    const suggested =
      (s.assetAllocation === 'EQUITY'
        ? eqSuggestions.get(s._id)
        : dtSuggestions.get(s._id)) ?? r.monthlyEq;
    return {
      scheduleId: s._id,
      displayFundName: r.displayFundName,
      portfolioName: s.portfolioName,
      schemeName: s.schemeName,
      folioNumber: s.folioNumber,
      assetAllocation: s.assetAllocation,
      fundType: s.fundType,
      frequency: s.frequency,
      rawAmount: s.amount,
      monthlyEquivalentAmount: r.monthlyEq,
      shareOfTotalSipPercent:
        scheduledMonthlyTotal > 0
          ? Number(((r.monthlyEq / scheduledMonthlyTotal) * 100).toFixed(1))
          : 0,
      suggestedMonthlyAmount: suggested,
      deltaMonthlyAmount: suggested - r.monthlyEq,
      status: s.status,
      dayOfMonth: s.dayOfMonth,
      startDate: s.startDate,
      endDate: s.endDate ?? null,
    };
  });

  // Assign each active automated SIP schedule strictly 1:1 to its matching fund holding
  // (never stealing another fund's SIP merely because multiple funds share the same AMC folio)
  const sipByHoldingKey = new Map<string, number>();
  const matchedScheduleIds = new Set<string>();

  for (const sr of scheduleRows) {
    const matchedHolding = pickBestHoldingForSchedule(sr, goal.name, goalHoldings);
    if (matchedHolding) {
      matchedScheduleIds.add(sr.scheduleId);
      sipByHoldingKey.set(
        matchedHolding.key,
        (sipByHoldingKey.get(matchedHolding.key) ?? 0) + sr.monthlyEquivalentAmount
      );
    }
  }

  const fundHoldings: GoalFundHoldingBreakdownRow[] = goalHoldings.map((h) => {
    const monthlySipAmount = sipByHoldingKey.get(h.key) ?? 0;
    return {
      key: h.key,
      schemeName: h.schemeName,
      fundHouse: h.fundHouse,
      folioNumber: h.folioNumber,
      category: h.category,
      assetClass: h.assetClass,
      currentValue: Math.round(h.currentValue),
      netInvested: Math.round(h.netInvested),
      unrealizedGains: Math.round(h.unrealizedGains),
      holdingSharePercent:
        holdingsTotal > 0 ? Number(((h.currentValue / holdingsTotal) * 100).toFixed(1)) : 0,
      monthlySipAmount,
      sipSharePercent:
        scheduledMonthlyTotal > 0
          ? Number(((monthlySipAmount / scheduledMonthlyTotal) * 100).toFixed(1))
          : 0,
    };
  });

  // Include active SIP schedules that do not yet have settled unit holdings
  for (const sr of scheduleRows) {
    if (matchedScheduleIds.has(sr.scheduleId)) continue;
    fundHoldings.push({
      key: `sip-only-${sr.scheduleId}`,
      schemeName: sr.displayFundName,
      fundHouse: 'Scheduled SIP',
      folioNumber: sr.folioNumber,
      category: sr.assetAllocation === 'EQUITY' ? 'Equity SIP' : 'Debt SIP',
      assetClass: sr.assetAllocation,
      currentValue: 0,
      netInvested: 0,
      unrealizedGains: 0,
      holdingSharePercent: 0,
      monthlySipAmount: sr.monthlyEquivalentAmount,
      sipSharePercent: sr.shareOfTotalSipPercent,
    });
  }

  let alignmentStatus: GoalSipAlignmentAnalysis['alignmentStatus'] = 'ALIGNED';
  let alignmentHeadline = `Automated SIP split (${scheduledEquityPercent.toFixed(0)}% Eq / ${scheduledDebtPercent.toFixed(0)}% Debt) aligns with ${analysisYear} target (${targetEqPct}% / ${targetDtPct}%).`;
  let adjustmentActionSummary = 'No SIP split adjustment needed right now.';

  if (activeSchedules.length === 0) {
    alignmentStatus = 'NO_SCHEDULES';
    if (goal.type === 'CUSTOM' && goal.isCompletedSavings && reb.plannedMonthlySip === 0) {
      alignmentHeadline =
        'Completed existing savings goal (₹0/mo SIP) — tracking saved Equity & Debt corpus with no monthly SIPs.';
      adjustmentActionSummary =
        'No recurring monthly SIP needed. Review Equity/Debt mix or add optional lump sums anytime.';
    } else {
      alignmentHeadline =
        reb.plannedMonthlySip > 0
          ? `No active automated SIP schedules yet — Goal plan calls for ₹${reb.plannedMonthlySip.toLocaleString('en-IN')}/mo (${recommendedEquityPercent.toFixed(0)}% Eq / ${recommendedDebtPercent.toFixed(0)}% Debt).`
          : 'No active automated SIP schedules configured for this goal.';
      adjustmentActionSummary =
        reb.plannedMonthlySip > 0
          ? `Start automated SIPs: ₹${recommendedEquityMonthly.toLocaleString('en-IN')}/mo Equity + ₹${recommendedDebtMonthly.toLocaleString('en-IN')}/mo Debt to hit ${targetEqPct}/${targetDtPct} over ${rebalanceHorizonMonths}M.`
          : 'Configure an automated SIP schedule when inflows are planned.';
    }
  } else {
    const driftThreshold = reb.driftThreshold ?? 5;
    const splitDiff = Math.abs(scheduledEquityPercent - recommendedEquityPercent);
    const amountDiff = Math.abs(equityDeltaMonthly);

    if (
      amountDiff >= 500 ||
      splitDiff >= 5 ||
      projectedYearEndWithCurrentSip.driftPercent >= driftThreshold
    ) {
      alignmentStatus = 'NEEDS_ADJUSTMENT';
      if (effectiveTotalHeld > 0 && reb.driftPercent >= driftThreshold) {
        alignmentHeadline = `Portfolio drifted ${reb.driftPercent.toFixed(1)}% (${effectiveEqPct.toFixed(0)}% Eq vs ${targetEqPct}% target), and current SIP split (${scheduledEquityPercent.toFixed(0)}% / ${scheduledDebtPercent.toFixed(0)}%) needs tilting.`;
      } else {
        alignmentHeadline = `Current SIP split (${scheduledEquityPercent.toFixed(0)}% Eq / ${scheduledDebtPercent.toFixed(0)}% Debt) differs from ${recommendedEquityPercent.toFixed(0)}% Eq / ${recommendedDebtPercent.toFixed(0)}% Debt needed over ${rebalanceHorizonMonths}M.`;
      }

      const eqAction =
        equityDeltaMonthly < 0
          ? `Reduce Equity SIP by ₹${Math.abs(equityDeltaMonthly).toLocaleString('en-IN')}/mo`
          : equityDeltaMonthly > 0
            ? `Increase Equity SIP by ₹${equityDeltaMonthly.toLocaleString('en-IN')}/mo`
            : 'Keep Equity SIP unchanged';
      const dtAction =
        debtDeltaMonthly > 0
          ? `Increase Debt SIP by ₹${debtDeltaMonthly.toLocaleString('en-IN')}/mo`
          : debtDeltaMonthly < 0
            ? `Reduce Debt SIP by ₹${Math.abs(debtDeltaMonthly).toLocaleString('en-IN')}/mo`
            : 'Keep Debt SIP unchanged';

      adjustmentActionSummary = `${eqAction} & ${dtAction} → ${recommendedEquityPercent.toFixed(0)}% Eq / ${recommendedDebtPercent.toFixed(0)}% Debt (${projectedYearEndWithCurrentSip.driftPercent.toFixed(1)}% → ${projectedYearEndWithAdjustedSip.driftPercent.toFixed(1)}% drift).`;
    } else if (projectedYearEndWithCurrentSip.driftPercent < driftThreshold) {
      alignmentHeadline = `Automated SIP split (${scheduledEquityPercent.toFixed(0)}% Eq / ${scheduledDebtPercent.toFixed(0)}% Debt) keeps year-end allocation within ${projectedYearEndWithCurrentSip.driftPercent.toFixed(1)}% of ${targetEqPct}% / ${targetDtPct}% target.`;
    }
  }

  return {
    analysisYear,
    rebalanceHorizonMonths,
    horizonLabel,
    activeScheduleCount: activeSchedules.length,
    pausedScheduleCount: pausedSchedules.length,
    goalPlannedMonthlySip: reb.plannedMonthlySip,
    scheduledMonthlyTotal,
    scheduledEquityMonthly,
    scheduledDebtMonthly,
    scheduledEquityPercent,
    scheduledDebtPercent,
    sipVsPlannedGapMonthly,
    actualCorpusHeld: Math.round(effectiveTotalHeld),
    actualEquityHeld: Math.round(effectiveEqHeld),
    actualDebtHeld: Math.round(effectiveDtHeld),
    actualEquityPercent: effectiveEqPct,
    actualDebtPercent: effectiveDtPct,
    targetEquityPercent: targetEqPct,
    targetDebtPercent: targetDtPct,
    recommendedEquityMonthly,
    recommendedDebtMonthly,
    recommendedEquityPercent,
    recommendedDebtPercent,
    equityDeltaMonthly,
    debtDeltaMonthly,
    projectedYearEndWithCurrentSip,
    projectedYearEndWithAdjustedSip,
    alignmentStatus,
    alignmentHeadline,
    adjustmentActionSummary,
    missingAssetLeg,
    scheduleRows,
    fundHoldings,
  };
}

/**
 * Resolves the actual monthly SIP for the goal's active current year alone
 * (without leaking into future projection years or mixing lump-sum purchases).
 */
export function resolveCurrentYearActualSip(params: {
  goal: Pick<GoalDoc, '_id'>;
  rows: GoalProjectionRow[];
  sipSchedules: SipScheduleDoc[];
  periodBreakdown: GoalPeriodBreakdown;
  currentDate?: Date;
}): CurrentYearActualSipResolution {
  const { goal, rows, sipSchedules, periodBreakdown, currentDate = new Date() } = params;
  const currentCalendarYear = currentDate.getFullYear();
  const todayIso = `${currentCalendarYear}-${String(currentDate.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(currentDate.getDate()).padStart(2, '0')}`;

  const matchedRow =
    rows.find((r) =>
      r.periodStartDate && r.periodEndDate
        ? todayIso >= r.periodStartDate && todayIso <= r.periodEndDate
        : r.year === currentCalendarYear
    ) ??
    rows.find((r) =>
      r.periodStartDate ? r.periodStartDate >= todayIso : r.year >= currentCalendarYear
    );

  const currentYearRow =
    matchedRow && (matchedRow.isCurrentYear || matchedRow.year >= currentCalendarYear)
      ? matchedRow
      : undefined;

  if (!currentYearRow) {
    return {
      currentYearRowYear: null,
      fetchedCurrentYearMonthlySip: 0,
      scheduledCurrentYearMonthlySip: 0,
      executedSipMonthly: 0,
    };
  }

  const periodStart =
    currentYearRow.periodStartDate ?? `${String(currentYearRow.year).padStart(4, '0')}-01-01`;
  const periodEnd =
    currentYearRow.periodEndDate ?? `${String(currentYearRow.year).padStart(4, '0')}-12-31`;

  const scheduledCurrentYearMonthlySip = Math.round(
    sipSchedules
      .filter((s) => {
        if (s.goalId !== goal._id || s.status !== 'ACTIVE') return false;
        const startsOk = !s.startDate || s.startDate.slice(0, 10) <= periodEnd;
        const endsOk = !s.endDate || s.endDate.slice(0, 10) >= periodStart;
        return startsOk && endsOk;
      })
      .reduce((sum, s) => sum + getMonthlyEquivalentSipAmount(s.amount, s.frequency), 0)
  );

  const sipTotal = periodBreakdown.sipOnlyInflowsByYear[currentYearRow.year] ?? 0;
  const sipMonths = periodBreakdown.sipMonthsCountByYear[currentYearRow.year] ?? 0;
  const executedSipMonthly = sipMonths > 0 ? Math.round(sipTotal / sipMonths) : 0;

  const fetchedCurrentYearMonthlySip =
    scheduledCurrentYearMonthlySip > 0 ? scheduledCurrentYearMonthlySip : executedSipMonthly;

  return {
    currentYearRowYear: currentYearRow.year,
    fetchedCurrentYearMonthlySip,
    scheduledCurrentYearMonthlySip,
    executedSipMonthly,
  };
}

/**
 * Computes annualized XIRR (%) via bounded bisection when span >= 180 days.
 * Returns null if insufficient duration or non-convergent.
 */
export function computeAnnualizedXirr(
  cashflows: Array<{ date: string; amount: number }>
): number | null {
  if (cashflows.length < 2) return null;
  const parsed = cashflows
    .map((cf) => ({
      time: Date.parse(`${cf.date.slice(0, 10)}T00:00:00Z`),
      amount: cf.amount,
    }))
    .filter((cf) => Number.isFinite(cf.time) && cf.amount !== 0)
    .sort((a, b) => a.time - b.time);

  if (parsed.length < 2) return null;
  const hasNeg = parsed.some((p) => p.amount < 0);
  const hasPos = parsed.some((p) => p.amount > 0);
  if (!hasNeg || !hasPos) return null;

  const t0 = parsed[0].time;
  const tLast = parsed[parsed.length - 1].time;
  const spanDays = (tLast - t0) / 86400000;
  if (spanDays < 180) return null;

  const npvAt = (rate: number): number => {
    let sum = 0;
    for (const cf of parsed) {
      const yrs = (cf.time - t0) / (365 * 86400000);
      sum += cf.amount / Math.pow(1 + rate, yrs);
    }
    return sum;
  };

  let lo = -0.95;
  let hi = 2.0;
  let fLo = npvAt(lo);
  let fHi = npvAt(hi);
  if (fLo * fHi > 0) return null;

  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npvAt(mid);
    if (Math.abs(fMid) < 1e-4) {
      lo = mid;
      hi = mid;
      break;
    }
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  const rate = (lo + hi) / 2;
  return Number((rate * 100).toFixed(2));
}

/**
 * Evaluates each active holding in a goal against the user-provided Equity and Debt benchmark
 * return for the chosen checkYear.
 */
export function evaluateGoalFundsForYear(params: {
  goal: Pick<GoalDoc, '_id' | 'name'>;
  holdings: ComputedHolding[];
  investments: InvestmentDoc[];
  redemptions: RedemptionDoc[];
  snapshots: PortfolioSnapshotDoc[];
  sipSchedules: SipScheduleDoc[];
  checkYear: number;
  equityBenchmarkPercent: number;
  debtBenchmarkPercent: number;
  fundReturnOverrides?: Record<string, number | null> | null;
  currentDate?: Date;
}): GoalCheckFundEvaluation[] {
  const {
    goal,
    holdings,
    investments,
    redemptions,
    snapshots,
    sipSchedules,
    checkYear,
    equityBenchmarkPercent,
    debtBenchmarkPercent,
    fundReturnOverrides,
    currentDate = new Date(),
  } = params;

  const currentCalendarYear = currentDate.getFullYear();
  const todayIso = currentDate.toISOString().slice(0, 10);
  const checkYearStart = `${checkYear}-01-01`;
  const checkYearEnd = `${checkYear}-12-31`;

  const goalHoldings = holdings
    .filter((h) => h.goalId === goal._id && h.status === 'ACTIVE')
    .sort((a, b) => b.currentValue - a.currentValue);

  const activeSchedules = sipSchedules.filter(
    (s) => s.goalId === goal._id && s.status === 'ACTIVE'
  );
  const scheduleByHoldingKey = new Map<string, { scheduleId: string; monthlyAmount: number }>();
  for (const s of activeSchedules) {
    const displayFundName = resolveScheduleFundName({
      goalName: goal.name,
      schemeName: s.schemeName,
      portfolioName: s.portfolioName,
      folioNumber: s.folioNumber,
      assetAllocation: s.assetAllocation,
      goalHoldings,
      goalId: goal._id,
    });
    const matched = pickBestHoldingForSchedule(
      {
        displayFundName,
        schemeName: s.schemeName,
        portfolioName: s.portfolioName,
        folioNumber: s.folioNumber,
        assetAllocation: s.assetAllocation,
      },
      goal.name,
      goalHoldings
    );
    if (matched) {
      const existing = scheduleByHoldingKey.get(matched.key);
      const monthly = getMonthlyEquivalentSipAmount(s.amount, s.frequency);
      scheduleByHoldingKey.set(matched.key, {
        scheduleId: existing?.scheduleId ?? s._id,
        monthlyAmount: (existing?.monthlyAmount ?? 0) + monthly,
      });
    }
  }

  const prevSnap = snapshots.find((s) => s.year === checkYear - 1);
  const currSnap = snapshots.find((s) => s.year === checkYear);

  return goalHoldings.map((h) => {
    const holdingInflows = investments.filter(
      (inv) =>
        isExecutedInvestment(inv) &&
        makeHoldingKey(inv.goalId, inv.schemeName, inv.folioNumber) === h.key
    );
    const holdingOutflows = redemptions.filter(
      (red) => makeHoldingKey(red.goalId, red.schemeName, red.folioNumber) === h.key
    );

    const prevSnapHolding = prevSnap?.holdings.find(
      (sh) =>
        sh.goalId === goal._id && canonicalFundNamesMatch(sh.schemeName, h.schemeName)
    );
    const currSnapHolding = currSnap?.holdings.find(
      (sh) =>
        sh.goalId === goal._id && canonicalFundNamesMatch(sh.schemeName, h.schemeName)
    );

    let computedReturnPercent = h.returnPercent;
    let returnMethod: FundReturnMethod = 'FIFO_GAIN';

    const endValuation =
      currSnapHolding?.currentValue ??
      (checkYear >= currentCalendarYear ? h.currentValue : null);

    if (prevSnapHolding && prevSnapHolding.currentValue > 0 && endValuation !== null) {
      const v0 = prevSnapHolding.currentValue;
      const v1 = endValuation;
      let netCf = 0;
      let weightedCf = 0;
      const yearStartMs = Date.parse(`${checkYearStart}T00:00:00Z`);
      const yearSpanDays = 365;
      for (const inv of holdingInflows) {
        const d = inv.date.slice(0, 10);
        if (d < checkYearStart || d > checkYearEnd) continue;
        const amt = Math.max(0, Number(inv.amount) || 0);
        const dayOffset = Math.max(0, (Date.parse(`${d}T00:00:00Z`) - yearStartMs) / 86400000);
        const w = Math.max(0, Math.min(1, 1 - dayOffset / yearSpanDays));
        netCf += amt;
        weightedCf += amt * w;
      }
      for (const red of holdingOutflows) {
        const d = red.date.slice(0, 10);
        if (d < checkYearStart || d > checkYearEnd) continue;
        const amt = -Math.max(0, Number(red.amount) || 0);
        const dayOffset = Math.max(0, (Date.parse(`${d}T00:00:00Z`) - yearStartMs) / 86400000);
        const w = Math.max(0, Math.min(1, 1 - dayOffset / yearSpanDays));
        netCf += amt;
        weightedCf += amt * w;
      }
      const denom = v0 + weightedCf;
      if (denom > 100) {
        computedReturnPercent = Number((((v1 - v0 - netCf) / denom) * 100).toFixed(2));
        returnMethod = '1Y_DIETZ';
      }
    } else if (endValuation !== null) {
      const cashflows: Array<{ date: string; amount: number }> = [
        ...holdingInflows.map((inv) => ({
          date: inv.date.slice(0, 10),
          amount: -Math.max(0, Number(inv.amount) || 0),
        })),
        ...holdingOutflows.map((red) => ({
          date: red.date.slice(0, 10),
          amount: Math.max(0, Number(red.amount) || 0),
        })),
        {
          date: currSnap?.snapshotDate ?? (todayIso > checkYearEnd ? checkYearEnd : todayIso),
          amount: endValuation,
        },
      ];
      const xirr = computeAnnualizedXirr(cashflows);
      if (xirr !== null) {
        computedReturnPercent = xirr;
        returnMethod = 'ANNUALIZED_XIRR';
      }
    }

    const overrideVal =
      fundReturnOverrides?.[h.key] ?? fundReturnOverrides?.[h.schemeName] ?? null;
    const hasOverride =
      overrideVal !== null && overrideVal !== undefined && Number.isFinite(Number(overrideVal));
    const effectiveReturnPercent = hasOverride
      ? Number(Number(overrideVal).toFixed(2))
      : computedReturnPercent;
    if (hasOverride) {
      returnMethod = 'USER_INPUT';
    }

    const benchmarkPercent = Number(
      (h.assetClass === 'EQUITY' ? equityBenchmarkPercent : debtBenchmarkPercent).toFixed(2)
    );
    const alphaPercent = Number((effectiveReturnPercent - benchmarkPercent).toFixed(2));
    const scheduleInfo = scheduleByHoldingKey.get(h.key);

    let verdict: FundBenchmarkVerdict = 'NO_DATA';
    let recommendation = 'No valuation data yet for this year.';

    if (h.currentValue > 0 || h.netInvested > 0 || hasOverride) {
      if (alphaPercent >= 0) {
        verdict = 'BEAT';
        recommendation = 'Beating benchmark — keep SIP & stay invested';
      } else if (alphaPercent >= -1.5) {
        verdict = 'INLINE';
        recommendation = 'Close to benchmark — monitor next check';
      } else {
        verdict = 'LAGGED';
        recommendation =
          scheduleInfo && scheduleInfo.monthlyAmount > 0
            ? 'Underperformed benchmark — redirect next-year SIP & review exit load'
            : 'Underperformed benchmark — review performance before adding fresh inflows';
      }
    }

    return {
      holdingKey: h.key,
      schemeName: h.schemeName,
      fundHouse: h.fundHouse,
      folioNumber: h.folioNumber,
      assetClass: h.assetClass,
      fundType: h.fundType,
      category: h.category,
      netInvested: h.netInvested,
      currentValue: h.currentValue,
      totalGains: h.totalGains,
      fifoReturnPercent: h.returnPercent,
      computedReturnPercent,
      effectiveReturnPercent,
      returnMethod,
      benchmarkPercent,
      alphaPercent,
      verdict,
      activeSipScheduleId: scheduleInfo?.scheduleId ?? null,
      automatedMonthlySip: scheduleInfo?.monthlyAmount ?? 0,
      recommendation,
    };
  });
}

/**
 * Evaluates a goal for a selected checkYear against its Yearly Plan and computes
 * an actionable one-step next-year (checkYear + 1) SIP & Eq/Debt fix.
 */
export function buildGoalYearlyCheckSummary(params: {
  goal: GoalDoc;
  holdings: ComputedHolding[];
  investments: InvestmentDoc[];
  redemptions: RedemptionDoc[];
  snapshots: PortfolioSnapshotDoc[];
  sipSchedules: SipScheduleDoc[];
  checkYear: number;
  equityBenchmarkPercent?: number;
  debtBenchmarkPercent?: number;
  fundReturnOverrides?: Record<string, number | null> | null;
  currentDate?: Date;
}): GoalYearlyCheckResult {
  const {
    goal,
    holdings,
    investments,
    redemptions,
    snapshots,
    sipSchedules,
    checkYear,
    fundReturnOverrides,
    currentDate = new Date(),
  } = params;

  const currentCalendarYear = currentDate.getFullYear();
  const goalHoldings = holdings.filter((h) => h.goalId === goal._id && h.status === 'ACTIVE');
  const liveEquity = Math.round(
    goalHoldings.filter((h) => h.assetClass === 'EQUITY').reduce((s, h) => s + h.currentValue, 0)
  );
  const liveDebt = Math.round(
    goalHoldings.filter((h) => h.assetClass === 'DEBT').reduce((s, h) => s + h.currentValue, 0)
  );

  const breakdown = aggregateGoalPeriodBreakdown(goal, investments, goal._id);
  const projection = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: breakdown.totalInflowsByYear,
    actualEquityValue: liveEquity,
    actualDebtValue: liveDebt,
    currentYear: currentCalendarYear,
    lumpSumAddedByYear: breakdown.lumpSumAddedByYear,
    preStartLumpSumByYear: breakdown.preStartLumpSumByYear,
  });

  const checkRow =
    projection.rows.find((r) => r.year === checkYear) ?? projection.rows[0];
  const checkGlide = goal.glidePath.find((e) => e.year === checkYear);
  const nextYear = checkYear + 1;
  const nextRow = projection.rows.find((r) => r.year === nextYear);
  const continueSip = doesSipContinueDuringDrawdown(goal.type, goal.payoutDurationYears ?? 1);
  const hasNextYearInPlan = Boolean(
    nextRow && (nextRow.phase === 'ACCUMULATION' || continueSip)
  );
  const nextYearStartDate = nextRow?.periodStartDate ?? `${nextYear}-01-01`;

  const resolvedSip = resolveCurrentYearActualSip({
    goal,
    rows: projection.rows,
    sipSchedules,
    periodBreakdown: breakdown,
    currentDate,
  });

  const hasSavedActualEquity =
    checkGlide?.actualInvestedEquity !== null && checkGlide?.actualInvestedEquity !== undefined;
  const hasSavedActualDebt =
    checkGlide?.actualInvestedDebt !== null && checkGlide?.actualInvestedDebt !== undefined;

  const actualEquityValue = hasSavedActualEquity
    ? Math.max(0, Math.round(Number(checkGlide!.actualInvestedEquity)))
    : liveEquity > 0 || checkYear >= currentCalendarYear
      ? liveEquity
      : 0;
  const actualDebtValue = hasSavedActualDebt
    ? Math.max(0, Math.round(Number(checkGlide!.actualInvestedDebt)))
    : liveDebt > 0 || checkYear >= currentCalendarYear
      ? liveDebt
      : 0;
  const actualCorpus = actualEquityValue + actualDebtValue;
  const expectedCorpus = checkRow?.expectedTotalCorpus ?? 0;
  const corpusDiff = actualCorpus - expectedCorpus;

  const corpusStatus: GoalYearlyCheckResult['corpusStatus'] =
    corpusDiff >= Math.max(5000, expectedCorpus * 0.02)
      ? 'AHEAD'
      : corpusDiff < -Math.max(5000, expectedCorpus * 0.02)
        ? 'BEHIND'
        : 'ON_TRACK';

  const plannedMonthlySip = checkRow?.plannedMonthlySip ?? 0;
  const actualMonthlySip =
    checkGlide?.actualMonthlySipOverride !== null &&
    checkGlide?.actualMonthlySipOverride !== undefined
      ? Math.round(checkGlide.actualMonthlySipOverride)
      : resolvedSip.currentYearRowYear === checkYear
        ? resolvedSip.fetchedCurrentYearMonthlySip
        : (breakdown.sipMonthsCountByYear[checkYear] ?? 0) > 0
          ? Math.round(
              (breakdown.sipOnlyInflowsByYear[checkYear] ?? 0) /
                breakdown.sipMonthsCountByYear[checkYear]
            )
          : 0;
  const sipGapMonthly = actualMonthlySip - plannedMonthlySip;
  const lumpSumAdded = checkRow?.lumpSumAdded ?? breakdown.lumpSumAddedByYear[checkYear] ?? 0;

  const targetEquityPercent = checkRow?.targetEquityPercent ?? 60;
  const targetDebtPercent = checkRow?.targetDebtPercent ?? 40;
  const actualEquityPercent =
    actualCorpus > 0 ? Number(((actualEquityValue / actualCorpus) * 100).toFixed(1)) : 0;
  const actualDebtPercent =
    actualCorpus > 0 ? Number((100 - actualEquityPercent).toFixed(1)) : 0;
  const driftPercent =
    actualCorpus > 0
      ? Number(Math.abs(actualEquityPercent - targetEquityPercent).toFixed(1))
      : 0;
  const driftThreshold = goal.rebalanceDriftThreshold ?? 5;
  const needsRebalance = actualCorpus > 0 && driftPercent >= driftThreshold;

  const targetEqOnActual = Math.round((actualCorpus * targetEquityPercent) / 100);
  const eqShiftDiff = Math.round(actualEquityValue - targetEqOnActual);
  const rebalanceShiftText =
    actualCorpus <= 0
      ? 'No live corpus held yet'
      : needsRebalance && Math.abs(eqShiftDiff) > 500
        ? eqShiftDiff > 0
          ? `Shift ₹${Math.abs(eqShiftDiff).toLocaleString('en-IN')} Eq → Debt`
          : `Shift ₹${Math.abs(eqShiftDiff).toLocaleString('en-IN')} Debt → Eq`
        : 'Allocation within drift band';

  const equityBenchmarkPercent =
    params.equityBenchmarkPercent ??
    checkGlide?.actualEquityBenchmarkPercent ??
    checkRow?.equityReturnPercent ??
    goal.equityReturnAssumption ??
    12;
  const debtBenchmarkPercent =
    params.debtBenchmarkPercent ??
    checkGlide?.actualDebtBenchmarkPercent ??
    checkRow?.debtReturnPercent ??
    goal.debtReturnAssumption ??
    7;

  const fundEvaluations = evaluateGoalFundsForYear({
    goal,
    holdings,
    investments,
    redemptions,
    snapshots,
    sipSchedules,
    checkYear,
    equityBenchmarkPercent,
    debtBenchmarkPercent,
    fundReturnOverrides: fundReturnOverrides ?? checkGlide?.fundReturnOverrides ?? null,
    currentDate,
  });

  const beatCount = fundEvaluations.filter((f) => f.verdict === 'BEAT').length;
  const inlineCount = fundEvaluations.filter((f) => f.verdict === 'INLINE').length;
  const laggedCount = fundEvaluations.filter((f) => f.verdict === 'LAGGED').length;

  const nextYearCurrentSip = nextRow?.plannedMonthlySip ?? 0;
  const nextYearTargetEquityPercent = nextRow?.targetEquityPercent ?? targetEquityPercent;
  const nextYearTargetDebtPercent = nextRow?.targetDebtPercent ?? targetDebtPercent;

  let nextYearRecommendedSip = nextYearCurrentSip;
  let projectedAtTargetWithFix = projection.projectedCorpusAtTarget;
  const targetCorpusAtGoalYear =
    goal.type === 'RETIREMENT'
      ? projection.requiredRetirementCorpus
      : projection.inflatedTargetAtGoalYear;

  if (hasNextYearInPlan) {
    const solved = solveRequiredMonthlySipFromCurrentCorpus({
      goal,
      actualAnnualInflowsByYear: breakdown.totalInflowsByYear,
      actualEquityValue,
      actualDebtValue,
      effectiveDate: nextYearStartDate,
      currentYear: currentCalendarYear,
    });
    nextYearRecommendedSip = solved.recommendedMonthlySip;
    projectedAtTargetWithFix =
      solved.projectedWithRecommendedSip.projectedCorpusAtTarget;
  }

  const nextYearSipDelta = nextYearRecommendedSip - nextYearCurrentSip;

  let nextYearRebalanceEqSip = Math.round(
    (nextYearRecommendedSip * nextYearTargetEquityPercent) / 100
  );
  let nextYearRebalanceDebtSip = Math.max(0, nextYearRecommendedSip - nextYearRebalanceEqSip);
  if (nextYearRecommendedSip > 0 && actualCorpus > 0) {
    const horizonEndCorpus = actualCorpus + nextYearRecommendedSip * 12;
    const desiredEndEq = (horizonEndCorpus * nextYearTargetEquityPercent) / 100;
    const neededEqInflow = desiredEndEq - actualEquityValue;
    nextYearRebalanceEqSip = Math.max(
      0,
      Math.min(nextYearRecommendedSip, Math.round(neededEqInflow / 12))
    );
    nextYearRebalanceDebtSip = Math.max(0, nextYearRecommendedSip - nextYearRebalanceEqSip);
  }

  const currCov = getEffectiveGoalCoverage(projection);
  const projectedCoverageCurrentPct = currCov.coveragePercent;
  const projectedCoverageWithFixPct =
    targetCorpusAtGoalYear > 0
      ? Number(((projectedAtTargetWithFix / targetCorpusAtGoalYear) * 100).toFixed(1))
      : 100;

  const issues: string[] = [];
  if (corpusStatus === 'BEHIND') {
    issues.push(
      `Corpus is ₹${Math.abs(corpusDiff).toLocaleString('en-IN')} behind ${checkYear} plan`
    );
  }
  if (plannedMonthlySip > 0 && sipGapMonthly < -500) {
    issues.push(
      `SIP shortfall of ₹${Math.abs(sipGapMonthly).toLocaleString('en-IN')}/mo vs ${checkYear} plan`
    );
  }
  if (needsRebalance) {
    issues.push(
      `Allocation drifted ${driftPercent.toFixed(1)}% (${actualEquityPercent.toFixed(0)}% Eq vs ${targetEquityPercent}% target)`
    );
  }
  if (laggedCount > 0) {
    issues.push(
      `${laggedCount} fund${laggedCount === 1 ? '' : 's'} lagged ${checkYear} benchmark`
    );
  }
  if (hasNextYearInPlan && nextYearSipDelta >= 500) {
    issues.push(
      `Step up ${nextYear} SIP to ₹${nextYearRecommendedSip.toLocaleString('en-IN')}/mo to stay on target`
    );
  }

  return {
    goalId: goal._id,
    checkYear,
    nextYear,
    hasNextYearInPlan,
    nextYearStartDate,
    expectedCorpus,
    actualCorpus,
    corpusDiff,
    corpusStatus,
    plannedMonthlySip,
    actualMonthlySip,
    sipGapMonthly,
    lumpSumAdded,
    targetEquityPercent,
    targetDebtPercent,
    actualEquityValue,
    actualDebtValue,
    actualEquityPercent,
    actualDebtPercent,
    driftPercent,
    needsRebalance,
    rebalanceShiftText,
    equityBenchmarkPercent,
    debtBenchmarkPercent,
    fundEvaluations,
    beatCount,
    inlineCount,
    laggedCount,
    nextYearCurrentSip,
    nextYearRecommendedSip,
    nextYearSipDelta,
    nextYearTargetEquityPercent,
    nextYearTargetDebtPercent,
    nextYearRebalanceEqSip,
    nextYearRebalanceDebtSip,
    projectedCoverageCurrentPct,
    projectedCoverageWithFixPct,
    projectedAtTargetWithFix,
    targetCorpusAtGoalYear,
    overallStatus: issues.length > 0 ? 'NEEDS_FIX' : 'ON_TRACK',
    issues,
  };
}

