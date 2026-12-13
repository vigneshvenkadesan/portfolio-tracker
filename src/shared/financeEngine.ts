import type {
  AllocationBlock,
  ComputedHolding,
  CurrentRebalancingStatus,
  FundType,
  GlidePathEntry,
  GoalDoc,
  GoalProjectionResult,
  GoalProjectionRow,
  GoalType,
  HoldingDoc,
  InvestmentDoc,
  OriginalGoalPlanSnapshot,
  RedemptionDoc,
  SipModificationImpact,
  SipModificationSimulationInput,
  SipScheduleDoc,
  StepUpTier,
} from './types.ts';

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
    currentAge,
    retirementAge,
    lifeExpectancy,
    payoutDurationYears = 1,
    equityReturnAssumption,
    debtReturnAssumption,
  } = params;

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
  const horizon = Math.max(1, targetYear - startYear);
  if (type === 'EMERGENCY' || type === 'INSURANCE') {
    return [{ fromYear: startYear, toYear: targetYear, stepUpPercent: primaryStepUp ?? 0 }];
  }
  if (horizon > 12) {
    const splitYear = startYear + Math.min(15, Math.floor(horizon * 0.6));
    return [
      { fromYear: startYear, toYear: splitYear, stepUpPercent: primaryStepUp ?? 10 },
      { fromYear: splitYear + 1, toYear: targetYear, stepUpPercent: Math.max(5, (primaryStepUp ?? 10) - 3) },
    ];
  }
  return [{ fromYear: startYear, toYear: targetYear, stepUpPercent: primaryStepUp ?? 8 }];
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
}): GoalProjectionResult {
  const {
    goal,
    actualAnnualInflowsByYear,
    actualEquityValue,
    actualDebtValue,
    currentYear = new Date().getFullYear(),
  } = params;

  const isRetirement = goal.type === 'RETIREMENT';
  const payoutDurationYears = isRetirement
    ? Math.max(1, (goal.lifeExpectancy ?? 85) - (goal.retirementAge ?? 60) + 1)
    : Math.max(1, Math.min(10, Math.round(goal.payoutDurationYears ?? 1)));
  const hasMultiYearDrawdown = isRetirement || payoutDurationYears > 1;

  const baseGlidePath =
    goal.glidePath && goal.glidePath.length > 0
      ? [...goal.glidePath].sort((a, b) => a.year - b.year)
      : buildDefaultGlidePath({
          type: goal.type,
          startYear: goal.startYear,
          targetYear: goal.targetYear,
          currentAge: goal.currentAge,
          retirementAge: goal.retirementAge,
          lifeExpectancy: goal.lifeExpectancy,
          payoutDurationYears,
          equityReturnAssumption: goal.equityReturnAssumption,
          debtReturnAssumption: goal.debtReturnAssumption,
        });

  // Ensure multi-year non-retirement payout goals always include all payout years (0% equity)
  const glidePath = [...baseGlidePath];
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

  const preInflation = (goal.inflationRate ?? 6) / 100;
  const postInflation = isRetirement
    ? (goal.postRetirementInflationRate ?? goal.inflationRate ?? 6) / 100
    : preInflation;
  const totalActualCorpusToday = Math.max(0, actualEquityValue + actualDebtValue);

  // 1. Pre-compute per-year blended returns & inflated target/expenses
  const blendedReturns = glidePath.map((entry) =>
    computeBlendedReturn(
      entry.equityPercent,
      entry.debtPercent,
      entry.equityReturnPercent,
      entry.debtReturnPercent
    )
  );

  // 2. Compute required corpus at targetYear
  //    - Retirement (Q_x7kNCMDTA): pre-retirement expenses inflate at preInflation up to targetYear,
  //      post-retirement expenses inflate at postInflation; backward-solve exact corpus needed at start
  //      of targetYear to fund every drawdown year through lifeExpectancy without depletion.
  //    - Non-Retirement Multi-Year Payout (fBPMs7HxBg4, e.g., 4-yr Education / phased Home spend):
  //      each annual tranche inflates by preInflation up to its payout year; backward-solve exact PV
  //      needed at start of targetYear while unspent tranches earn safe post-tax debt returns.
  //    - Non-Retirement One-Time Spend (payoutDurationYears === 1): inflated lump sum at targetYear.
  const targetIdx = Math.max(
    0,
    glidePath.findIndex((g) => g.year === goal.targetYear)
  );

  const yearsToTarget = Math.max(0, goal.targetYear - goal.startYear);
  const firstYearRetirementExpense = Math.round(
    goal.baseTargetNeed * Math.pow(1 + preInflation, yearsToTarget)
  );

  const inflatedNeeds = glidePath.map((entry) => {
    if (entry.year <= goal.targetYear) {
      const yearsFromStart = Math.max(0, entry.year - goal.startYear);
      return goal.baseTargetNeed * Math.pow(1 + preInflation, yearsFromStart);
    }
    const yearsAfterTarget = entry.year - goal.targetYear;
    return firstYearRetirementExpense * Math.pow(1 + postInflation, yearsAfterTarget);
  });

  // Average post-target nominal & real return (Fisher equation: (1 + r) / (1 + i) - 1)
  const drawdownReturns = blendedReturns.slice(targetIdx);
  const avgPostReturn =
    drawdownReturns.length > 0
      ? drawdownReturns.reduce((sum, r) => sum + r, 0) / drawdownReturns.length
      : goal.debtReturnAssumption;
  const postRetirementRealReturn = Number(
    (((1 + avgPostReturn / 100) / (1 + postInflation) - 1) * 100).toFixed(2)
  );

  // Backward-solve Minimum Corpus Required for EVERY year
  const minCorpusRequiredByIdx = new Array<number>(glidePath.length).fill(0);
  let requiredRetirementCorpus = inflatedNeeds[targetIdx] ?? goal.baseTargetNeed;

  if (hasMultiYearDrawdown) {
    // Drawdown / multi-year payout years (targetIdx .. end):
    // endCorpus_i = (startCorpus_i - expense_i) * (1 + r_i) => startCorpus_i = expense_i + endCorpus_i / (1 + r_i)
    let neededEndOfYear = 0;
    for (let i = glidePath.length - 1; i >= targetIdx; i--) {
      const r = blendedReturns[i] / 100;
      const neededStartOfYear = inflatedNeeds[i] + neededEndOfYear / (1 + r);
      minCorpusRequiredByIdx[i] = neededStartOfYear;
      neededEndOfYear = neededStartOfYear;
    }
    requiredRetirementCorpus = minCorpusRequiredByIdx[targetIdx] ?? 0;

    // Accumulation years prior to targetYear
    let runningMonthlySipForMin = goal.initialMonthlySip;
    const plannedYearlySips: number[] = [];
    for (let i = 0; i < glidePath.length; i++) {
      const entry = glidePath[i];
      if (i > 0 && entry.year < goal.targetYear) {
        const stepUp = getStepUpForYear(goal.stepUpSchedule, entry.year);
        runningMonthlySipForMin = runningMonthlySipForMin * (1 + stepUp / 100);
      }
      plannedYearlySips[i] = entry.year < goal.targetYear ? runningMonthlySipForMin * 12 : 0;
    }

    let neededAtEndOfPrevYear = requiredRetirementCorpus;
    for (let i = targetIdx - 1; i >= 0; i--) {
      const r = blendedReturns[i] / 100;
      minCorpusRequiredByIdx[i] = neededAtEndOfPrevYear;
      const neededStart = Math.max(0, neededAtEndOfPrevYear / (1 + r) - plannedYearlySips[i]);
      neededAtEndOfPrevYear = neededStart;
    }
  } else {
    // One-time spend goal (payoutDurationYears === 1): target corpus at targetYear end = inflatedNeeds[targetIdx]
    const goalTargetAmount = inflatedNeeds[targetIdx] ?? goal.baseTargetNeed;
    requiredRetirementCorpus = goalTargetAmount;

    let runningMonthlySipForMin = goal.initialMonthlySip;
    const plannedYearlySips: number[] = [];
    for (let i = 0; i < glidePath.length; i++) {
      const entry = glidePath[i];
      if (i > 0 && entry.year <= goal.targetYear) {
        const stepUp = getStepUpForYear(goal.stepUpSchedule, entry.year);
        runningMonthlySipForMin = runningMonthlySipForMin * (1 + stepUp / 100);
      }
      plannedYearlySips[i] = entry.year <= goal.targetYear ? runningMonthlySipForMin * 12 : 0;
    }

    let neededEnd = goalTargetAmount;
    for (let i = glidePath.length - 1; i >= 0; i--) {
      const r = blendedReturns[i] / 100;
      minCorpusRequiredByIdx[i] = neededEnd;
      neededEnd = Math.max(0, neededEnd / (1 + r) - plannedYearlySips[i]);
    }
  }

  // 2.5 Solve exact Minimum Starting Monthly SIP Required (with tiered step-ups & dynamic blended returns)
  //     and compute Existing Corpus Future Value & Net Gap (Freefincal step 4 & 5)
  const accumEndIdx = hasMultiYearDrawdown ? Math.max(0, targetIdx - 1) : glidePath.length - 1;
  const simulateAccumEndWithStartingSip = (startSip: number): number => {
    let corpus = goal.startingCorpus;
    let mSip = startSip;
    for (let i = 0; i <= accumEndIdx; i++) {
      const entry = glidePath[i];
      if (i > 0) {
        const step = getStepUpForYear(goal.stepUpSchedule, entry.year);
        mSip = mSip * (1 + step / 100);
      }
      const r = blendedReturns[i] / 100;
      corpus = (corpus + mSip * 12) * (1 + r);
    }
    return corpus;
  };

  const existingCorpusFutureValue = Math.round(simulateAccumEndWithStartingSip(0));
  const netCorpusGap = Math.max(0, Math.round(requiredRetirementCorpus - existingCorpusFutureValue));

  let minStartingMonthlySipRequired = 0;
  if (existingCorpusFutureValue < requiredRetirementCorpus) {
    let lo = 0;
    let hi = Math.max(10000, Math.ceil(requiredRetirementCorpus / 12));
    while (simulateAccumEndWithStartingSip(hi) < requiredRetirementCorpus && hi < 1e9) {
      hi *= 2;
    }
    for (let iter = 0; iter < 32; iter++) {
      const mid = (lo + hi) / 2;
      if (simulateAccumEndWithStartingSip(mid) >= requiredRetirementCorpus) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    minStartingMonthlySipRequired = Math.ceil(hi);
  }

  // 3. Forward year-by-year projection (Sheet 1 Calculator + Sheet 2 Asset Allocation)
  const rows: GoalProjectionRow[] = [];
  let runningMonthlySip = goal.initialMonthlySip;
  let runningMinMonthlySip = minStartingMonthlySipRequired;
  let projectedCorpusPrev = goal.startingCorpus;
  let anchoredCorpusPrev = goal.startingCorpus;
  let minPlanCorpusPrev = goal.startingCorpus;
  let depletionYear: number | null = null;

  // Pre-compute skipped months per calendar year & pause window from sipControl
  const skippedByYear = new Map<number, number>();
  for (const ym of goal.sipControl?.skippedMonths ?? []) {
    const m = /^(\d{4})-(\d{2})$/.exec(ym);
    if (m) {
      const y = Number(m[1]);
      skippedByYear.set(y, (skippedByYear.get(y) ?? 0) + 1);
    }
  }
  const sipPaused = goal.sipControl?.status === 'PAUSED';
  const pausedFromYear = goal.sipControl?.pausedFrom
    ? Number(goal.sipControl.pausedFrom.slice(0, 4))
    : currentYear;
  const pausedFromMonth = goal.sipControl?.pausedFrom
    ? Number(goal.sipControl.pausedFrom.slice(5, 7))
    : 1;
  const pausedUntilYear = goal.sipControl?.pausedUntil
    ? Number(goal.sipControl.pausedUntil.slice(0, 4))
    : null;
  const pausedUntilMonth = goal.sipControl?.pausedUntil
    ? Number(goal.sipControl.pausedUntil.slice(5, 7))
    : null;

  for (let i = 0; i < glidePath.length; i++) {
    const entry = glidePath[i];
    const isDrawdown = hasMultiYearDrawdown && entry.year >= goal.targetYear;
    const stepUpPercent =
      i === 0 || isDrawdown ? 0 : getStepUpForYear(goal.stepUpSchedule, entry.year);

    if (i > 0 && !isDrawdown) {
      runningMonthlySip = runningMonthlySip * (1 + stepUpPercent / 100);
      runningMinMonthlySip = runningMinMonthlySip * (1 + stepUpPercent / 100);
    }

    // Honor flexible per-year planned SIP override if user revised their plan
    const hasPlannedSipOverride =
      !isDrawdown &&
      entry.plannedMonthlySipOverride !== undefined &&
      entry.plannedMonthlySipOverride !== null &&
      Number.isFinite(entry.plannedMonthlySipOverride);
    if (hasPlannedSipOverride) {
      runningMonthlySip = Math.max(0, Number(entry.plannedMonthlySipOverride));
    }

    // Compute active contributing months in this year after skips / pause window
    let activeMonths = 12;
    let isPausedYear = false;
    const skippedCount = Math.min(12, skippedByYear.get(entry.year) ?? 0);

    if (!isDrawdown && sipPaused && entry.year >= pausedFromYear) {
      if (pausedUntilYear === null) {
        // Indefinitely paused from pausedFrom onward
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

    const baseMonthlySip = isDrawdown ? 0 : Math.round(runningMonthlySip);
    const plannedMonthlySip = isDrawdown ? 0 : activeMonths === 0 ? 0 : baseMonthlySip;
    const plannedYearlySip = isDrawdown ? 0 : Math.round(baseMonthlySip * activeMonths);
    const minMonthlySipRequired = isDrawdown ? 0 : Math.round(runningMinMonthlySip);
    const minYearlySipRequired = minMonthlySipRequired * 12;

    const dbYearlyActual = actualAnnualInflowsByYear[entry.year] ?? 0;
    const actualYearlySip = isDrawdown
      ? 0
      : entry.actualMonthlySipOverride !== undefined && entry.actualMonthlySipOverride !== null
        ? Math.round(entry.actualMonthlySipOverride * 12)
        : Math.round(dbYearlyActual);
    const actualMonthlySip = Math.round(actualYearlySip / 12);

    const blendedReturn = blendedReturns[i];
    const r = blendedReturn / 100;
    const inflatedNeed = Math.round(inflatedNeeds[i]);

    const openingCorpus = Math.round(projectedCorpusPrev);
    let projectedCorpusEnd = 0;
    let anchoredCorpusEnd = 0;
    let minPlanCorpusEnd = 0;

    // Check if user recorded explicit annual-review invested actuals for this year
    const hasExplicitYearActuals =
      (entry.actualInvestedEquity !== undefined && entry.actualInvestedEquity !== null) ||
      (entry.actualInvestedDebt !== undefined && entry.actualInvestedDebt !== null);

    let investedEquityCorpus: number | null = null;
    let investedDebtCorpus: number | null = null;

    if (hasExplicitYearActuals) {
      investedEquityCorpus = Math.max(0, Math.round(entry.actualInvestedEquity ?? 0));
      investedDebtCorpus = Math.max(0, Math.round(entry.actualInvestedDebt ?? 0));
    } else if (entry.year === currentYear && totalActualCorpusToday > 0) {
      investedEquityCorpus = Math.round(actualEquityValue);
      investedDebtCorpus = Math.round(actualDebtValue);
    }

    const investedTotalCorpus =
      investedEquityCorpus !== null && investedDebtCorpus !== null
        ? investedEquityCorpus + investedDebtCorpus
        : null;

    if (!isDrawdown) {
      projectedCorpusEnd = (projectedCorpusPrev + plannedYearlySip) * (1 + r);
      minPlanCorpusEnd = (minPlanCorpusPrev + minYearlySipRequired) * (1 + r);

      if (investedTotalCorpus !== null && investedTotalCorpus > 0) {
        anchoredCorpusEnd = investedTotalCorpus;
      } else if (entry.year < currentYear) {
        const usedInflow = actualYearlySip > 0 ? actualYearlySip : plannedYearlySip;
        anchoredCorpusEnd = (anchoredCorpusPrev + usedInflow) * (1 + r);
      } else if (entry.year === currentYear) {
        const usedInflow = actualYearlySip > 0 ? actualYearlySip : plannedYearlySip;
        anchoredCorpusEnd =
          totalActualCorpusToday > 0
            ? totalActualCorpusToday
            : (anchoredCorpusPrev + usedInflow) * (1 + r);
      } else {
        const usedInflow = actualYearlySip > 0 ? actualYearlySip : plannedYearlySip;
        anchoredCorpusEnd = (anchoredCorpusPrev + usedInflow) * (1 + r);
      }
    } else {
      // Drawdown phase: (PrevCorpus - InflatedExpenses) * (1 + Return)
      projectedCorpusEnd = (projectedCorpusPrev - inflatedNeed) * (1 + r);
      anchoredCorpusEnd = (anchoredCorpusPrev - inflatedNeed) * (1 + r);
      minPlanCorpusEnd = (minPlanCorpusPrev - inflatedNeed) * (1 + r);
    }

    const isDepleted = isDrawdown && anchoredCorpusEnd <= 0;
    if (isDepleted && depletionYear === null) {
      depletionYear = entry.year;
    }

    const minReq = Math.max(1, Math.round(minCorpusRequiredByIdx[i]));
    const fundingRatio = Number(((Math.max(0, anchoredCorpusEnd) / minReq) * 100).toFixed(1));

    // Expected Total / Equity / Debt Corpus for Sheet 2 (Asset Allocation)
    const expectedTotalCorpus = Math.max(0, Math.round(minPlanCorpusEnd));
    const basisCorpus = Math.max(0, expectedTotalCorpus > 0 ? expectedTotalCorpus : anchoredCorpusEnd);
    const expectedEquityCorpus = Math.round((basisCorpus * entry.equityPercent) / 100);
    const expectedDebtCorpus = Math.round((basisCorpus * entry.debtPercent) / 100);

    // Sheet 2 Rebalancing Diffs (Invested - Expected) & Percentage Splitup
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
      age: entry.age,
      phase: isDrawdown ? 'DRAWDOWN' : 'ACCUMULATION',
      stepUpPercent,
      minMonthlySipRequired,
      minYearlySipRequired,
      plannedMonthlySip,
      plannedYearlySip,
      actualMonthlySip,
      actualYearlySip,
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
      isCurrentYear: entry.year === currentYear,
    });

    projectedCorpusPrev = Math.max(0, projectedCorpusEnd);
    anchoredCorpusPrev = Math.max(0, anchoredCorpusEnd);
    minPlanCorpusPrev = Math.max(0, minPlanCorpusEnd);
  }

  // Current year row (or closest available row)
  const currentRow =
    rows.find((r) => r.year === currentYear) ??
    rows.find((r) => r.year > currentYear) ??
    rows[rows.length - 1];

  const targetRow = rows.find((r) => r.year === goal.targetYear) ?? rows[rows.length - 1];
  const accumLastRow = hasMultiYearDrawdown
    ? rows[Math.max(0, targetIdx - 1)] ?? targetRow
    : targetRow;

  // 4. Current-Year Corpus & Inflow Rebalancing
  const actualCorpus = Math.max(0, actualEquityValue + actualDebtValue);
  const actualEquityPercent =
    actualCorpus > 0 ? Number(((actualEquityValue / actualCorpus) * 100).toFixed(1)) : 0;
  const actualDebtPercent =
    actualCorpus > 0 ? Number((100 - actualEquityPercent).toFixed(1)) : 0;

  const targetEquityPercent = currentRow?.targetEquityPercent ?? 0;
  const targetDebtPercent = currentRow?.targetDebtPercent ?? 100;
  const targetEquityValue = Math.round((actualCorpus * targetEquityPercent) / 100);
  const targetDebtValue = Math.round((actualCorpus * targetDebtPercent) / 100);
  const equityDiffValue = Math.round(actualEquityValue - targetEquityValue);
  const debtDiffValue = Math.round(actualDebtValue - targetDebtValue);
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

  // Drift-correcting inflow split: close corpus gap over next 12 monthly SIPs without selling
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
    actualEquityValue: Math.round(actualEquityValue),
    actualDebtValue: Math.round(actualDebtValue),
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

  return {
    goal,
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
    currentFundingRatio: currentRow?.goalFundingRatio ?? 0,
    depletionYear,
    rebalancing,
  };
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
  const effectiveYear = Number(input.effectiveDate.slice(0, 4)) || new Date().getFullYear();
  const applyForward = input.applyForwardYears ?? true;

  let nextTargetYear = input.customTargetYear ?? goal.targetYear;
  let nextBaseTargetNeed = input.customBaseTargetNeed ?? goal.baseTargetNeed;

  // Deep clone glidePath so we never mutate the original object
  let nextGlidePath: GlidePathEntry[] = goal.glidePath.map((g) => ({ ...g }));

  // If extending target year beyond existing glidePath, extend glidePath cleanly
  if (nextTargetYear !== goal.targetYear) {
    const newRetirementAge =
      goal.type === 'RETIREMENT' && goal.currentAge !== undefined
        ? goal.currentAge + (nextTargetYear - goal.startYear)
        : goal.retirementAge;
    const rebuilt = buildDefaultGlidePath({
      type: goal.type,
      startYear: goal.startYear,
      targetYear: nextTargetYear,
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
    effectiveFromDate: input.effectiveDate,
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
      nextSipControl.currentMonthlySip = Math.round(input.newMonthlySip);
      nextGlidePath = nextGlidePath.map((entry) => {
        if (entry.year === effectiveYear) {
          return { ...entry, plannedMonthlySipOverride: Math.round(input.newMonthlySip) };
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
    nextSipControl.currentMonthlySip = Math.max(0, Math.round(input.newMonthlySip));

    if (input.skippedMonths) {
      nextSipControl.skippedMonths = Array.from(new Set(input.skippedMonths)).sort();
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
          plannedMonthlySipOverride: Math.max(0, Math.round(input.newMonthlySip)),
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
  }

  return {
    ...goal,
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

// =========================================================================
// DETERMINISTIC SIP SCHEDULE CALENDAR ENGINE (Handles MONTHLY / QUARTERLY / YEARLY)
// =========================================================================

function formatIsoDateParts(year: number, month1To12: number, day: number): string {
  const daysInMonth = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  const safeDay = Math.max(1, Math.min(daysInMonth, day));
  return `${String(year).padStart(4, '0')}-${String(month1To12).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function parseIsoDateParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso).trim());
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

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

