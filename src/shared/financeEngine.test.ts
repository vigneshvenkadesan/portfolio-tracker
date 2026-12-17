import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateGoalAnnualInflows,
  aggregateGoalPeriodBreakdown,
  analyzeGoalSipAlignment,
  applySipModificationToGoal,
  buildDefaultGlidePath,
  buildGoalMonthlySchedule,
  buildGoalYearlyCheckSummary,
  buildOriginalPlanSnapshot,
  calculateDurationMonthsFromDates,
  calculateFifoHoldings,
  calculateGoalEndDate,
  calculateGoalProjection,
  computeAnnualizedXirr,
  computeBlendedReturn,
  computeScheduleDatesInRange,
  evaluateGoalFundsForYear,
  getEffectiveGoalCoverage,
  getNextScheduledSipDate,
  isEquityFundType,
  isExecutedInvestment,
  resolveCurrentYearActualSip,
  resolveGoalTimeline,
  resolveScheduleFundName,
  simulateSipModification,
  solveRequiredMonthlySipFromCurrentCorpus,
} from './financeEngine.ts';
import type {
  ComputedHolding,
  GoalDoc,
  HoldingDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipScheduleDoc,
} from './types.ts';

test('computeBlendedReturn blends equity and debt returns accurately per year', () => {
  assert.equal(computeBlendedReturn(70, 30, 12, 6.5), 10.35);
  assert.equal(computeBlendedReturn(30, 70, 11, 6), 7.5);
  assert.equal(computeBlendedReturn(0, 100, 12, 6), 6);
});

test('goal rebalance advice uses starting equity and debt balances when live holdings are absent', () => {
  const goal: GoalDoc = {
    _id: 'g-rebalance',
    name: 'Home',
    type: 'HOME',
    startYear: 2024,
    targetYear: 2025,
    startingCorpus: 1000000,
    startingEquityCorpus: 800000,
    startingDebtCorpus: 200000,
    initialMonthlySip: 0,
    baseTargetNeed: 1000000,
    inflationRate: 6,
    stepUpSchedule: [],
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath: [
      {
        year: 2024,
        equityPercent: 60,
        debtPercent: 40,
        equityReturnPercent: 11,
        debtReturnPercent: 6.5,
      },
      {
        year: 2025,
        equityPercent: 60,
        debtPercent: 40,
        equityReturnPercent: 11,
        debtReturnPercent: 6.5,
      },
    ],
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };

  const projection = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2024,
  });

  assert.equal(projection.rebalancing.actualCorpus, 1000000);
  assert.equal(projection.rebalancing.equityDiffValue, 200000);
  assert.equal(projection.rebalancing.debtDiffValue, -200000);
  assert.equal(projection.rebalancing.actionSummary, 'Shift ₹2,00,000 Eq → Debt');

  const withLiveHoldings = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 700000,
    actualDebtValue: 300000,
    currentYear: 2024,
  });
  assert.equal(withLiveHoldings.rebalancing.equityDiffValue, 100000);
});

test('FIFO cost-basis tracking keeps net invested non-negative and separates realized vs unrealized gains', () => {
  const goal: GoalDoc = {
    _id: 'g1',
    name: 'Retirement',
    type: 'RETIREMENT',
    startYear: 2024,
    targetYear: 2044,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 50000,
    baseTargetNeed: 900000,
    inflationRate: 6,
    stepUpSchedule: [{ fromYear: 2024, toYear: 2044, stepUpPercent: 8 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath: [],
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };

  // Lot 1: 1000 units @ ₹100 = ₹1,00,000
  // Lot 2: 1000 units @ ₹120 = ₹1,20,000
  const investments: InvestmentDoc[] = [
    {
      _id: 'i1',
      date: '2024-01-10',
      goalId: 'g1',
      fundHouse: 'UTI Mutual Fund',
      fundType: 'EQUITY',
      category: 'Index',
      schemeName: 'UTI Nifty 50 Index Direct Growth',
      folioNumber: 'FOL001',
      isin: 'INF789F01XA0',
      transactionType: 'PURCHASE',
      amount: 100000,
      units: 1000,
      nav: 100,
      accountHolder: 'Self',
      notes: '',
      source: 'MANUAL',
    },
    {
      _id: 'i2',
      date: '2024-06-10',
      goalId: 'g1',
      fundHouse: 'UTI Mutual Fund',
      fundType: 'EQUITY',
      category: 'Index',
      schemeName: 'UTI Nifty 50 Index Direct Growth',
      folioNumber: 'FOL001',
      isin: 'INF789F01XA0',
      transactionType: 'PURCHASE',
      amount: 120000,
      units: 1000,
      nav: 120,
      accountHolder: 'Self',
      notes: '',
      source: 'MANUAL',
    },
  ];

  // Redeem 1200 units @ ₹150 = ₹1,80,000
  // FIFO cost basis consumed = 1000*100 + 200*120 = ₹1,24,000
  // Realized gains = ₹1,80,000 - ₹1,24,000 = ₹56,000
  // Remaining = 800 units @ ₹120 cost = ₹96,000 net invested (NOT 220k - 180k = 40k!)
  const redemptions: RedemptionDoc[] = [
    {
      _id: 'r1',
      date: '2025-05-10',
      goalId: 'g1',
      fundHouse: 'UTI Mutual Fund',
      fundType: 'EQUITY',
      category: 'Index',
      schemeName: 'UTI Nifty 50 Index Direct Growth',
      folioNumber: 'FOL001',
      isin: 'INF789F01XA0',
      transactionType: 'REDEMPTION',
      amount: 180000,
      units: 1200,
      nav: 150,
      realizedGains: 56000,
      reason: 'Annual Rebalancing',
      source: 'MANUAL',
    },
  ];

  const valuations: HoldingDoc[] = [
    {
      _id: 'h1',
      goalId: 'g1',
      fundHouse: 'UTI Mutual Fund',
      fundType: 'EQUITY',
      category: 'Index',
      schemeName: 'UTI Nifty 50 Index Direct Growth',
      folioNumber: 'FOL001',
      isin: 'INF789F01XA0',
      currentNav: 160,
      status: 'ACTIVE',
      notes: '',
      updatedAt: '2026-01-01',
    },
  ];

  const [holding] = calculateFifoHoldings({
    goals: [goal],
    investments,
    redemptions,
    holdingsValuations: valuations,
  });

  assert.equal(holding.remainingUnits, 800);
  assert.equal(holding.netInvested, 96000);
  assert.equal(holding.realizedGains, 56000);
  assert.equal(holding.currentValue, 128000); // 800 * 160
  assert.equal(holding.unrealizedGains, 32000); // 128000 - 96000
  assert.ok(holding.netInvested >= 0);
});

test('Goal projection handles tiered SIP step-ups, dynamic glide path, retirement drawdown, and drift alerts', () => {
  const glidePath = buildDefaultGlidePath({
    type: 'RETIREMENT',
    startYear: 2025,
    targetYear: 2035,
    currentAge: 45,
    retirementAge: 55,
    lifeExpectancy: 75,
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
  });

  const goal: GoalDoc = {
    _id: 'ret-1',
    name: 'Retirement Corpus',
    type: 'RETIREMENT',
    startYear: 2025,
    targetYear: 2035,
    currentAge: 45,
    retirementAge: 55,
    lifeExpectancy: 75,
    startingCorpus: 2000000,
    initialMonthlySip: 40000,
    baseTargetNeed: 1200000,
    inflationRate: 6,
    stepUpSchedule: [
      { fromYear: 2025, toYear: 2030, stepUpPercent: 10 },
      { fromYear: 2031, toYear: 2035, stepUpPercent: 5 },
    ],
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };

  // Deliberately overweight equity (85% actual vs ~70% target) to verify drift alert
  const result = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: { 2025: 480000, 2026: 528000 },
    actualEquityValue: 2550000,
    actualDebtValue: 450000,
    currentYear: 2026,
  });

  // Verify year count spans 45 -> 75 inclusive (31 rows)
  assert.equal(result.rows.length, 31);
  // Year 1 (2025): 40,000/mo; Year 2 (2026): +10% = 44,000/mo
  assert.equal(result.rows[0].plannedMonthlySip, 40000);
  assert.equal(result.rows[1].plannedMonthlySip, 44000);
  // Verify transition from ACCUMULATION to DRAWDOWN at targetYear 2035
  const preRetire = result.rows.find((r) => r.year === 2034)!;
  const retireRow = result.rows.find((r) => r.year === 2035)!;
  assert.equal(preRetire.phase, 'ACCUMULATION');
  assert.equal(retireRow.phase, 'DRAWDOWN');
  assert.equal(retireRow.plannedMonthlySip, 0);
  // Verify drift alert triggered (85% vs ~70% = ~15% >= 5%)
  assert.equal(result.rebalancing.driftAlert, true);
  assert.ok(result.rebalancing.driftPercent >= 5);
  // Verify inflow rebalancing tilts more towards debt when equity is overweight
  assert.ok(
    result.rebalancing.rebalancingDebtMonthlySip > result.rebalancing.standardDebtMonthlySip
  );
  // Verify underfunded corpus detects depletion year in retirement
  assert.ok(result.depletionYear !== null);
});

test('2-sheet retirement pattern solves min monthly SIP, steps down allocation blocks, and computes invested vs expected diffs', () => {
  const glidePath = buildDefaultGlidePath({
    type: 'RETIREMENT',
    startYear: 2025,
    targetYear: 2051,
    currentAge: 25,
    retirementAge: 51,
    lifeExpectancy: 85,
    equityReturnAssumption: 11,
    debtReturnAssumption: 7,
  });

  // Confirm multi-block step-down: 70% early -> 50% at retirement -> 0% final decade
  assert.equal(glidePath[0].equityPercent, 70);
  assert.equal(glidePath.find((g) => g.year === 2051)?.equityPercent, 50);
  assert.equal(glidePath.find((g) => g.year === 2076)?.equityPercent, 0);

  // Record 2025 actual invested equity/debt like Sheet 2
  glidePath[0].actualInvestedEquity = 671020;
  glidePath[0].actualInvestedDebt = 290912;

  const goal: GoalDoc = {
    _id: 'ret-2sheet',
    name: 'Retirement Plan',
    type: 'RETIREMENT',
    startYear: 2025,
    targetYear: 2051,
    currentAge: 25,
    retirementAge: 51,
    lifeExpectancy: 85,
    startingCorpus: 950412,
    initialMonthlySip: 20068,
    baseTargetNeed: 600000,
    inflationRate: 6,
    stepUpSchedule: [
      { fromYear: 2025, toYear: 2040, stepUpPercent: 10 },
      { fromYear: 2041, toYear: 2051, stepUpPercent: 7 },
    ],
    equityReturnAssumption: 11,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };

  const res = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 671020,
    actualDebtValue: 290912,
    currentYear: 2025,
  });

  assert.ok(res.minStartingMonthlySipRequired > 0);
  assert.equal(res.rows[0].investedTotalCorpus, 961932);
  assert.equal(res.rows[0].investedEquityPercent, 69.76);
  assert.equal(res.rows[0].investedDebtPercent, 30.24);
  assert.ok(res.rows[0].equityCorpusDiff !== null);
  assert.ok(res.rows[0].debtCorpusDiff !== null);
  // Step-up rate shifts from 10% in 2040 to 7% in 2041
  assert.equal(res.rows.find((r) => r.year === 2040)?.stepUpPercent, 10);
  assert.equal(res.rows.find((r) => r.year === 2041)?.stepUpPercent, 7);
});

test('Freefincal multi-year payout (4-yr education) and retirement post-retirement inflation & real return', () => {
  // 1) 4-year education goal (2025 -> 2035 start, 4 payout years: 2035..2038)
  const eduGlide = buildDefaultGlidePath({
    type: 'EDUCATION',
    startYear: 2025,
    targetYear: 2035,
    payoutDurationYears: 4,
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
  });

  // Glide path spans 2025..2038 (14 rows), with 0% equity in final 2 accum years and all 4 payout years
  assert.equal(eduGlide.length, 14);
  assert.equal(eduGlide.find((g) => g.year === 2035)?.equityPercent, 0);
  assert.equal(eduGlide.find((g) => g.year === 2038)?.equityPercent, 0);

  const eduGoal: GoalDoc = {
    _id: 'edu-4yr',
    name: 'UG Degree',
    type: 'EDUCATION',
    startYear: 2025,
    targetYear: 2035,
    startingCorpus: 200000,
    initialMonthlySip: 10000,
    baseTargetNeed: 500000, // ₹5L/yr today
    inflationRate: 10,
    payoutDurationYears: 4,
    stepUpSchedule: [{ fromYear: 2025, toYear: 2035, stepUpPercent: 8 }],
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath: eduGlide,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };

  const eduRes = calculateGoalProjection({
    goal: eduGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2025,
  });

  assert.equal(eduRes.payoutDurationYears, 4);
  assert.equal(eduRes.rows.filter((r) => r.phase === 'DRAWDOWN').length, 4);
  assert.ok(eduRes.existingCorpusFutureValue > 200000);
  assert.ok(eduRes.requiredRetirementCorpus > eduRes.firstYearRetirementExpense * 3.5);

  // Funding at solved minStartingMonthlySipRequired must survive all 4 payout years without depletion
  const fullyFundedEdu = calculateGoalProjection({
    goal: { ...eduGoal, initialMonthlySip: eduRes.minStartingMonthlySipRequired },
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2025,
  });
  assert.equal(fullyFundedEdu.depletionYear, null);

  // 2) Retirement with lower post-retirement inflation (7% pre, 5% post)
  const retGlide = buildDefaultGlidePath({
    type: 'RETIREMENT',
    startYear: 2025,
    targetYear: 2045,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    equityReturnAssumption: 11,
    debtReturnAssumption: 7,
  });
  const baseRetGoal: GoalDoc = {
    _id: 'ret-inf',
    name: 'Retirement',
    type: 'RETIREMENT',
    startYear: 2025,
    targetYear: 2045,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 1000000,
    initialMonthlySip: 50000,
    baseTargetNeed: 900000,
    inflationRate: 7,
    postRetirementInflationRate: 7,
    stepUpSchedule: [{ fromYear: 2025, toYear: 2045, stepUpPercent: 8 }],
    equityReturnAssumption: 11,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: retGlide,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };
  const retHighPost = calculateGoalProjection({
    goal: baseRetGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2025,
  });
  const retLowerPost = calculateGoalProjection({
    goal: { ...baseRetGoal, postRetirementInflationRate: 5 },
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2025,
  });

  // Same 1st-year retirement expense, but lower post-retirement inflation yields higher real return & lower corpus needed
  assert.equal(retHighPost.firstYearRetirementExpense, retLowerPost.firstYearRetirementExpense);
  assert.ok(retLowerPost.postRetirementRealReturn > retHighPost.postRetirementRealReturn);
  assert.ok(retLowerPost.requiredRetirementCorpus < retHighPost.requiredRetirementCorpus);
});

test('PENDING, SKIPPED, and MISSED scheduled SIPs never count toward FIFO invested capital until EXECUTED', () => {
  const goal: GoalDoc = {
    _id: 'g-sip',
    name: 'Home Fund',
    type: 'HOME',
    startYear: 2025,
    targetYear: 2035,
    startingCorpus: 0,
    initialMonthlySip: 15000,
    baseTargetNeed: 3000000,
    inflationRate: 6,
    stepUpSchedule: [{ fromYear: 2025, toYear: 2035, stepUpPercent: 10 }],
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath: [],
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };

  const baseInv = {
    goalId: 'g-sip',
    fundHouse: 'UTI Mutual Fund',
    fundType: 'EQUITY' as const,
    category: 'Index',
    schemeName: 'UTI Nifty 50 Index Direct Growth',
    folioNumber: 'SIP001',
    isin: 'INF789F01XA0',
    transactionType: 'SIP' as const,
    amount: 15000,
    units: 150,
    nav: 100,
    accountHolder: 'Primary',
    notes: '',
    source: 'SIP_SCHEDULER' as const,
  };

  const investments: InvestmentDoc[] = [
    { ...baseInv, _id: 'inv-exec', date: '2025-04-05', executionStatus: 'EXECUTED' },
    { ...baseInv, _id: 'inv-pend', date: '2025-05-05', executionStatus: 'PENDING' },
    { ...baseInv, _id: 'inv-skip', date: '2025-06-05', executionStatus: 'SKIPPED' },
    { ...baseInv, _id: 'inv-miss', date: '2025-07-05', executionStatus: 'MISSED' },
  ];

  assert.equal(isExecutedInvestment(investments[0]), true);
  assert.equal(isExecutedInvestment(investments[1]), false);
  assert.equal(isExecutedInvestment(investments[2]), false);
  assert.equal(isExecutedInvestment(investments[3]), false);

  const [holding] = calculateFifoHoldings({
    goals: [goal],
    investments,
    redemptions: [],
    holdingsValuations: [
      {
        _id: 'h-sip',
        goalId: 'g-sip',
        fundHouse: 'UTI Mutual Fund',
        fundType: 'EQUITY',
        category: 'Index',
        schemeName: 'UTI Nifty 50 Index Direct Growth',
        folioNumber: 'SIP001',
        isin: 'INF789F01XA0',
        currentNav: 110,
        status: 'ACTIVE',
        notes: '',
        updatedAt: '2025-07-06',
      },
    ],
  });

  // Only the single EXECUTED ₹15,000 installment (150 units) should count!
  assert.equal(holding.netInvested, 15000);
  assert.equal(holding.remainingUnits, 150);
  assert.equal(holding.currentValue, 16500);
});

test('simulateSipModification recalculates shortfall (₹15,000 -> ₹8,000), computes 3 strategic outcomes, and preserves original plan', () => {
  const glidePath = buildDefaultGlidePath({
    type: 'EDUCATION',
    startYear: 2025,
    targetYear: 2037,
    payoutDurationYears: 1,
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
  });

  const baseGoal: GoalDoc = {
    _id: 'g-edu',
    name: 'Child Education',
    type: 'EDUCATION',
    startYear: 2025,
    targetYear: 2037,
    startingCorpus: 200000,
    initialMonthlySip: 15000,
    baseTargetNeed: 1800000,
    inflationRate: 8,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2025, toYear: 2037, stepUpPercent: 8 }],
    equityReturnAssumption: 11,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };
  baseGoal.originalPlan = buildOriginalPlanSnapshot(baseGoal);

  const impact = simulateSipModification({
    goal: baseGoal,
    input: {
      action: 'MODIFY',
      newMonthlySip: 8000,
      effectiveDate: '2026-04-01',
      applyForwardYears: true,
      reason: 'Temporary cashflow squeeze',
    },
    actualAnnualInflowsByYear: { 2025: 180000 },
    actualEquityValue: 260000,
    actualDebtValue: 140000,
    currentYear: 2026,
  });

  // In 2026 (after 8% step-up from 2025's ₹15,000), previous planned SIP is ₹16,200
  assert.equal(impact.previousMonthlySip, 16200);
  assert.equal(impact.proposedMonthlySip, 8000);
  // Reducing SIP from ₹16,200 to ₹8,000 must lower projected maturity corpus & widen shortfall
  assert.ok(impact.projectedCorpusAtMaturity < impact.originalProjectedCorpusAtMaturity);
  assert.ok(impact.expectedShortfallOrSurplus < 0);
  // All 3 strategic outcomes must be computed
  assert.ok(impact.outcomes.maintainGoalDate.requiredFutureMonthlySip > 8000);
  assert.ok(impact.outcomes.extendGoalDate.newTargetYear >= baseGoal.targetYear);
  assert.equal(
    impact.outcomes.adjustGoalTarget.revisedInflatedTarget,
    impact.projectedCorpusAtMaturity
  );
  // Comparison series must preserve original plan values alongside revised values
  assert.ok(impact.comparisonSeries.length > 0);
  const targetPoint = impact.comparisonSeries.find((p) => p.year === baseGoal.targetYear)!;
  assert.ok(targetPoint.originalCorpus > targetPoint.revisedCorpus);
});

test('SIP schedule calendar computes deterministic monthly/quarterly/yearly dates, respects skippedDates & endDate', () => {
  const schedule: SipScheduleDoc = {
    _id: 'sched-1',
    ownerId: 'local-owner',
    goalId: 'g1',
    portfolioName: 'Core Nifty 50 Index',
    schemeName: 'UTI Nifty 50 Index Fund',
    fundHouse: 'UTI Mutual Fund',
    folioNumber: 'FOL123',
    amount: 10000,
    dayOfMonth: 28,
    startDate: '2026-01-01',
    endDate: '2026-05-31',
    frequency: 'MONTHLY',
    assetAllocation: 'EQUITY',
    fundType: 'EQUITY',
    status: 'ACTIVE',
    skippedDates: ['2026-03-28'],
    notes: '',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };

  const dates = computeScheduleDatesInRange(schedule, '2026-01-01', '2026-06-30');
  assert.deepEqual(dates, ['2026-01-28', '2026-02-28', '2026-04-28', '2026-05-28']);

  const nextAfterFeb = getNextScheduledSipDate(schedule, '2026-03-01');
  assert.equal(nextAfterFeb, '2026-04-28');

  const quarterly: SipScheduleDoc = {
    ...schedule,
    frequency: 'QUARTERLY',
    dayOfMonth: 10,
    startDate: '2026-01-10',
    endDate: null,
    skippedDates: [],
  };
  const qDates = computeScheduleDatesInRange(quarterly, '2026-01-01', '2026-12-31');
  assert.deepEqual(qDates, ['2026-01-10', '2026-04-10', '2026-07-10', '2026-10-10']);
});

test('Custom start date calculates exact 1-year and 2-year end dates without extra year', () => {
  assert.equal(calculateGoalEndDate('2027-01-01', 12), '2027-12-31');
  assert.equal(calculateGoalEndDate('2027-01-01', 24), '2028-12-31');
  assert.equal(calculateGoalEndDate('2027-07-01', 12), '2028-06-30');
  assert.equal(calculateDurationMonthsFromDates('2027-01-01', '2027-12-31'), 12);
  assert.equal(calculateDurationMonthsFromDates('2027-01-01', '2028-12-31'), 24);

  const oneYearGoal: GoalDoc = {
    _id: 'g-1y',
    name: 'Emergency 1Y',
    type: 'CUSTOM',
    startYear: 2027,
    targetYear: 2027,
    startDate: '2027-01-01',
    endDate: '2027-12-31',
    durationMonths: 12,
    durationYears: 1,
    startingCorpus: 0,
    initialMonthlySip: 10000,
    baseTargetNeed: 120000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2027, stepUpPercent: 0 }],
    equityReturnAssumption: 0,
    debtReturnAssumption: 6,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'CUSTOM',
      startYear: 2027,
      targetYear: 2027,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      durationMonths: 12,
      equityReturnAssumption: 0,
      debtReturnAssumption: 6,
    }),
    sipControl: {
      status: 'ACTIVE',
      currentMonthlySip: 10000,
      sipDayOfMonth: 1,
      effectiveFromDate: '2027-01-01',
      pausedFrom: null,
      pausedUntil: null,
      skippedMonths: [],
    },
    createdAt: '2026-12-15',
    updatedAt: '2026-12-15',
  };

  const proj1y = calculateGoalProjection({
    goal: oneYearGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });

  assert.equal(proj1y.timeline?.startDate, '2027-01-01');
  assert.equal(proj1y.timeline?.endDate, '2027-12-31');
  assert.equal(proj1y.timeline?.investmentMonths, 12);
  assert.equal(proj1y.timeline?.firstSipDate, '2027-01-01');
  assert.equal(proj1y.rows.length, 1);
  assert.equal(proj1y.rows[0].year, 2027);
  assert.equal(proj1y.rows[0].plannedYearlySip, 120000);

  const sched1y = buildGoalMonthlySchedule(oneYearGoal, proj1y);
  assert.equal(sched1y.length, 12);
  assert.equal(sched1y[0].date, '2027-01-01');
  assert.equal(sched1y[11].date, '2027-12-01');

  const twoYearTimeline = resolveGoalTimeline({
    type: 'CUSTOM',
    startDate: '2027-01-01',
    durationYears: 2,
    startYear: 2027,
    targetYear: 2028,
    sipControl: { sipDayOfMonth: 1 },
  });
  assert.equal(twoYearTimeline.endDate, '2028-12-31');
  assert.equal(twoYearTimeline.investmentMonths, 24);
  assert.equal(twoYearTimeline.periods.length, 2);
  assert.deepEqual(twoYearTimeline.rebalanceDates, ['2028-01-01']);
});

test('Mid-year custom start date aligns step-ups, annual inflows, rebalancing boundaries, and fractional duration', () => {
  const goal18m: GoalDoc = {
    _id: 'g-18m',
    name: 'Home Downpayment',
    type: 'HOME',
    startYear: 2027,
    targetYear: 2028,
    startDate: '2027-07-01',
    endDate: '2028-12-31',
    durationMonths: 18,
    durationYears: 1.5,
    startingCorpus: 0,
    initialMonthlySip: 20000,
    baseTargetNeed: 360000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2028, stepUpPercent: 10 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 6,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'HOME',
      startYear: 2027,
      targetYear: 2028,
      startDate: '2027-07-01',
      endDate: '2028-12-31',
      durationMonths: 18,
      equityReturnAssumption: 12,
      debtReturnAssumption: 6,
    }),
    sipControl: {
      status: 'ACTIVE',
      currentMonthlySip: 20000,
      sipDayOfMonth: 1,
      effectiveFromDate: '2027-07-01',
      pausedFrom: null,
      pausedUntil: null,
      skippedMonths: [],
    },
    createdAt: '2026-12-15',
    updatedAt: '2026-12-15',
  };

  // Inflows in Jan 2028 fall inside Period 1 (Jul 2027 - Jun 2028), not Period 2
  const inflows = aggregateGoalAnnualInflows(goal18m, [
    { goalId: 'g-18m', date: '2027-09-01', amount: 20000, executionStatus: 'EXECUTED' },
    { goalId: 'g-18m', date: '2028-02-01', amount: 20000, executionStatus: 'EXECUTED' },
    { goalId: 'g-18m', date: '2028-09-01', amount: 22000, executionStatus: 'EXECUTED' },
    { goalId: 'g-18m', date: '2028-10-01', amount: 99999, executionStatus: 'PENDING' },
  ]);
  assert.equal(inflows[2027], 40000);
  assert.equal(inflows[2028], 22000);

  const proj = calculateGoalProjection({
    goal: goal18m,
    actualAnnualInflowsByYear: inflows,
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });

  assert.equal(proj.timeline?.endDate, '2028-12-31');
  assert.equal(proj.timeline?.investmentMonths, 18);
  assert.equal(proj.rows.length, 2);
  assert.equal(proj.rows[0].monthsInPeriod, 12);
  assert.equal(proj.rows[0].plannedMonthlySip, 20000);
  assert.equal(proj.rows[0].plannedYearlySip, 240000);
  assert.equal(proj.rows[1].monthsInPeriod, 6);
  assert.equal(proj.rows[1].rebalanceDate, '2028-07-01');
  assert.equal(proj.rows[1].plannedMonthlySip, 22000); // 10% step-up applied on Goal Year 2
  assert.equal(proj.rows[1].plannedYearlySip, 22000 * 6);

  const monthly = buildGoalMonthlySchedule(goal18m, proj);
  assert.equal(monthly.length, 18);
  assert.equal(monthly[0].date, '2027-07-01');
  assert.equal(monthly[12].date, '2028-07-01');
  assert.equal(monthly[12].isRebalanceBoundary, true);
  assert.equal(monthly[12].plannedMonthlySip, 22000);
  assert.equal(monthly[17].date, '2028-12-01');

  // Extending goal date via applySipModificationToGoal keeps endDate/durationMonths synchronized
  const extended = applySipModificationToGoal(goal18m, {
    action: 'MODIFY',
    newMonthlySip: 20000,
    effectiveDate: '2027-07-01',
    applyForwardYears: true,
    customTargetYear: 2029,
  });
  assert.equal(extended.targetYear, 2029);
  assert.equal(extended.durationMonths, 30);
  assert.equal(extended.endDate, '2029-12-31');
});

test('Goal lump sum PURCHASE treated identically to CAMS portfolio import for FIFO cost, valuation, and allocation', () => {
  const goal: GoalDoc = {
    _id: 'g-lumpsum',
    name: 'Home Fund',
    type: 'HOME',
    startYear: 2026,
    targetYear: 2030,
    startDate: '2026-01-01',
    endDate: '2030-12-31',
    durationMonths: 60,
    durationYears: 5,
    startingCorpus: 0,
    initialMonthlySip: 20000,
    baseTargetNeed: 2000000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2026, toYear: 2030, stepUpPercent: 8 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 6.5,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'HOME',
      startYear: 2026,
      targetYear: 2030,
      startDate: '2026-01-01',
      endDate: '2030-12-31',
      durationMonths: 60,
      equityReturnAssumption: 12,
      debtReturnAssumption: 6.5,
    }),
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };

  const lumpEqInv: InvestmentDoc = {
    _id: 'inv-ls-eq',
    date: '2026-03-15',
    goalId: 'g-lumpsum',
    fundHouse: 'PPFAS Mutual Fund',
    fundType: 'EQUITY',
    category: 'Flexi Cap',
    schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth',
    folioNumber: 'LUMPSUM',
    isin: '',
    transactionType: 'PURCHASE',
    amount: 200000,
    units: 2000,
    nav: 100,
    accountHolder: 'Primary',
    notes: 'Lump Sum EQUITY Portfolio Addition',
    source: 'CAMS_AI',
    executionStatus: 'EXECUTED',
  };

  const lumpDebtInv: InvestmentDoc = {
    _id: 'inv-ls-dt',
    date: '2026-04-10',
    goalId: 'g-lumpsum',
    fundHouse: 'HDFC Mutual Fund',
    fundType: 'DEBT',
    category: 'Arbitrage',
    schemeName: 'HDFC Arbitrage Fund Direct Growth',
    folioNumber: 'LUMPSUM',
    isin: '',
    transactionType: 'PURCHASE',
    amount: 100000,
    units: 10000,
    nav: 10,
    accountHolder: 'Primary',
    notes: 'Lump Sum DEBT Portfolio Addition',
    source: 'CAMS_AI',
    executionStatus: 'EXECUTED',
  };

  const holdings: HoldingDoc[] = [
    {
      _id: 'h-eq',
      goalId: 'g-lumpsum',
      fundHouse: 'PPFAS Mutual Fund',
      fundType: 'EQUITY',
      category: 'Flexi Cap',
      schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth',
      folioNumber: 'LUMPSUM',
      isin: '',
      currentNav: 112,
      currentValueOverride: null,
      status: 'ACTIVE',
      notes: '',
      updatedAt: '2026-12-16',
    },
    {
      _id: 'h-dt',
      goalId: 'g-lumpsum',
      fundHouse: 'HDFC Mutual Fund',
      fundType: 'DEBT',
      category: 'Arbitrage',
      schemeName: 'HDFC Arbitrage Fund Direct Growth',
      folioNumber: 'LUMPSUM',
      isin: '',
      currentNav: 10.6,
      currentValueOverride: null,
      status: 'ACTIVE',
      notes: '',
      updatedAt: '2026-12-16',
    },
  ];

  const fifo = calculateFifoHoldings({
    goals: [goal],
    investments: [lumpEqInv, lumpDebtInv],
    redemptions: [],
    holdingsValuations: holdings,
  });

  const eqHolding = fifo.find((h) => h.assetClass === 'EQUITY')!;
  const dtHolding = fifo.find((h) => h.assetClass === 'DEBT')!;
  assert.equal(eqHolding.netInvested, 200000);
  assert.equal(eqHolding.currentValue, 224000);
  assert.equal(eqHolding.unrealizedGains, 24000);
  assert.equal(dtHolding.netInvested, 100000);
  assert.equal(dtHolding.currentValue, 106000);

  const inflows = aggregateGoalAnnualInflows(goal, [lumpEqInv, lumpDebtInv]);
  assert.equal(inflows[2026], 300000);

  const proj = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: inflows,
    actualEquityValue: eqHolding.currentValue,
    actualDebtValue: dtHolding.currentValue,
    currentYear: 2026,
  });
  assert.equal(proj.rows[0].actualYearlySip, 300000);
  assert.equal(proj.rebalancing.actualEquityValue, 224000);
  assert.equal(proj.rebalancing.actualDebtValue, 106000);
});

test('Retirement PPF lump sum categorizes as DEBT in FIFO holdings and goal allocation', () => {
  const startDate = '2026-01-01';
  const durationMonths = 240;
  const endDate = calculateGoalEndDate(startDate, durationMonths);
  const goal: GoalDoc = {
    _id: 'g-ret-ppf',
    name: 'Retirement',
    type: 'RETIREMENT',
    startYear: 2026,
    targetYear: 2045,
    startDate,
    endDate,
    durationMonths,
    durationYears: 20,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 30000,
    baseTargetNeed: 1200000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2026, toYear: 2045, stepUpPercent: 8 }],
    equityReturnAssumption: 11.5,
    debtReturnAssumption: 7.1,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'RETIREMENT',
      startYear: 2026,
      targetYear: 2045,
      startDate,
      endDate,
      durationMonths,
      currentAge: 35,
      retirementAge: 55,
      lifeExpectancy: 85,
      equityReturnAssumption: 11.5,
      debtReturnAssumption: 7.1,
    }),
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  const ppfInv: InvestmentDoc = {
    _id: 'inv-ppf-1',
    date: '2026-04-05',
    goalId: 'g-ret-ppf',
    fundHouse: 'Government of India (PPF)',
    fundType: 'PPF',
    category: 'PPF',
    schemeName: 'Public Provident Fund (PPF)',
    folioNumber: 'PPF',
    isin: '',
    transactionType: 'PURCHASE',
    amount: 150000,
    units: 15000,
    nav: 10,
    accountHolder: 'Primary',
    notes: 'Lump Sum PPF Contribution',
    source: 'CAMS_AI',
    executionStatus: 'EXECUTED',
  };

  const ppfHolding: HoldingDoc = {
    _id: 'h-ppf-1',
    goalId: 'g-ret-ppf',
    fundHouse: 'Government of India (PPF)',
    fundType: 'PPF',
    category: 'PPF',
    schemeName: 'Public Provident Fund (PPF)',
    folioNumber: 'PPF',
    isin: '',
    currentNav: 10.71,
    currentValueOverride: null,
    status: 'ACTIVE',
    notes: '',
    updatedAt: '2026-12-16',
  };

  const epfInv: InvestmentDoc = {
    _id: 'inv-epf-1',
    date: '2026-04-05',
    goalId: 'g-ret-ppf',
    fundHouse: 'EPFO (EPF)',
    fundType: 'EPF',
    category: 'EPF',
    schemeName: 'Employee Provident Fund (EPF)',
    folioNumber: 'EPF',
    isin: '',
    transactionType: 'PURCHASE',
    amount: 100000,
    units: 10000,
    nav: 10,
    accountHolder: 'Primary',
    notes: 'Lump Sum EPF Contribution',
    source: 'CAMS_AI',
    executionStatus: 'EXECUTED',
  };

  const epfHolding: HoldingDoc = {
    _id: 'h-epf-1',
    goalId: 'g-ret-ppf',
    fundHouse: 'EPFO (EPF)',
    fundType: 'EPF',
    category: 'EPF',
    schemeName: 'Employee Provident Fund (EPF)',
    folioNumber: 'EPF',
    isin: '',
    currentNav: 10.825,
    currentValueOverride: null,
    status: 'ACTIVE',
    notes: '',
    updatedAt: '2026-12-16',
  };

  const fifo = calculateFifoHoldings({
    goals: [goal],
    investments: [ppfInv, epfInv],
    redemptions: [],
    holdingsValuations: [ppfHolding, epfHolding],
  });

  assert.equal(fifo.length, 2);
  const ppfOut = fifo.find((h) => h.fundType === 'PPF')!;
  const epfOut = fifo.find((h) => h.fundType === 'EPF')!;
  assert.equal(ppfOut.category, 'PPF');
  assert.equal(ppfOut.assetClass, 'DEBT');
  assert.equal(ppfOut.netInvested, 150000);
  assert.equal(ppfOut.currentValue, 160650);
  assert.equal(epfOut.category, 'EPF');
  assert.equal(epfOut.assetClass, 'DEBT');
  assert.equal(epfOut.netInvested, 100000);
  assert.equal(epfOut.currentValue, 108250);

  const totalDebtValue = ppfOut.currentValue + epfOut.currentValue;
  const inflows = aggregateGoalAnnualInflows(goal, [ppfInv, epfInv]);
  const proj = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: inflows,
    actualEquityValue: 0,
    actualDebtValue: totalDebtValue,
    currentYear: 2026,
  });
  assert.equal(proj.rebalancing.actualDebtValue, 268900);
  assert.equal(proj.rebalancing.actualEquityValue, 0);
});

test('FD and RD debt lump sums categorize as DEBT in FIFO holdings and goal allocation', () => {
  const startDate = '2026-01-01';
  const durationMonths = 120;
  const endDate = calculateGoalEndDate(startDate, durationMonths);
  const goal: GoalDoc = {
    _id: 'g-fd-rd',
    name: 'Home Reserve',
    type: 'HOME',
    startYear: 2026,
    targetYear: 2035,
    startDate,
    endDate,
    durationMonths,
    durationYears: 10,
    startingCorpus: 0,
    initialMonthlySip: 10000,
    baseTargetNeed: 1500000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2026, toYear: 2035, stepUpPercent: 5 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'HOME',
      startYear: 2026,
      targetYear: 2035,
      startDate,
      endDate,
      durationMonths,
      equityReturnAssumption: 12,
      debtReturnAssumption: 7,
    }),
    createdAt: '2026-12-17',
    updatedAt: '2026-12-17',
  };

  const fdInv: InvestmentDoc = {
    _id: 'inv-fd-1',
    date: '2026-04-01',
    goalId: goal._id,
    fundHouse: 'Bank Fixed Deposit (FD)',
    fundType: 'FD',
    category: 'FD',
    schemeName: 'Fixed Deposit (FD)',
    folioNumber: 'FD',
    isin: '',
    transactionType: 'PURCHASE',
    amount: 200000,
    units: 20000,
    nav: 10,
    accountHolder: 'Primary',
    notes: 'Lump Sum Fixed Deposit (FD)',
    source: 'MANUAL',
    executionStatus: 'EXECUTED',
  };

  const rdInv: InvestmentDoc = {
    _id: 'inv-rd-1',
    date: '2026-05-01',
    goalId: goal._id,
    fundHouse: 'Bank / Post Office (RD)',
    fundType: 'RD',
    category: 'RD',
    schemeName: 'Recurring Deposit (RD)',
    folioNumber: 'RD',
    isin: '',
    transactionType: 'PURCHASE',
    amount: 60000,
    units: 6000,
    nav: 10,
    accountHolder: 'Primary',
    notes: 'Recurring Deposit (RD) Contribution',
    source: 'MANUAL',
    executionStatus: 'EXECUTED',
  };

  const holdingsValuations: HoldingDoc[] = [
    {
      _id: 'h-fd-1',
      goalId: goal._id,
      fundHouse: 'Bank Fixed Deposit (FD)',
      fundType: 'FD',
      category: 'FD',
      schemeName: 'Fixed Deposit (FD)',
      folioNumber: 'FD',
      isin: '',
      currentNav: 10.7,
      currentValueOverride: null,
      status: 'ACTIVE',
      notes: '',
      updatedAt: '2026-12-17',
    },
    {
      _id: 'h-rd-1',
      goalId: goal._id,
      fundHouse: 'Bank / Post Office (RD)',
      fundType: 'RD',
      category: 'RD',
      schemeName: 'Recurring Deposit (RD)',
      folioNumber: 'RD',
      isin: '',
      currentNav: 10.5,
      currentValueOverride: null,
      status: 'ACTIVE',
      notes: '',
      updatedAt: '2026-12-17',
    },
  ];

  const fifo = calculateFifoHoldings({
    goals: [goal],
    investments: [fdInv, rdInv],
    redemptions: [],
    holdingsValuations,
  });

  const fdOut = fifo.find((h) => h.fundType === 'FD')!;
  const rdOut = fifo.find((h) => h.fundType === 'RD')!;
  assert.equal(fdOut.assetClass, 'DEBT');
  assert.equal(fdOut.currentValue, 214000);
  assert.equal(rdOut.assetClass, 'DEBT');
  assert.equal(rdOut.currentValue, 63000);
  assert.equal(isEquityFundType('FD'), false);
  assert.equal(isEquityFundType('RD'), false);
});

test('Child Education goal ending 2046 withdraws over 4 years through 2050 cleanly without false depletion', () => {
  const startDate = '2027-01-01';
  const durationMonths = 240; // 20 years: Jan 2027 -> Dec 2046
  const endDate = calculateGoalEndDate(startDate, durationMonths);
  assert.equal(endDate, '2046-12-31');

  const glidePath = buildDefaultGlidePath({
    type: 'EDUCATION',
    startYear: 2027,
    targetYear: 2046,
    startDate,
    endDate,
    durationMonths,
    payoutDurationYears: 4,
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
  });

  // 20 accumulation periods (2027..2046) + 4 withdrawal periods (2047..2050)
  assert.equal(glidePath.length, 24);
  assert.equal(glidePath[19].year, 2046);
  assert.equal(glidePath[20].year, 2047);
  assert.equal(glidePath[23].year, 2050);

  const eduGoal: GoalDoc = {
    _id: 'edu-2046-2050',
    name: 'Child UG Education',
    type: 'EDUCATION',
    startYear: 2027,
    targetYear: 2046,
    startDate,
    endDate,
    durationMonths,
    durationYears: 20,
    startingCorpus: 0,
    initialMonthlySip: 10000,
    baseTargetNeed: 500000,
    inflationRate: 8,
    payoutDurationYears: 4,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2046, stepUpPercent: 8 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath,
    sipControl: {
      status: 'ACTIVE',
      currentMonthlySip: 10000,
      sipDayOfMonth: 5,
      effectiveFromDate: '2027-01-01',
      pausedFrom: null,
      pausedUntil: null,
      skippedMonths: [],
    },
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  const baseProj = calculateGoalProjection({
    goal: eduGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });

  assert.equal(baseProj.timeline?.investmentMonths, 240);
  assert.equal(baseProj.timeline?.totalSipMonths, 288);
  assert.equal(baseProj.timeline?.sipEndDate, '2050-12-31');
  assert.equal(baseProj.sipContinuesDuringDrawdown, true);
  assert.equal(baseProj.timeline?.periods.length, 20);
  assert.equal(baseProj.timeline?.drawdownPeriods.length, 4);
  assert.equal(baseProj.timeline?.drawdownPeriods[0].periodStartDate, '2047-01-01');
  assert.equal(baseProj.timeline?.drawdownPeriods[3].periodEndDate, '2050-12-31');

  const accumRows = baseProj.rows.filter((r) => r.phase === 'ACCUMULATION');
  const drawdownRows = baseProj.rows.filter((r) => r.phase === 'DRAWDOWN');
  assert.equal(accumRows.length, 20);
  assert.equal(drawdownRows.length, 4);
  assert.equal(drawdownRows[0].year, 2047);
  assert.equal(drawdownRows[3].year, 2050);

  // Education SIP inflow continues throughout the 4-year withdrawal phase; equity shifts to 0% / 100% debt
  for (let idx = 0; idx < drawdownRows.length; idx++) {
    assert.ok(drawdownRows[idx].plannedMonthlySip > 0);
    assert.ok(drawdownRows[idx].plannedYearlySip > 0);
    assert.equal(drawdownRows[idx].stepUpPercent, 8);
    assert.equal(drawdownRows[idx].targetEquityPercent, 0);
    assert.equal(drawdownRows[idx].targetDebtPercent, 100);
    if (idx > 0) {
      assert.ok(drawdownRows[idx].inflatedTargetNeed > drawdownRows[idx - 1].inflatedTargetNeed);
      assert.ok(drawdownRows[idx].plannedMonthlySip > drawdownRows[idx - 1].plannedMonthlySip);
    }
  }

  // Monthly SIP schedule continues through the end of the 4-year withdrawal window (288 SIPs total)
  const schedule = buildGoalMonthlySchedule(eduGoal, baseProj);
  assert.equal(schedule.length, 288);
  assert.equal(schedule[0].date, '2027-01-05');
  assert.equal(schedule[239].date, '2046-12-05');
  assert.equal(schedule[240].date, '2047-01-05');
  assert.equal(schedule[287].date, '2050-12-05');

  // When funded at the exact minimum SIP required, all 4 years (2047..2050) are covered cleanly
  const fundedProj = calculateGoalProjection({
    goal: {
      ...eduGoal,
      initialMonthlySip: baseProj.minStartingMonthlySipRequired,
    },
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  assert.equal(fundedProj.depletionYear, null);
  const fundedDrawdowns = fundedProj.rows.filter((r) => r.phase === 'DRAWDOWN');
  assert.equal(fundedDrawdowns[3].isDepleted, false);
  const effectiveFunded = getEffectiveGoalCoverage(fundedProj);
  assert.ok(effectiveFunded.coveragePercent >= 99.5);
  assert.ok(
    fundedDrawdowns[2].projectedCorpus + fundedDrawdowns[3].plannedYearlySip >=
      fundedDrawdowns[3].inflatedTargetNeed * 0.99
  );
  assert.ok(fundedProj.projectedCorpusAtTarget < fundedProj.requiredRetirementCorpus);

  // Severely underfunding triggers genuine depletion before finishing all 4 spend years
  const underfundedProj = calculateGoalProjection({
    goal: {
      ...eduGoal,
      initialMonthlySip: Math.max(1000, Math.round(baseProj.minStartingMonthlySipRequired * 0.4)),
    },
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  assert.notEqual(underfundedProj.depletionYear, null);
});

test('Advance lump sum lowers required monthly SIP while target goal remains constant', () => {
  const futureGoal: GoalDoc = {
    _id: 'g-lumpsum-sip',
    name: 'Home Fund',
    type: 'HOME',
    startYear: 2027,
    targetYear: 2036,
    startDate: '2027-01-01',
    endDate: '2036-12-31',
    durationMonths: 120,
    durationYears: 10,
    startingCorpus: 0,
    initialMonthlySip: 25000,
    baseTargetNeed: 3500000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2036, stepUpPercent: 8 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'HOME',
      startYear: 2027,
      targetYear: 2036,
      startDate: '2027-01-01',
      endDate: '2036-12-31',
      durationMonths: 120,
      equityReturnAssumption: 12,
      debtReturnAssumption: 7,
    }),
    sipControl: {
      status: 'ACTIVE',
      currentMonthlySip: 25000,
      sipDayOfMonth: 5,
      effectiveFromDate: '2027-01-01',
      pausedFrom: null,
      pausedUntil: null,
      skippedMonths: [],
    },
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  const baseline = calculateGoalProjection({
    goal: futureGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });

  // Adding ₹10,00,000 Equity lump sum on 2026-12-16 (in advance of Jan 2027 start)
  const solvedAfterLump = solveRequiredMonthlySipFromCurrentCorpus({
    goal: futureGoal,
    actualAnnualInflowsByYear: { 2026: 1000000 },
    actualEquityValue: 1000000,
    actualDebtValue: 0,
    effectiveDate: '2026-12-16',
    currentYear: 2026,
  });

  // Target corpus remains strictly constant while required SIP drops sharply
  assert.equal(
    solvedAfterLump.projectedWithCurrentSip.requiredRetirementCorpus,
    baseline.requiredRetirementCorpus
  );
  assert.ok(solvedAfterLump.recommendedMonthlySip < baseline.minStartingMonthlySipRequired);
  assert.ok(
    solvedAfterLump.projectedWithRecommendedSip.projectedCorpusAtTarget >=
      baseline.requiredRetirementCorpus
  );

  // Applying the optional custom SIP updates starting SIP cleanly for pre-start goal
  const customizedGoal = applySipModificationToGoal(futureGoal, {
    action: 'MODIFY',
    newMonthlySip: solvedAfterLump.recommendedMonthlySip,
    effectiveDate: solvedAfterLump.effectiveDate,
    applyForwardYears: true,
  });
  assert.equal(customizedGoal.initialMonthlySip, solvedAfterLump.recommendedMonthlySip);
  assert.equal(customizedGoal.sipControl?.currentMonthlySip, solvedAfterLump.recommendedMonthlySip);
});

test('analyzeGoalSipAlignment detects Eq/Debt drift, calculates year-end SIP adjustments, and maps per-fund holdings', () => {
  const goal: GoalDoc = {
    _id: 'g-align-ret',
    name: 'Retirement',
    type: 'RETIREMENT',
    startYear: 2027,
    targetYear: 2046,
    startDate: '2027-01-01',
    endDate: '2046-12-31',
    durationMonths: 240,
    durationYears: 20,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 30000,
    baseTargetNeed: 900000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2046, stepUpPercent: 8 }],
    equityReturnAssumption: 11.5,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: [
      {
        year: 2027,
        equityPercent: 60,
        debtPercent: 40,
        equityReturnPercent: 11.5,
        debtReturnPercent: 7,
      },
      {
        year: 2028,
        equityPercent: 60,
        debtPercent: 40,
        equityReturnPercent: 11.5,
        debtReturnPercent: 7,
      },
    ],
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  // Holdings: ₹7.5L Eq (75%) + ₹2.5L Debt (25%) -> 15% overweight equity vs 60/40 target
  const holdings: ComputedHolding[] = [
    {
      key: 'h-eq-1',
      goalId: 'g-align-ret',
      goalName: 'Retirement',
      goalType: 'RETIREMENT',
      fundHouse: 'PPFAS Mutual Fund',
      schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth',
      folioNumber: '11647211',
      isin: '',
      fundType: 'EQUITY',
      assetClass: 'EQUITY',
      category: 'Flexi Cap',
      status: 'ACTIVE',
      totalInvestedRaw: 650000,
      netInvested: 650000,
      totalRedeemedAmount: 0,
      remainingUnits: 8000,
      averageCostNav: 81.25,
      currentNav: 93.75,
      currentValue: 750000,
      realizedGains: 0,
      unrealizedGains: 100000,
      totalGains: 100000,
      returnPercent: 15.38,
      notes: '',
    },
    {
      key: 'h-dt-1',
      goalId: 'g-align-ret',
      goalName: 'Retirement',
      goalType: 'RETIREMENT',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Arbitrage Fund Direct Growth',
      folioNumber: '22334455',
      isin: '',
      fundType: 'DEBT',
      assetClass: 'DEBT',
      category: 'Arbitrage',
      status: 'ACTIVE',
      totalInvestedRaw: 240000,
      netInvested: 240000,
      totalRedeemedAmount: 0,
      remainingUnits: 20000,
      averageCostNav: 12,
      currentNav: 12.5,
      currentValue: 250000,
      realizedGains: 0,
      unrealizedGains: 10000,
      totalGains: 10000,
      returnPercent: 4.17,
      notes: '',
    },
  ];

  // Automated SIP schedules: ₹24k/mo Equity + ₹6k/mo Debt (80E / 20D)
  // First schedule intentionally carries generic portfolioName "Retirement Equity Portfolio"
  const schedules: SipScheduleDoc[] = [
    {
      _id: 'sip-eq',
      ownerId: 'test-owner',
      goalId: 'g-align-ret',
      portfolioName: 'Retirement Equity Portfolio',
      fundHouse: 'PPFAS Mutual Fund',
      schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth',
      folioNumber: '11647211',
      assetAllocation: 'EQUITY',
      fundType: 'EQUITY',
      amount: 24000,
      dayOfMonth: 5,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
    {
      _id: 'sip-dt',
      ownerId: 'test-owner',
      goalId: 'g-align-ret',
      portfolioName: 'Retirement Debt Portfolio',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Arbitrage Fund Direct Growth',
      folioNumber: '22334455',
      assetAllocation: 'DEBT',
      fundType: 'DEBT',
      amount: 6000,
      dayOfMonth: 5,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
  ];

  // Shared helper must replace generic "Retirement Equity Portfolio" with the Fund Name
  assert.equal(
    resolveScheduleFundName({
      goalName: 'Retirement',
      portfolioName: 'Retirement Equity Portfolio',
      schemeName: 'Retirement Equity SIP',
      folioNumber: '11647211',
      goalHoldings: holdings,
      goalId: 'g-align-ret',
    }),
    'Parag Parikh Flexi Cap Fund Direct Growth'
  );

  const projection = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 750000,
    actualDebtValue: 250000,
    currentYear: 2026,
  });

  const analysis = analyzeGoalSipAlignment({
    goal,
    projection,
    sipSchedules: schedules,
    holdings,
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });

  assert.equal(analysis.analysisYear, 2027);
  assert.equal(analysis.rebalanceHorizonMonths, 12);
  assert.equal(analysis.scheduledMonthlyTotal, 30000);
  assert.equal(analysis.scheduledEquityMonthly, 24000);
  assert.equal(analysis.scheduledDebtMonthly, 6000);
  assert.equal(analysis.scheduledEquityPercent, 80);
  assert.equal(analysis.scheduledDebtPercent, 20);
  assert.equal(analysis.alignmentStatus, 'NEEDS_ADJUSTMENT');

  // At 2027 year-end: corpus = ₹10L + ₹3.6L = ₹13.6L; 60% Eq = ₹8.16L -> need ₹66k Eq SIP = ₹5,500/mo Eq + ₹24,500/mo Debt
  assert.equal(analysis.recommendedEquityMonthly, 5500);
  assert.equal(analysis.recommendedDebtMonthly, 24500);
  assert.equal(analysis.equityDeltaMonthly, -18500);
  assert.equal(analysis.debtDeltaMonthly, 18500);
  assert.equal(analysis.projectedYearEndWithAdjustedSip.driftPercent, 0);
  assert.ok(analysis.projectedYearEndWithCurrentSip.driftPercent > 15);

  // Per-fund holdings map accurately reflects held amounts and SIP inflows
  assert.equal(analysis.fundHoldings.length, 2);
  assert.equal(analysis.fundHoldings[0].schemeName, 'Parag Parikh Flexi Cap Fund Direct Growth');
  assert.equal(analysis.fundHoldings[0].currentValue, 750000);
  assert.equal(analysis.fundHoldings[0].holdingSharePercent, 75);
  assert.equal(analysis.fundHoldings[0].monthlySipAmount, 24000);
  assert.equal(analysis.fundHoldings[1].schemeName, 'HDFC Arbitrage Fund Direct Growth');
  assert.equal(analysis.fundHoldings[1].currentValue, 250000);
  assert.equal(analysis.fundHoldings[1].monthlySipAmount, 6000);

  // Already aligned portfolio & SIP reports ALIGNED
  const alignedSchedules: SipScheduleDoc[] = [
    { ...schedules[0], amount: 18000 },
    { ...schedules[1], amount: 12000 },
  ];
  const alignedProj = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 600000,
    actualDebtValue: 400000,
    currentYear: 2026,
  });
  const alignedAnalysis = analyzeGoalSipAlignment({
    goal,
    projection: alignedProj,
    sipSchedules: alignedSchedules,
    holdings: [
      { ...holdings[0], currentValue: 600000 },
      { ...holdings[1], currentValue: 400000 },
    ],
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });
  assert.equal(alignedAnalysis.alignmentStatus, 'ALIGNED');
});

test('5 holdings sharing the same AMC folio receive exact automated SIP amounts without cross-fund theft', () => {
  const goal: GoalDoc = {
    _id: 'g-5funds',
    name: 'Retirement',
    type: 'RETIREMENT',
    startYear: 2027,
    targetYear: 2046,
    startDate: '2027-01-01',
    endDate: '2046-12-31',
    durationMonths: 240,
    durationYears: 20,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 30000,
    baseTargetNeed: 900000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2046, stepUpPercent: 8 }],
    equityReturnAssumption: 11.5,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'RETIREMENT',
      startYear: 2027,
      targetYear: 2046,
      startDate: '2027-01-01',
      endDate: '2046-12-31',
      durationMonths: 240,
      currentAge: 35,
      retirementAge: 55,
      lifeExpectancy: 85,
      equityReturnAssumption: 11.5,
      debtReturnAssumption: 7,
    }),
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  const makeHolding = (
    key: string,
    schemeName: string,
    folioNumber: string,
    assetClass: 'EQUITY' | 'DEBT',
    currentValue: number
  ): ComputedHolding => ({
    key,
    goalId: 'g-5funds',
    goalName: 'Retirement',
    goalType: 'RETIREMENT',
    fundHouse: 'HDFC Mutual Fund',
    schemeName,
    folioNumber,
    isin: '',
    fundType: assetClass,
    assetClass,
    category: assetClass === 'EQUITY' ? 'Equity' : 'Debt',
    status: 'ACTIVE',
    totalInvestedRaw: currentValue,
    netInvested: currentValue,
    totalRedeemedAmount: 0,
    remainingUnits: currentValue / 10,
    averageCostNav: 10,
    currentNav: 10,
    currentValue,
    realizedGains: 0,
    unrealizedGains: 0,
    totalGains: 0,
    returnPercent: 0,
    notes: '',
  });

  // 4 of 5 funds share the EXACT same folio '11647211'
  const fiveHoldings: ComputedHolding[] = [
    makeHolding('h1', 'HDFC Flexi Cap Fund Direct Plan Growth', '11647211', 'EQUITY', 500000),
    makeHolding('h2', 'HDFC Mid-Cap Opportunities Fund Direct Plan Growth', '11647211', 'EQUITY', 300000),
    makeHolding('h3', 'HDFC Nifty 50 Index Fund Direct Plan Growth', '11647211', 'EQUITY', 200000),
    makeHolding('h4', 'HDFC Arbitrage Fund Direct Plan Growth', '11647211', 'DEBT', 150000),
    makeHolding('h5', 'Public Provident Fund (PPF)', 'PPF', 'DEBT', 100000),
  ];

  // Active automated SIPs target ONLY h2 (Mid-Cap, short name + AUTO-SIP folio) & h4 (Arbitrage, folio 11647211)
  const schedules: SipScheduleDoc[] = [
    {
      _id: 's-mid',
      ownerId: 'test-owner',
      goalId: 'g-5funds',
      portfolioName: 'Retirement Equity Portfolio',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Mid-Cap Opportunities',
      folioNumber: 'AUTO-SIP',
      assetAllocation: 'EQUITY',
      fundType: 'EQUITY',
      amount: 15000,
      dayOfMonth: 5,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
    {
      _id: 's-arb',
      ownerId: 'test-owner',
      goalId: 'g-5funds',
      portfolioName: 'HDFC Arbitrage Fund Direct Plan Growth',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Arbitrage Fund Direct Plan Growth',
      folioNumber: '11647211',
      assetAllocation: 'DEBT',
      fundType: 'DEBT',
      amount: 10000,
      dayOfMonth: 10,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
  ];

  const proj = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 1000000,
    actualDebtValue: 250000,
    currentYear: 2026,
  });

  const analysis = analyzeGoalSipAlignment({
    goal,
    projection: proj,
    sipSchedules: schedules,
    holdings: fiveHoldings,
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });

  assert.equal(analysis.fundHoldings.length, 5);
  assert.equal(analysis.scheduledMonthlyTotal, 25000);
  const byKey = new Map(analysis.fundHoldings.map((f) => [f.key, f.monthlySipAmount]));
  // h1 must NOT steal h2 or h4's SIP even though it's the largest holding in folio 11647211
  assert.equal(byKey.get('h1'), 0);
  assert.equal(byKey.get('h2'), 15000);
  assert.equal(byKey.get('h3'), 0);
  assert.equal(byKey.get('h4'), 10000);
  assert.equal(byKey.get('h5'), 0);
});

test('adjusting Equity/Debt ratio after creation realigns SIP to hit constant target corpus with tiered stepUpSchedule', () => {
  const stepUpSchedule = [
    { fromYear: 2028, toYear: 2036, stepUpPercent: 10 },
    { fromYear: 2037, toYear: 2046, stepUpPercent: 6 },
  ];

  const baseGoal: GoalDoc = {
    _id: 'goal-ratio-align',
    name: 'Ratio Realignment Retirement',
    type: 'RETIREMENT',
    startYear: 2027,
    targetYear: 2046,
    startDate: '2027-01-01',
    endDate: '2046-12-31',
    durationMonths: 240,
    durationYears: 20,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 35000,
    baseTargetNeed: 900000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule,
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'RETIREMENT',
      startYear: 2027,
      targetYear: 2046,
      startDate: '2027-01-01',
      endDate: '2046-12-31',
      durationMonths: 240,
      currentAge: 35,
      retirementAge: 55,
      lifeExpectancy: 85,
      equityReturnAssumption: 12,
      debtReturnAssumption: 7,
    }).map((entry) => ({
      ...entry,
      equityPercent: 70,
      debtPercent: 30,
    })),
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  const baselineSolve = solveRequiredMonthlySipFromCurrentCorpus({
    goal: baseGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    effectiveDate: '2027-01-01',
    currentYear: 2026,
  });
  const alignedBaselineGoal = applySipModificationToGoal(baseGoal, {
    action: 'MODIFY',
    newMonthlySip: baselineSolve.recommendedMonthlySip,
    effectiveDate: '2027-01-01',
    applyForwardYears: true,
  });
  const baselineProj = calculateGoalProjection({
    goal: alignedBaselineGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });

  const targetCorpus = baselineProj.requiredRetirementCorpus;
  assert.ok(baselineProj.projectedCorpusAtTarget >= targetCorpus);
  assert.equal(baselineProj.depletionYear, null);

  // 1. Lower accumulation-phase Equity from 70% to 40% (more Debt -> lower blended return -> SIP must align UPWARD)
  const conservativeGoal: GoalDoc = {
    ...alignedBaselineGoal,
    glidePath: alignedBaselineGoal.glidePath.map((row) =>
      row.year <= alignedBaselineGoal.targetYear
        ? { ...row, equityPercent: 40, debtPercent: 60 }
        : row
    ),
  };
  const conservativeSolve = solveRequiredMonthlySipFromCurrentCorpus({
    goal: conservativeGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    effectiveDate: '2027-01-01',
    currentYear: 2026,
  });
  assert.ok(
    conservativeSolve.recommendedMonthlySip > baselineSolve.recommendedMonthlySip,
    `Expected conservative 40/60 SIP (${conservativeSolve.recommendedMonthlySip}) > 70/30 SIP (${baselineSolve.recommendedMonthlySip})`
  );

  const alignedConservativeGoal = applySipModificationToGoal(conservativeGoal, {
    action: 'MODIFY',
    newMonthlySip: conservativeSolve.recommendedMonthlySip,
    effectiveDate: '2027-01-01',
    applyForwardYears: true,
  });
  assert.equal(alignedConservativeGoal.initialMonthlySip, conservativeSolve.recommendedMonthlySip);
  assert.equal(
    alignedConservativeGoal.sipControl?.currentMonthlySip,
    conservativeSolve.recommendedMonthlySip
  );
  assert.deepEqual(alignedConservativeGoal.stepUpSchedule, stepUpSchedule);

  const conservativeProj = calculateGoalProjection({
    goal: alignedConservativeGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  // Verify tiered step-up (10% in tier 1, 6% in tier 2) is applied cleanly on aligned SIP
  const sip2027 = conservativeProj.rows.find((r) => r.year === 2027)?.plannedMonthlySip;
  const sip2028 = conservativeProj.rows.find((r) => r.year === 2028)?.plannedMonthlySip;
  const sip2036 = conservativeProj.rows.find((r) => r.year === 2036)?.plannedMonthlySip;
  const sip2037 = conservativeProj.rows.find((r) => r.year === 2037)?.plannedMonthlySip;
  assert.equal(sip2027, conservativeSolve.recommendedMonthlySip);
  assert.equal(sip2028, Math.round((sip2027 ?? 0) * 1.1));
  assert.equal(sip2037, Math.round((sip2036 ?? 0) * 1.06));

  assert.equal(conservativeProj.requiredRetirementCorpus, targetCorpus);
  assert.ok(conservativeProj.projectedCorpusAtTarget >= targetCorpus);
  assert.equal(conservativeProj.depletionYear, null);

  // 2. Raise accumulation-phase Equity from 40% to 80% (higher blended return -> SIP must align DOWNWARD)
  const aggressiveGoal: GoalDoc = {
    ...alignedConservativeGoal,
    glidePath: alignedConservativeGoal.glidePath.map((row) =>
      row.year <= alignedConservativeGoal.targetYear
        ? { ...row, equityPercent: 80, debtPercent: 20 }
        : row
    ),
  };
  const aggressiveSolve = solveRequiredMonthlySipFromCurrentCorpus({
    goal: aggressiveGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    effectiveDate: '2027-01-01',
    currentYear: 2026,
  });
  assert.ok(
    aggressiveSolve.recommendedMonthlySip < baselineSolve.recommendedMonthlySip &&
      aggressiveSolve.recommendedMonthlySip < conservativeSolve.recommendedMonthlySip,
    `Expected aggressive 80/20 SIP (${aggressiveSolve.recommendedMonthlySip}) < 70/30 (${baselineSolve.recommendedMonthlySip}) < 40/60 (${conservativeSolve.recommendedMonthlySip})`
  );

  const alignedAggressiveGoal = applySipModificationToGoal(aggressiveGoal, {
    action: 'MODIFY',
    newMonthlySip: aggressiveSolve.recommendedMonthlySip,
    effectiveDate: '2027-01-01',
    applyForwardYears: true,
  });
  assert.deepEqual(alignedAggressiveGoal.stepUpSchedule, stepUpSchedule);
  const aggressiveProj = calculateGoalProjection({
    goal: alignedAggressiveGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  assert.equal(aggressiveProj.requiredRetirementCorpus, targetCorpus);
  assert.ok(aggressiveProj.projectedCorpusAtTarget >= targetCorpus);
  assert.equal(aggressiveProj.depletionYear, null);
});

test('aggregateGoalPeriodBreakdown separates lump sums from SIPs and resolveCurrentYearActualSip targets current year alone', () => {
  const goal: GoalDoc = {
    _id: 'g-ret-2027',
    name: 'Retirement',
    type: 'RETIREMENT',
    startYear: 2027,
    targetYear: 2049,
    startDate: '2027-01-01',
    endDate: '2049-12-31',
    durationMonths: 276,
    durationYears: 23,
    currentAge: 32,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 40000,
    baseTargetNeed: 900000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2049, stepUpPercent: 8 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'RETIREMENT',
      startYear: 2027,
      targetYear: 2049,
      startDate: '2027-01-01',
      endDate: '2049-12-31',
      durationMonths: 276,
      currentAge: 32,
      retirementAge: 55,
      lifeExpectancy: 85,
      equityReturnAssumption: 12,
      debtReturnAssumption: 7,
    }),
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  };

  const invs: InvestmentDoc[] = [
    {
      _id: 'ls-pre',
      date: '2026-12-16',
      goalId: 'g-ret-2027',
      fundHouse: 'Government of India (PPF)',
      fundType: 'PPF',
      category: 'PPF',
      schemeName: 'Public Provident Fund (PPF)',
      folioNumber: 'PPF',
      isin: '',
      transactionType: 'PURCHASE',
      amount: 150000,
      units: 15000,
      nav: 10,
      accountHolder: 'Primary',
      notes: 'Lump Sum PPF Contribution',
      source: 'MANUAL',
    },
    {
      _id: 'ls-2027',
      date: '2027-03-10',
      goalId: 'g-ret-2027',
      fundHouse: 'HDFC Mutual Fund',
      fundType: 'EQUITY',
      category: 'Equity',
      schemeName: 'HDFC Flexi Cap Fund',
      folioNumber: '11647211',
      isin: '',
      transactionType: 'PURCHASE',
      amount: 200000,
      units: 2000,
      nav: 100,
      accountHolder: 'Primary',
      notes: 'Bonus top-up',
      source: 'MANUAL',
    },
    {
      _id: 'ls-2030',
      date: '2030-05-01',
      goalId: 'g-ret-2027',
      fundHouse: 'EPFO (EPF)',
      fundType: 'EPF',
      category: 'EPF',
      schemeName: 'Employee Provident Fund (EPF)',
      folioNumber: 'EPF',
      isin: '',
      transactionType: 'PURCHASE',
      amount: 300000,
      units: 30000,
      nav: 10,
      accountHolder: 'Primary',
      notes: 'EPF credit',
      source: 'MANUAL',
    },
    {
      _id: 'open-bal',
      date: '2026-01-01',
      goalId: 'g-ret-2027',
      fundHouse: 'HDFC Mutual Fund',
      fundType: 'EQUITY',
      category: 'Equity',
      schemeName: 'HDFC Flexi Cap Fund',
      folioNumber: '11647211',
      isin: '',
      transactionType: 'OPENING_BALANCE',
      amount: 500000,
      units: 5000,
      nav: 100,
      accountHolder: 'Primary',
      notes: 'CAMS opening balance',
      source: 'CAMS_AI',
    },
  ];

  const breakdown = aggregateGoalPeriodBreakdown(goal, invs, 'g-ret-2027');
  // Pre-start 2026 lump sum surfaces on Period 1 (2027) alongside 2027 lump sum; OPENING_BALANCE excluded
  assert.equal(breakdown.lumpSumAddedByYear[2027], 350000);
  assert.equal(breakdown.preStartLumpSumByYear[2027], 150000);
  assert.equal(breakdown.lumpSumAddedByYear[2030], 300000);
  assert.equal(breakdown.totalLumpSumAdded, 650000);

  const proj = calculateGoalProjection({
    goal,
    actualAnnualInflowsByYear: breakdown.totalInflowsByYear,
    actualEquityValue: 700000,
    actualDebtValue: 150000,
    currentYear: 2026,
    lumpSumAddedByYear: breakdown.lumpSumAddedByYear,
    preStartLumpSumByYear: breakdown.preStartLumpSumByYear,
  });

  const row2027 = proj.rows.find((r) => r.year === 2027)!;
  const row2028 = proj.rows.find((r) => r.year === 2028)!;
  const row2030 = proj.rows.find((r) => r.year === 2030)!;
  // Planned Goal SIP steps up per tier (40000 -> 43200 in 2028)
  assert.equal(row2027.plannedMonthlySip, 40000);
  assert.equal(row2028.plannedMonthlySip, 43200);
  assert.equal(row2027.lumpSumAdded, 350000);
  assert.equal(row2027.preStartLumpSumAdded, 150000);
  assert.equal(row2028.lumpSumAdded, 0);
  assert.equal(row2030.lumpSumAdded, 300000);

  const schedules: SipScheduleDoc[] = [
    {
      _id: 's-2027-eq',
      ownerId: 'test-owner',
      goalId: 'g-ret-2027',
      portfolioName: 'HDFC Mid-Cap',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Mid-Cap Opportunities',
      folioNumber: '11647211',
      assetAllocation: 'EQUITY',
      fundType: 'EQUITY',
      amount: 15000,
      dayOfMonth: 5,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
    {
      _id: 's-2027-dt',
      ownerId: 'test-owner',
      goalId: 'g-ret-2027',
      portfolioName: 'HDFC Arbitrage',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Arbitrage Fund',
      folioNumber: '11647211',
      assetAllocation: 'DEBT',
      fundType: 'DEBT',
      amount: 10000,
      dayOfMonth: 10,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
    {
      _id: 's-future-2028-ignored',
      ownerId: 'test-owner',
      goalId: 'g-ret-2027',
      portfolioName: 'Future Schedule',
      fundHouse: 'HDFC Mutual Fund',
      schemeName: 'HDFC Flexi Cap Fund',
      folioNumber: '11647211',
      assetAllocation: 'EQUITY',
      fundType: 'EQUITY',
      amount: 99000,
      dayOfMonth: 5,
      startDate: '2028-01-01',
      endDate: '2028-12-31',
      frequency: 'MONTHLY',
      status: 'ACTIVE',
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      notes: '',
      createdAt: '2026-12-16',
      updatedAt: '2026-12-16',
    },
  ];

  // Lump sums NEVER leak into current-year actual SIP; 2028 schedule NEVER leaks into 2027
  const resolved = resolveCurrentYearActualSip({
    goal,
    rows: proj.rows,
    sipSchedules: schedules,
    periodBreakdown: breakdown,
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });
  assert.equal(resolved.currentYearRowYear, 2027);
  assert.equal(resolved.fetchedCurrentYearMonthlySip, 25000);
  assert.equal(resolved.scheduledCurrentYearMonthlySip, 25000);
  assert.equal(resolved.executedSipMonthly, 0);

  // Without automated schedules, falls back to executed SIP transactions (not lump sums)
  const invsWithSip: InvestmentDoc[] = [
    ...invs,
    {
      _id: 'sip-2027-1',
      date: '2027-01-05',
      goalId: 'g-ret-2027',
      fundHouse: 'HDFC Mutual Fund',
      fundType: 'EQUITY',
      category: 'Equity',
      schemeName: 'HDFC Mid-Cap Opportunities',
      folioNumber: '11647211',
      isin: '',
      transactionType: 'SIP',
      amount: 18000,
      units: 180,
      nav: 100,
      accountHolder: 'Primary',
      notes: '',
      source: 'MANUAL',
    },
  ];
  const executedOnly = resolveCurrentYearActualSip({
    goal,
    rows: proj.rows,
    sipSchedules: [],
    periodBreakdown: aggregateGoalPeriodBreakdown(goal, invsWithSip, 'g-ret-2027'),
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });
  assert.equal(executedOnly.currentYearRowYear, 2027);
  assert.equal(executedOnly.fetchedCurrentYearMonthlySip, 18000);
});

test('buildGoalYearlyCheckSummary validates each fund against Equity/Debt benchmarks and solves next-year fix', () => {
  // 1. XIRR guards short periods (<180d) and computes exact annual CAGR on >=180d
  assert.equal(
    computeAnnualizedXirr([
      { date: '2026-11-01', amount: -100000 },
      { date: '2026-12-16', amount: 102000 },
    ]),
    null
  );
  const oneYrXirr = computeAnnualizedXirr([
    { date: '2025-12-16', amount: -100000 },
    { date: '2026-12-16', amount: 112000 },
  ]);
  assert.ok(oneYrXirr !== null && Math.abs(oneYrXirr - 12) < 0.1);

  const goal: GoalDoc = {
    _id: 'g-check',
    name: 'Retirement Check',
    type: 'RETIREMENT',
    startYear: 2026,
    targetYear: 2045,
    startDate: '2026-01-01',
    endDate: '2045-12-31',
    durationMonths: 240,
    durationYears: 20,
    currentAge: 35,
    retirementAge: 55,
    lifeExpectancy: 85,
    startingCorpus: 0,
    initialMonthlySip: 35000,
    baseTargetNeed: 800000,
    inflationRate: 6,
    payoutDurationYears: 1,
    stepUpSchedule: [{ fromYear: 2026, toYear: 2045, stepUpPercent: 8 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'RETIREMENT',
      startYear: 2026,
      targetYear: 2045,
      startDate: '2026-01-01',
      endDate: '2045-12-31',
      durationMonths: 240,
      currentAge: 35,
      retirementAge: 55,
      lifeExpectancy: 85,
      equityReturnAssumption: 12,
      debtReturnAssumption: 7,
    }),
    createdAt: '2026-01-01',
    updatedAt: '2026-12-16',
  };

  const makeHolding = (
    key: string,
    schemeName: string,
    assetClass: 'EQUITY' | 'DEBT',
    netInvested: number,
    currentValue: number
  ): ComputedHolding => ({
    key,
    goalId: 'g-check',
    goalName: 'Retirement Check',
    goalType: 'RETIREMENT',
    fundHouse: 'HDFC Mutual Fund',
    fundType: assetClass,
    assetClass,
    category: assetClass === 'EQUITY' ? 'Equity' : 'Debt',
    schemeName,
    folioNumber: '11647211',
    isin: '',
    status: 'ACTIVE',
    totalInvestedRaw: netInvested,
    netInvested,
    totalRedeemedAmount: 0,
    remainingUnits: currentValue / 10,
    averageCostNav: 10,
    currentNav: 10,
    currentValue,
    realizedGains: 0,
    unrealizedGains: currentValue - netInvested,
    totalGains: currentValue - netInvested,
    returnPercent: Number((((currentValue - netInvested) / netInvested) * 100).toFixed(2)),
    notes: '',
  });

  // Equity Fund A (+16% beat 12%), Equity Fund B (+7% lagged 12%), Debt Fund C (+7.5% beat 7%)
  const holdings: ComputedHolding[] = [
    makeHolding('eq-beat', 'Parag Parikh Flexi Cap', 'EQUITY', 100000, 116000),
    makeHolding('eq-lag', 'HDFC Underperformer Fund', 'EQUITY', 100000, 107000),
    makeHolding('dt-beat', 'HDFC Arbitrage Fund', 'DEBT', 100000, 107500),
  ];

  const invs: InvestmentDoc[] = [
    {
      _id: 'i1',
      date: '2025-12-15',
      goalId: 'g-check',
      fundHouse: 'PPFAS',
      fundType: 'EQUITY',
      category: 'Equity',
      schemeName: 'Parag Parikh Flexi Cap',
      folioNumber: '11647211',
      isin: '',
      transactionType: 'PURCHASE',
      amount: 100000,
      units: 10000,
      nav: 10,
      accountHolder: 'Primary',
      notes: '',
      source: 'MANUAL',
    },
    {
      _id: 'i2',
      date: '2025-12-15',
      goalId: 'g-check',
      fundHouse: 'HDFC',
      fundType: 'EQUITY',
      category: 'Equity',
      schemeName: 'HDFC Underperformer Fund',
      folioNumber: '11647211',
      isin: '',
      transactionType: 'PURCHASE',
      amount: 100000,
      units: 10000,
      nav: 10,
      accountHolder: 'Primary',
      notes: '',
      source: 'MANUAL',
    },
    {
      _id: 'i3',
      date: '2025-12-15',
      goalId: 'g-check',
      fundHouse: 'HDFC',
      fundType: 'DEBT',
      category: 'Debt',
      schemeName: 'HDFC Arbitrage Fund',
      folioNumber: '11647211',
      isin: '',
      transactionType: 'PURCHASE',
      amount: 100000,
      units: 10000,
      nav: 10,
      accountHolder: 'Primary',
      notes: '',
      source: 'MANUAL',
    },
  ];

  const emptySnapshots: PortfolioSnapshotDoc[] = [];

  // Validate per-fund benchmark checks (12% Eq, 7% Debt)
  const evals = evaluateGoalFundsForYear({
    goal,
    holdings,
    investments: invs,
    redemptions: [],
    snapshots: emptySnapshots,
    sipSchedules: [],
    checkYear: 2026,
    equityBenchmarkPercent: 12,
    debtBenchmarkPercent: 7,
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });
  const byKey = new Map(evals.map((e) => [e.holdingKey, e]));
  assert.equal(byKey.get('eq-beat')?.verdict, 'BEAT');
  assert.equal(byKey.get('eq-lag')?.verdict, 'LAGGED');
  assert.equal(byKey.get('dt-beat')?.verdict, 'BEAT');

  // Check Goal vs 2026 Yearly Plan and compute Next Year (2027) catch-up fix
  const check = buildGoalYearlyCheckSummary({
    goal,
    holdings,
    investments: invs,
    redemptions: [],
    snapshots: emptySnapshots,
    sipSchedules: [],
    checkYear: 2026,
    equityBenchmarkPercent: 12,
    debtBenchmarkPercent: 7,
    currentDate: new Date('2026-12-16T00:00:00Z'),
  });

  assert.equal(check.checkYear, 2026);
  assert.equal(check.nextYear, 2027);
  assert.equal(check.hasNextYearInPlan, true);
  assert.equal(check.beatCount, 2);
  assert.equal(check.laggedCount, 1);
  assert.equal(check.overallStatus, 'NEEDS_FIX');
  assert.ok(check.projectedCoverageWithFixPct >= 100);
});

test('Goal creation MIN SIP solver hits >= 100% target corpus without depletion across 4-year Education spend & opening balances', () => {
  const stepUpSchedule = [
    { fromYear: 2027, toYear: 2037, stepUpPercent: 10 },
    { fromYear: 2038, toYear: 2043, stepUpPercent: 4 },
    { fromYear: 2044, toYear: 2047, stepUpPercent: 0 },
  ];

  const baseGoal: GoalDoc = {
    _id: 'g-edu-min-sip',
    name: "Child's Education",
    type: 'EDUCATION',
    startYear: 2027,
    targetYear: 2043,
    startDate: '2027-01-01',
    endDate: '2043-12-31',
    durationMonths: 204,
    durationYears: 17,
    startingCorpus: 100000,
    startingEquityCorpus: 70000,
    startingDebtCorpus: 30000,
    initialMonthlySip: 0,
    baseTargetNeed: 400000,
    inflationRate: 10,
    payoutDurationYears: 4,
    stepUpSchedule,
    equityReturnAssumption: 11,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'EDUCATION',
      startYear: 2027,
      targetYear: 2043,
      startDate: '2027-01-01',
      endDate: '2043-12-31',
      durationMonths: 204,
      payoutDurationYears: 4,
      equityReturnAssumption: 11,
      debtReturnAssumption: 7,
    }),
    createdAt: '',
    updatedAt: '',
  };

  // Wizard preview passes actualEquityValue=0, actualDebtValue=0 because startingCorpus is Year 1 opening balance
  const solveRun = calculateGoalProjection({
    goal: baseGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });

  assert.ok(solveRun.minStartingMonthlySipRequired > 0);

  // Applying MIN SIP must hit >= 100% effective coverage with ZERO depletion at 2047
  const atMinSipProj = calculateGoalProjection({
    goal: { ...baseGoal, initialMonthlySip: solveRun.minStartingMonthlySipRequired },
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  const coverage = getEffectiveGoalCoverage(atMinSipProj);
  assert.equal(atMinSipProj.depletionYear, null);
  assert.ok(
    coverage.effectiveProjectedCorpus >= coverage.targetCorpus,
    `Expected effective corpus (${coverage.effectiveProjectedCorpus}) >= target (${coverage.targetCorpus})`
  );
  assert.ok(coverage.coveragePercent >= 100, `Expected >= 100% cover, got ${coverage.coveragePercent}`);
  const finalDrawdownRow = atMinSipProj.rows[atMinSipProj.rows.length - 1];
  assert.ok(finalDrawdownRow.actualOrAnchoredCorpus >= 0);

  // Even 1 rupee below min SIP must show a shortfall or depletion (tightness proof)
  const belowMinProj = calculateGoalProjection({
    goal: { ...baseGoal, initialMonthlySip: Math.max(0, solveRun.minStartingMonthlySipRequired - 1) },
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  const belowLast = belowMinProj.rows[belowMinProj.rows.length - 1];
  assert.ok(belowLast.actualOrAnchoredCorpus < finalDrawdownRow.actualOrAnchoredCorpus);
});

test('Emergency fund already at goal amount requires zero SIP when return covers inflation and supports lump-sum or inflation SIP when return trails inflation', () => {
  const buildEmergency = (debtRet: number, mode: 'ANNUAL_LUMP_SUM' | 'AUTO_INFLATION_SIP', initSip = 0): GoalDoc => ({
    _id: 'g-emerg-reached',
    name: 'Emergency Fund',
    type: 'EMERGENCY',
    startYear: 2027,
    targetYear: 2031,
    startDate: '2027-01-01',
    endDate: '2031-12-31',
    durationMonths: 60,
    durationYears: 5,
    startingCorpus: 900000,
    startingEquityCorpus: 0,
    startingDebtCorpus: 900000,
    initialMonthlySip: initSip,
    baseTargetNeed: 900000,
    inflationRate: 6,
    payoutDurationYears: 1,
    emergencyTopUpMode: mode,
    stepUpSchedule: [{ fromYear: 2027, toYear: 2031, stepUpPercent: 0 }],
    equityReturnAssumption: 0,
    debtReturnAssumption: debtRet,
    rebalanceDriftThreshold: 5,
    glidePath: buildDefaultGlidePath({
      type: 'EMERGENCY',
      startYear: 2027,
      targetYear: 2031,
      startDate: '2027-01-01',
      endDate: '2031-12-31',
      durationMonths: 60,
      equityReturnAssumption: 0,
      debtReturnAssumption: debtRet,
    }),
    createdAt: '2026-12-16',
    updatedAt: '2026-12-16',
  });

  // 1. Return (7%) >= Inflation (6%): zero SIP & zero top-up needed across all years
  const selfSustaining = calculateGoalProjection({
    goal: buildEmergency(7, 'ANNUAL_LUMP_SUM', 0),
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  assert.equal(selfSustaining.minStartingMonthlySipRequired, 0);
  assert.equal(selfSustaining.emergencyStatus?.isGoalAmountReached, true);
  assert.equal(selfSustaining.emergencyStatus?.returnCoversInflation, true);
  assert.equal(selfSustaining.emergencyStatus?.annualInflationTopUp, 0);
  assert.ok(getEffectiveGoalCoverage(selfSustaining).coveragePercent >= 100);

  // 2. Return (4.5%) < Inflation (6%) in ANNUAL_LUMP_SUM mode: 0 recurring SIP, exact annual top-up lump sum
  const lumpMode = calculateGoalProjection({
    goal: buildEmergency(4.5, 'ANNUAL_LUMP_SUM', 0),
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  assert.equal(lumpMode.minStartingMonthlySipRequired, 0);
  assert.equal(lumpMode.emergencyStatus?.isGoalAmountReached, true);
  assert.equal(lumpMode.emergencyStatus?.returnCoversInflation, false);
  // Year 1 gap = 954000 - 900000*1.045 = 13500 -> start-of-year top-up = ceil(13500 / 1.045) = 12919
  assert.equal(lumpMode.rows[0].inflationTopUpNeeded, 12919);
  assert.ok((lumpMode.emergencyStatus?.monthlyInflationTopUpSip ?? 0) > 0);
  assert.ok(getEffectiveGoalCoverage(lumpMode).coveragePercent >= 100);

  // 3. Return (4.5%) < Inflation (6%) in AUTO_INFLATION_SIP mode: small ongoing SIP maintains every year >= inflated target
  const sipBaseline = calculateGoalProjection({
    goal: buildEmergency(4.5, 'AUTO_INFLATION_SIP', 0),
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  const requiredInfSip = sipBaseline.minStartingMonthlySipRequired;
  assert.ok(requiredInfSip > 0 && requiredInfSip < 2000);

  const sipFunded = calculateGoalProjection({
    goal: buildEmergency(4.5, 'AUTO_INFLATION_SIP', requiredInfSip),
    actualAnnualInflowsByYear: {},
    actualEquityValue: 0,
    actualDebtValue: 0,
    currentYear: 2026,
  });
  assert.ok(getEffectiveGoalCoverage(sipFunded).coveragePercent >= 100);
  for (const row of sipFunded.rows) {
    assert.ok(
      row.actualOrAnchoredCorpus >= row.minimumCorpusRequired,
      `Expected Year ${row.year} corpus (${row.actualOrAnchoredCorpus}) >= ${row.minimumCorpusRequired}`
    );
  }
});

test('CUSTOM completed savings goal stores existing corpus with ₹0 monthly SIP and 0 shortfall', () => {
  const startDate = '2026-01-01';
  const endDate = '2035-12-31';
  const completedGoal: GoalDoc = {
    _id: 'custom-completed-1',
    name: 'Completed House Fund',
    type: 'CUSTOM',
    isCompletedSavings: true,
    startYear: 2026,
    targetYear: 2035,
    startDate,
    endDate,
    durationMonths: 120,
    durationYears: 10,
    payoutDurationYears: 1,
    startingCorpus: 1500000,
    startingEquityCorpus: 900000,
    startingDebtCorpus: 600000,
    initialMonthlySip: 0,
    baseTargetNeed: 1500000,
    inflationRate: 0,
    stepUpSchedule: [{ fromYear: 2026, toYear: 2035, stepUpPercent: 0 }],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: [
      { year: 2026, age: 30, equityPercent: 60, debtPercent: 40, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2027, age: 31, equityPercent: 60, debtPercent: 40, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2028, age: 32, equityPercent: 60, debtPercent: 40, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2029, age: 33, equityPercent: 60, debtPercent: 40, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2030, age: 34, equityPercent: 50, debtPercent: 50, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2031, age: 35, equityPercent: 50, debtPercent: 50, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2032, age: 36, equityPercent: 40, debtPercent: 60, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2033, age: 37, equityPercent: 40, debtPercent: 60, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2034, age: 38, equityPercent: 30, debtPercent: 70, equityReturnPercent: 12, debtReturnPercent: 7 },
      { year: 2035, age: 39, equityPercent: 20, debtPercent: 80, equityReturnPercent: 12, debtReturnPercent: 7 },
    ],
    sipControl: {
      status: 'ACTIVE',
      currentMonthlySip: 0,
      sipDayOfMonth: 5,
      effectiveFromDate: startDate,
      pausedFrom: null,
      pausedUntil: null,
      skippedMonths: [],
    },
    createdAt: '',
    updatedAt: '',
  };

  const result = calculateGoalProjection({
    goal: completedGoal,
    actualAnnualInflowsByYear: {},
    actualEquityValue: 900000,
    actualDebtValue: 600000,
    currentYear: 2026,
  });

  assert.equal(result.minStartingMonthlySipRequired, 0);
  assert.equal(result.depletionYear, null);
  assert.ok(getEffectiveGoalCoverage(result).coveragePercent >= 100);

  const alignment = analyzeGoalSipAlignment({
    goal: completedGoal,
    projection: result,
    sipSchedules: [],
    holdings: [],
    currentDate: new Date('2026-06-15T00:00:00Z'),
  });
  assert.equal(alignment.alignmentStatus, 'NO_SCHEDULES');
  assert.match(alignment.alignmentHeadline, /Completed existing savings goal/i);
});





