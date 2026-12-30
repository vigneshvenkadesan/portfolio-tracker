import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractReferenceIdFromDescription,
  isCamsRowSip,
  parseStructuredCamsCsv,
  reconcileCamsRowsWithSchedules,
} from './camsReconciliation.ts';
import type { ExtractedCamsRow, GoalDoc, InvestmentDoc, SipScheduleDoc } from './types.ts';

function makeGoal(id: string, name: string): GoalDoc {
  return {
    _id: id,
    name,
    type: 'RETIREMENT',
    startYear: 2026,
    targetYear: 2045,
    startDate: '2026-01-01',
    endDate: '2045-12-31',
    durationMonths: 240,
    durationYears: 20,
    startingCorpus: 0,
    initialMonthlySip: 10000,
    baseTargetNeed: 1000000,
    inflationRate: 6,
    stepUpSchedule: [],
    equityReturnAssumption: 12,
    debtReturnAssumption: 7,
    rebalanceDriftThreshold: 5,
    glidePath: [],
    createdAt: '',
    updatedAt: '',
  };
}

function makeSchedule(
  id: string,
  goalId: string,
  schemeName: string,
  folioNumber: string,
  amount: number
): SipScheduleDoc {
  return {
    _id: id,
    ownerId: 'primary-owner',
    goalId,
    portfolioName: schemeName,
    fundHouse: 'Test AMC',
    schemeName,
    folioNumber,
    assetAllocation: 'EQUITY',
    fundType: 'EQUITY',
    amount,
    dayOfMonth: 5,
    startDate: '2026-01-01',
    endDate: '2035-12-31',
    frequency: 'MONTHLY',
    status: 'ACTIVE',
    skippedDates: [],
    notes: '',
    createdAt: '',
    updatedAt: '',
  };
}

function makeRow(overrides: Partial<ExtractedCamsRow> & { tempId: string }): ExtractedCamsRow {
  return {
    portfolioKey: 'p1',
    date: '2026-12-05',
    folioNumber: '111111',
    isin: 'INF001',
    fundHouse: 'Test AMC',
    schemeName: 'Fund A Direct Growth',
    fundType: 'EQUITY',
    category: 'Equity',
    transactionType: 'SIP',
    targetCollection: 'investments',
    amount: 5000,
    units: 50,
    nav: 100,
    description: 'Systematic Investment Plan (SIP) Instalment',
    suggestedGoalId: 'g1',
    goalMappingSource: 'FOLIO_MAP',
    isDuplicate: false,
    selected: true,
    ...overrides,
  };
}

test('reconciles full SIPs (Fund A ₹5k, B ₹3k, C ₹2k = ₹10k), partial, multiple, missed, additional, and changed SIP amounts individually', () => {
  const goal = makeGoal('g1', 'Retirement');
  const schedules: SipScheduleDoc[] = [
    makeSchedule('s-a', 'g1', 'Fund A Direct Growth', '111111', 5000),
    makeSchedule('s-b', 'g1', 'Fund B Direct Growth', '222222', 3000),
    makeSchedule('s-c', 'g1', 'Fund C Direct Growth', '333333', 2000),
  ];

  const existingPending: InvestmentDoc[] = [
    {
      _id: 'pend-a',
      date: '2026-12-05',
      goalId: 'g1',
      fundHouse: 'Test AMC',
      fundType: 'EQUITY',
      category: 'Equity',
      schemeName: 'Fund A Direct Growth',
      folioNumber: '111111',
      isin: '',
      transactionType: 'SIP',
      amount: 5000,
      units: 0,
      nav: 0,
      accountHolder: 'Primary',
      notes: 'Pending SIP',
      source: 'SIP_SCHEDULER',
      executionStatus: 'PENDING',
      sipScheduleId: 's-a',
      scheduledDate: '2026-12-05',
    },
  ];

  const rows: ExtractedCamsRow[] = [
    // Multiple installments for Fund A in Dec 2026 summing to ₹5,000 -> FULL_SIP
    makeRow({ tempId: 'r-a1', schemeName: 'Fund A Direct Growth', folioNumber: '111111', amount: 2500, units: 25, date: '2026-12-05' }),
    makeRow({ tempId: 'r-a2', schemeName: 'Fund A Direct Growth', folioNumber: '111111', amount: 2500, units: 24.5, date: '2026-12-20' }),
    // Partial SIP for Fund B: ₹1,800 vs ₹3,000 planned -> PARTIAL_SIP, ₹1,200 remaining
    makeRow({ tempId: 'r-b1', schemeName: 'Fund B Direct Growth', folioNumber: '222222', amount: 1800, units: 18, date: '2026-12-05' }),
    // Fund C intentionally absent -> MISSED (₹2,000 outstanding)
    // Additional non-SIP purchase on Fund A -> ADDITIONAL_INVESTMENT (must not count as SIP)
    makeRow({
      tempId: 'r-add',
      schemeName: 'Fund A Direct Growth',
      folioNumber: '111111',
      transactionType: 'PURCHASE',
      description: 'Additional Lumpsum Purchase',
      amount: 10000,
      units: 100,
      date: '2026-12-10',
    }),
    // Duplicate row skipped
    makeRow({
      tempId: 'r-dup',
      schemeName: 'Fund A Direct Growth',
      folioNumber: '111111',
      amount: 2500,
      units: 25,
      date: '2026-12-05',
      isDuplicate: true,
      selected: false,
    }),
  ];

  const result = reconcileCamsRowsWithSchedules({
    rows,
    sipSchedules: schedules,
    existingInvestments: existingPending,
    goals: [goal],
  });

  assert.equal(result.totalSipInvestments, 3);
  assert.equal(result.totalSipAmount, 6800);
  assert.equal(result.totalAdditionalInvestments, 1);
  assert.equal(result.totalAdditionalAmount, 10000);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.totalPlannedSipForMonths, 10000);
  assert.equal(result.totalFulfilledSipAmount, 6800);
  assert.equal(result.totalRemainingOutstandingSip, 3200); // ₹1,200 (Fund B) + ₹2,000 (Fund C missed)

  assert.equal(result.rowMatches['r-a1'].reconciliationStatus, 'FULL_SIP');
  assert.equal(result.rowMatches['r-a2'].reconciliationStatus, 'FULL_SIP');
  assert.equal(result.rowMatches['r-b1'].reconciliationStatus, 'PARTIAL_SIP');
  assert.equal(result.rowMatches['r-add'].reconciliationStatus, 'ADDITIONAL_INVESTMENT');
  assert.equal(result.rowMatches['r-dup'].reconciliationStatus, 'DUPLICATE');

  const sumA = result.scheduleSummaries.find((s) => s.sipScheduleId === 's-a')!;
  assert.equal(sumA.status, 'FULFILLED');
  assert.equal(sumA.matchedRowCount, 2);
  assert.deepEqual(sumA.pendingInvestmentIds, ['pend-a']);

  const sumB = result.scheduleSummaries.find((s) => s.sipScheduleId === 's-b')!;
  assert.equal(sumB.status, 'PARTIAL');
  assert.equal(sumB.remainingAmount, 1200);

  const sumC = result.scheduleSummaries.find((s) => s.sipScheduleId === 's-c')!;
  assert.equal(sumC.status, 'MISSED');
  assert.equal(sumC.remainingAmount, 2000);
});

test('extracts transaction references and deterministically parses structured CAMS CSV rows', () => {
  assert.equal(
    extractReferenceIdFromDescription('Systematic Investment - Ref No: CAMS98765432'),
    'CAMS98765432'
  );
  assert.equal(isCamsRowSip({ transactionType: 'PURCHASE', description: 'NACH Auto Debit Mandate' }), true);
  assert.equal(isCamsRowSip({ transactionType: 'PURCHASE', description: 'Fresh Lumpsum Investment' }), false);

  const csv = [
    'Date,Folio Number,Scheme Name,Transaction Type,Amount,Units,NAV,Description,Ref No',
    '05-Dec-2026,111111,Parag Parikh Flexi Cap Direct Growth,SIP,5000,58.1395,86.00,Systematic Investment Instalment,TXN123456',
    '10-Dec-2026,222222,HDFC Liquid Fund Direct Growth,Purchase,10000,2.0000,5000.00,Lumpsum Additional Purchase,TXN654321',
    '12-Dec-2026,111111,Parag Parikh Flexi Cap Direct Growth,Stamp Duty,0.25,0,0,Stamp Duty Deduction,',
    '15-Dec-2026,111111,Parag Parikh Flexi Cap Direct Growth,Redemption,-2000,23.2558,86.00,Partial Redemption,TXN999999',
    '31-Mar-2026,EPF12345,EPF Passbook,Credit,42500,42500,1,Int. Updated upto 31/03/2026,EPFINT2026',
    '31-Mar-2026,PPF98765,PPF Account,Credit,18200,18200,1,Interest Credit on Deposit,PPFINT2026',
  ].join('\n');

  const parsed = parseStructuredCamsCsv(csv)!;
  assert.equal(parsed.length, 6);
  assert.equal(parsed[0].date, '2026-12-05');
  assert.equal(parsed[0].transactionType, 'SIP');
  assert.equal(parsed[0].externalRef, 'TXN123456');
  assert.equal(parsed[1].transactionType, 'PURCHASE');
  assert.equal(parsed[1].fundType, 'LIQUID');
  assert.equal(parsed[2].targetCollection, 'ignore');
  assert.equal(parsed[3].targetCollection, 'redemptions');
  assert.equal(parsed[3].amount, 2000);
  assert.equal(parsed[4].transactionType, 'PURCHASE');
  assert.equal(parsed[4].targetCollection, 'investments');
  assert.equal(parsed[4].amount, 42500);
  assert.equal(parsed[5].transactionType, 'PURCHASE');
  assert.equal(parsed[5].targetCollection, 'investments');
  assert.equal(parsed[5].amount, 18200);
});
