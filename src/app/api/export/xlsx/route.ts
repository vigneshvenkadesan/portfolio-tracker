import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute } from '../../../../server/lib/apiHelpers.ts';
import { buildMultiSheetXlsxBuffer } from '../../../../server/services/xlsxBuilder.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;
    const [backup, dashboard] = await Promise.all([
      repository.exportAllCollections(auth.userId),
      repository.getDashboardSummary(auth.userId),
    ]);

    const buf = buildMultiSheetXlsxBuffer([
      {
        name: 'Holdings',
        rows: dashboard.holdings.map((h) => ({
          Goal: h.goalName,
          'Fund House': h.fundHouse,
          Scheme: h.schemeName,
          Folio: h.folioNumber,
          Type: h.fundType,
          Category: h.category,
          Status: h.status,
          'Net Invested (INR)': h.netInvested,
          'Current Value (INR)': h.currentValue,
          'Realized Gains (INR)': h.realizedGains,
          'Unrealized Gains (INR)': h.unrealizedGains,
          'Return %': h.returnPercent,
          Notes: h.notes,
        })),
      },
      {
        name: 'Goals',
        rows: backup.goals.map((g) => ({
          Name: g.name,
          Type: g.type,
          'Start Year': g.startYear,
          'Target Year': g.targetYear,
          'Starting Corpus (INR)': g.startingCorpus,
          'Initial Monthly SIP (INR)': g.initialMonthlySip,
          'Base Target Need (INR)': g.baseTargetNeed,
          'Inflation %': g.inflationRate,
          'Equity Return %': g.equityReturnAssumption,
          'Debt Return %': g.debtReturnAssumption,
          'Drift Threshold %': g.rebalanceDriftThreshold,
        })),
      },
      {
        name: 'Investments',
        rows: backup.investments.map((i) => ({
          Date: i.date,
          GoalId: i.goalId,
          'Fund House': i.fundHouse,
          Scheme: i.schemeName,
          Folio: i.folioNumber,
          Type: i.fundType,
          Category: i.category,
          TxType: i.transactionType,
          'Amount (INR)': i.amount,
          Units: i.units,
          NAV: i.nav,
          Source: i.source,
          Notes: i.notes,
        })),
      },
      {
        name: 'Redemptions',
        rows: backup.redemptions.map((r) => ({
          Date: r.date,
          GoalId: r.goalId,
          'Fund House': r.fundHouse,
          Scheme: r.schemeName,
          Folio: r.folioNumber,
          Type: r.fundType,
          TxType: r.transactionType,
          'Amount (INR)': r.amount,
          Units: r.units,
          NAV: r.nav,
          'Realized Gains (INR)': r.realizedGains,
          Reason: r.reason,
          Source: r.source,
        })),
      },
      {
        name: 'Annual Snapshots',
        rows: backup.portfolioSnapshots.map((s) => ({
          Year: s.year,
          Label: s.label,
          Date: s.snapshotDate,
          'Existing Corpus': s.existingCorpus,
          'Current Year Investment': s.currentYearInvestment,
          'Current Value': s.currentValue,
          Gains: s.gains,
          'Gain %': s.gainPercent,
          'Benchmark %': s.benchmarkReturnPercent,
          'Target Corpus': s.targetCorpus,
          'Funding Ratio %': s.goalFundingRatio,
          Notes: s.notes,
        })),
      },
      {
        name: 'Folio Mappings',
        rows: backup.folioGoalMappings.map((m) => ({
          Folio: m.folioNumber,
          ISIN: m.isin,
          Scheme: m.schemeName,
          GoalId: m.defaultGoalId,
          Holder: m.accountHolder,
        })),
      },
      {
        name: 'SIP Schedules',
        rows: (backup.sipSchedules ?? []).map((s) => ({
          GoalId: s.goalId,
          Portfolio: s.portfolioName,
          Scheme: s.schemeName,
          Asset: s.assetAllocation,
          'Amount (INR)': s.amount,
          Day: s.dayOfMonth,
          Frequency: s.frequency,
          StartDate: s.startDate,
          EndDate: s.endDate ?? '',
          Status: s.status,
          LastGenerated: s.lastGeneratedDate ?? '',
        })),
      },
    ]);

    const dateStamp = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="glidepath-portfolio-${dateStamp}.xlsx"`,
      },
    });
  } catch (err) {
    return apiError(err, 'Excel export failed', 500);
  }
}
