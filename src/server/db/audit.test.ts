import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeAnnualizedXirr } from '../../shared/financeEngine.ts';
import { repository } from './repository.ts';

describe('audit regression: cross-module sync & data integrity', () => {
  it('persists startingEquityCorpus and startingDebtCorpus edits via updateGoal', async () => {
    const owner = `audit-owner-split-${Date.now()}`;
    const goal = await repository.createGoal({
      ownerId: owner,
      name: 'Split Test Goal',
      type: 'CUSTOM',
      startYear: 2027,
      targetYear: 2035,
      baseTargetNeed: 2000000,
      startingEquityCorpus: 100000,
      startingDebtCorpus: 50000,
      initialMonthlySip: 5000,
    });

    try {
      const updated = await repository.updateGoal(
        goal._id,
        { startingEquityCorpus: 250000, startingDebtCorpus: 150000 },
        owner
      );
      assert.ok(updated);
      assert.equal(updated.startingEquityCorpus, 250000);
      assert.equal(updated.startingDebtCorpus, 150000);
      assert.equal(updated.startingCorpus, 400000);
    } finally {
      await repository.resetToSeedData(owner);
    }
  });

  it('cancels active SIP schedules & removes PENDING placeholders on goal delete while preserving EXECUTED history', async () => {
    const owner = `audit-owner-del-${Date.now()}`;
    const goal = await repository.createGoal({
      ownerId: owner,
      name: 'Lifecycle Goal',
      type: 'CUSTOM',
      startDate: '2026-01-01',
      durationMonths: 60,
      baseTargetNeed: 1000000,
      initialMonthlySip: 10000,
    });

    try {
      // Create an executed historical investment
      const execInv = await repository.createInvestment({
        ownerId: owner,
        date: '2026-01-05',
        goalId: goal._id,
        fundHouse: 'PPFAS Mutual Fund',
        fundType: 'EQUITY',
        category: 'Flexi Cap',
        schemeName: 'PPFAS Flexi Cap',
        folioNumber: 'AUDIT-DEL-1',
        isin: '',
        transactionType: 'SIP',
        amount: 10000,
        units: 100,
        nav: 100,
        accountHolder: 'Primary',
        notes: 'Executed historical SIP',
        source: 'MANUAL',
        executionStatus: 'EXECUTED',
      });

      // Confirm SIP schedules exist and contribute to activeMonthlySipCommitments
      const beforeDash = await repository.getDashboardSummary(owner);
      assert.ok(beforeDash.activeMonthlySipCommitments > 0);
      assert.equal(beforeDash.totalNetInvested, 10000);

      // Delete the goal
      const deleted = await repository.deleteGoal(goal._id, owner);
      assert.equal(deleted, true);

      // Active SIP schedules must be CANCELLED -> 0 active commitments
      const afterDash = await repository.getDashboardSummary(owner);
      assert.equal(afterDash.activeMonthlySipCommitments, 0);
      assert.equal(afterDash.pendingScheduledSipCount, 0);

      // Historical executed investment must be preserved
      const remainingInvs = await repository.listInvestments(undefined, owner);
      assert.equal(
        remainingInvs.some((i) => i._id === execInv._id),
        true,
        'historical executed investment must be preserved after goal deletion'
      );
      assert.equal(
        remainingInvs.some((i) => i.executionStatus === 'PENDING' && i.source === 'SIP_SCHEDULER'),
        false,
        'unexecuted PENDING placeholders must be removed after goal deletion'
      );
    } finally {
      await repository.resetToSeedData(owner);
    }
  });

  it('isolates identical folio mappings across distinct users without collision', async () => {
    const ownerA = `audit-folio-a-${Date.now()}`;
    const ownerB = `audit-folio-b-${Date.now()}`;
    const goalA = await repository.createGoal({
      ownerId: ownerA,
      name: 'Goal A',
      type: 'CUSTOM',
      startYear: 2027,
      targetYear: 2032,
      baseTargetNeed: 500000,
    });
    const goalB = await repository.createGoal({
      ownerId: ownerB,
      name: 'Goal B',
      type: 'CUSTOM',
      startYear: 2027,
      targetYear: 2032,
      baseTargetNeed: 500000,
    });

    try {
      await repository.upsertFolioMapping(
        {
          folioNumber: 'SHARED-123',
          isin: 'INF879O01027',
          schemeName: 'PPFAS Flexi Cap',
          defaultGoalId: goalA._id,
          accountHolder: 'User A',
        },
        ownerA
      );
      await repository.upsertFolioMapping(
        {
          folioNumber: 'SHARED-123',
          isin: 'INF879O01027',
          schemeName: 'PPFAS Flexi Cap',
          defaultGoalId: goalB._id,
          accountHolder: 'User B',
        },
        ownerB
      );

      const mapsA = await repository.listFolioMappings(ownerA);
      const mapsB = await repository.listFolioMappings(ownerB);
      assert.equal(mapsA.length, 1);
      assert.equal(mapsA[0].defaultGoalId, goalA._id);
      assert.equal(mapsB.length, 1);
      assert.equal(mapsB[0].defaultGoalId, goalB._id);
    } finally {
      await repository.resetToSeedData(ownerA);
      await repository.resetToSeedData(ownerB);
    }
  });

  it('validates computeAnnualizedXirr edge cases accurately', () => {
    // 1 year exact 10% return
    const xirr10 = computeAnnualizedXirr([
      { date: '2025-01-01', amount: -100000 },
      { date: '2026-01-01', amount: 110000 },
    ]);
    assert.ok(xirr10 !== null && Math.abs(xirr10 - 10) < 0.05, `expected ~10%, got ${xirr10}`);

    // Negative return (-20%)
    const xirrNeg = computeAnnualizedXirr([
      { date: '2025-01-01', amount: -100000 },
      { date: '2026-01-01', amount: 80000 },
    ]);
    assert.ok(xirrNeg !== null && Math.abs(xirrNeg - -20) < 0.05, `expected ~-20%, got ${xirrNeg}`);

    // Span < 180 days returns null
    assert.equal(
      computeAnnualizedXirr([
        { date: '2026-01-01', amount: -10000 },
        { date: '2026-03-01', amount: 11000 },
      ]),
      null
    );

    // Same-sign cashflows return null
    assert.equal(
      computeAnnualizedXirr([
        { date: '2025-01-01', amount: -10000 },
        { date: '2026-01-01', amount: -10000 },
      ]),
      null
    );
  });

  it('auto-aligns tagged goal Equity/Debt corpus after bulk statement import', async () => {
    const owner = `audit-import-align-${Date.now()}`;
    const goal = await repository.createGoal({
      ownerId: owner,
      name: 'Import Align Goal',
      type: 'RETIREMENT',
      startYear: 2027,
      targetYear: 2045,
      baseTargetNeed: 5000000,
      startingCorpus: 0,
      startingEquityCorpus: 0,
      startingDebtCorpus: 0,
      initialMonthlySip: 10000,
    });

    try {
      await repository.bulkImportCamsRows(
        {
          rows: [
            {
              date: '2026-01-05',
              goalId: goal._id,
              fundHouse: 'PPFAS Mutual Fund',
              fundType: 'EQUITY',
              category: 'Flexi Cap',
              schemeName: 'PPFAS Flexi Cap',
              folioNumber: 'ALIGN-EQ-1',
              isin: 'INF879O01027',
              transactionType: 'SIP',
              targetCollection: 'investments',
              amount: 100000,
              units: 1000,
              nav: 100,
              description: 'Systematic Investment',
            },
            {
              date: '2026-02-05',
              goalId: goal._id,
              fundHouse: 'EPFO',
              fundType: 'EPF',
              category: 'EPF',
              schemeName: 'EPF Passbook',
              folioNumber: 'ALIGN-EPF-1',
              isin: '',
              transactionType: 'SIP',
              targetCollection: 'investments',
              amount: 50000,
              units: 50000,
              nav: 1,
              description: 'EPF Monthly Contribution',
            },
          ],
          rememberMappings: true,
        },
        owner
      );

      const refreshed = await repository.getGoal(goal._id, owner);
      assert.ok(refreshed);
      assert.equal(refreshed.startingEquityCorpus, 100000);
      assert.equal(refreshed.startingDebtCorpus, 50000);
      assert.equal(refreshed.startingCorpus, 150000);
    } finally {
      await repository.resetToSeedData(owner);
    }
  });

  it('persists CUSTOM funding strategies and pauses active SIP schedules on lifecycleStatus=PAUSED', async () => {
    const owner = `audit-funding-strategy-${Date.now()}`;
    const goal = await repository.createGoal({
      ownerId: owner,
      name: 'Home Down Payment',
      type: 'CUSTOM',
      startDate: '2027-01-01',
      durationMonths: 60,
      baseTargetNeed: 1000000,
      fundingStrategy: 'DOWN_PAYMENT',
      totalEstimatedCost: 5000000,
      requiredFundingPercent: 20,
      externalFundingAmount: 4000000,
      fundingSources: ['Savings', 'Loan'],
      initialMonthlySip: 12000,
    });

    try {
      assert.equal(goal.fundingStrategy, 'DOWN_PAYMENT');
      assert.equal(goal.totalEstimatedCost, 5000000);
      assert.equal(goal.requiredFundingPercent, 20);
      assert.equal(goal.externalFundingAmount, 4000000);
      assert.deepEqual(goal.fundingSources, ['Savings', 'Loan']);
      assert.equal(goal.lifecycleStatus, 'ACTIVE');
      assert.equal(goal.isCompletedSavings, false);

      const schedulesBefore = (await repository.listSipSchedules(owner)).filter(
        (s) => s.goalId === goal._id
      );
      assert.ok(schedulesBefore.some((s) => s.status === 'ACTIVE'));

      const paused = await repository.updateGoal(
        goal._id,
        { lifecycleStatus: 'PAUSED', fundingStrategy: 'ALREADY_FUNDED' },
        owner
      );
      assert.ok(paused);
      assert.equal(paused.lifecycleStatus, 'PAUSED');
      assert.equal(paused.fundingStrategy, 'ALREADY_FUNDED');
      assert.equal(paused.isCompletedSavings, true);

      const schedulesAfter = (await repository.listSipSchedules(owner)).filter(
        (s) => s.goalId === goal._id
      );
      assert.equal(
        schedulesAfter.some((s) => s.status === 'ACTIVE'),
        false,
        'active SIP schedules must be paused when lifecycleStatus becomes PAUSED'
      );
    } finally {
      await repository.resetToSeedData(owner);
    }
  });
});
