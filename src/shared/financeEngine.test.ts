import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDefaultGlidePath,
  buildOriginalPlanSnapshot,
  calculateFifoHoldings,
  calculateGoalProjection,
  computeBlendedReturn,
  computeScheduleDatesInRange,
  getNextScheduledSipDate,
  isExecutedInvestment,
  simulateSipModification,
} from './financeEngine.ts';
import type { GoalDoc, HoldingDoc, InvestmentDoc, RedemptionDoc, SipScheduleDoc } from './types.ts';

test('computeBlendedReturn blends equity and debt returns accurately per year', () => {
  assert.equal(computeBlendedReturn(70, 30, 12, 6.5), 10.35);
  assert.equal(computeBlendedReturn(30, 70, 11, 6), 7.5);
  assert.equal(computeBlendedReturn(0, 100, 12, 6), 6);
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



