import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBenchmarkComparison,
  buildMfFundAnalytics,
  computeMaxDrawdown,
  computeRiskMetrics,
  computeRollingReturns,
  computeSchemeXirr,
  computeTrailingReturns,
  findNavOnOrBefore,
  isExactSchemeNameMatch,
  isMfApiEligibleRecord,
  parseAndSortNavHistory,
  parseMfApiDateToIso,
  type MfNavPoint,
} from './mfAnalytics.ts';

function generateDailySeries(startIso: string, days: number, dailyRate: number): MfNavPoint[] {
  const out: MfNavPoint[] = [];
  const [y, m, d] = startIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  let nav = 100;
  for (let i = 0; i <= days; i++) {
    out.push({
      date: dt.toISOString().slice(0, 10),
      nav: Math.round(nav * 10000) / 10000,
    });
    dt.setUTCDate(dt.getUTCDate() + 1);
    nav *= 1 + dailyRate;
  }
  return out;
}

describe('MF Analytics Lab (experimental MFAPI engine)', () => {
  it('parses DD-MM-YYYY MFAPI dates safely and rejects invalid dates', () => {
    assert.equal(parseMfApiDateToIso('26-10-2024'), '2024-10-26');
    assert.equal(parseMfApiDateToIso('01-01-2020'), '2020-01-01');
    assert.equal(parseMfApiDateToIso('31-02-2024'), null);
    assert.equal(parseMfApiDateToIso('not-a-date'), null);
  });

  it('cleans, deduplicates, and sorts raw NAV entries ascending', () => {
    const cleaned = parseAndSortNavHistory([
      { date: '03-01-2025', nav: '103.50' },
      { date: '01-01-2025', nav: '100.00' },
      { date: '02-01-2025', nav: '0' }, // invalid non-positive
      { date: '02-01-2025', nav: 'NaN' },
      { date: '03-01-2025', nav: '104.00' }, // duplicate keeps latest
    ]);
    assert.equal(cleaned.length, 2);
    assert.deepEqual(cleaned[0], { date: '2025-01-01', nav: 100 });
    assert.deepEqual(cleaned[1], { date: '2025-01-03', nav: 104 });
  });

  it('resolves holidays using findNavOnOrBefore and enforces max staleness', () => {
    const navs: MfNavPoint[] = [
      { date: '2025-01-03', nav: 100 }, // Friday
      { date: '2025-01-06', nav: 102 }, // Monday
    ];
    // Sunday resolves to Friday
    assert.equal(findNavOnOrBefore(navs, '2025-01-05', 5)?.nav, 100);
    // Date > maxStalenessDays after last point returns null
    assert.equal(findNavOnOrBefore(navs, '2025-01-30', 10), null);
  });

  it('computes accurate trailing returns and nulls out insufficient history', () => {
    // 2 years of constant ~10% annual growth
    const dailyRate = Math.pow(1.1, 1 / 365.25) - 1;
    const navs = generateDailySeries('2023-01-01', 731, dailyRate);
    const returns = computeTrailingReturns(navs);

    assert.ok(returns['1Y'] !== null && Math.abs(returns['1Y'] - 10) < 0.25);
    assert.ok(returns.sinceInceptionCagr !== null && Math.abs(returns.sinceInceptionCagr - 10) < 0.25);
    // Only 2 years of data -> 3Y & 5Y must be null
    assert.equal(returns['3Y'], null);
    assert.equal(returns['5Y'], null);
    assert.ok(returns['1M'] !== null && returns['1M'] > 0);
  });

  it('computes max drawdown peak, trough, and recovery accurately', () => {
    const navs: MfNavPoint[] = [
      { date: '2024-01-01', nav: 100 },
      { date: '2024-02-01', nav: 120 }, // peak
      { date: '2024-03-01', nav: 90 }, // trough (-25% from 120)
      { date: '2024-04-01', nav: 110 },
      { date: '2024-05-01', nav: 125 }, // recovered
    ];
    const dd = computeMaxDrawdown(navs);
    assert.equal(dd.maxDrawdownPercent, -25);
    assert.equal(dd.peakDate, '2024-02-01');
    assert.equal(dd.troughDate, '2024-03-01');
    assert.equal(dd.recoveryDate, '2024-05-01');
  });

  it('computes Sharpe ratio ONLY when a risk-free rate is supplied', () => {
    const navs = generateDailySeries('2022-01-01', 800, 0.0005).map((p, i) => ({
      ...p,
      nav: p.nav * (1 + (i % 2 === 0 ? 0.004 : -0.003)),
    }));
    const withoutRf = computeRiskMetrics(navs, null);
    assert.equal(withoutRf.sharpeRatio, null);
    assert.ok(withoutRf.annualizedVolatilityPercent !== null && withoutRf.annualizedVolatilityPercent > 0);

    const withRf = computeRiskMetrics(navs, 6.5);
    assert.ok(withRf.sharpeRatio !== null && Number.isFinite(withRf.sharpeRatio));
    assert.equal(withRf.riskFreeRateUsed, 6.5);
  });

  it('computes rolling 1Y returns and marks 3Y insufficient when history is short', () => {
    const dailyRate = Math.pow(1.12, 1 / 365.25) - 1;
    const navs = generateDailySeries('2023-01-01', 550, dailyRate);
    const r1 = computeRollingReturns(navs, 1);
    const r3 = computeRollingReturns(navs, 3);
    assert.ok(r1.observations > 50);
    assert.ok(r1.averageCagr !== null && Math.abs(r1.averageCagr - 12) < 0.3);
    assert.equal(r1.positivePercent, 100);
    assert.equal(r3.observations, 0);
    assert.equal(r3.averageCagr, null);
  });

  it('builds benchmark comparison on matching overlapping dates only', () => {
    const fundRate = Math.pow(1.14, 1 / 365.25) - 1;
    const benchRate = Math.pow(1.1, 1 / 365.25) - 1;
    const fundNavs = generateDailySeries('2022-01-01', 1200, fundRate);
    const benchNavs = generateDailySeries('2022-06-01', 1050, benchRate);
    const comp = buildBenchmarkComparison(fundNavs, benchNavs, 120716, 'UTI Nifty 50 Index Fund');
    assert.ok(comp);
    assert.equal(comp.overlapStartDate, '2022-06-01');
    const p1y = comp.periods.find((p) => p.period === '1Y');
    assert.ok(p1y && p1y.alpha !== null && p1y.alpha > 3.5 && p1y.alpha < 4.5);
    assert.equal(comp.growthSeries[0].fundIndexed, 100);
    assert.equal(comp.growthSeries[0].benchmarkIndexed, 100);
  });

  it('computes XIRR from actual cash flows only', () => {
    const xirr = computeSchemeXirr([{ date: '2025-01-01', amount: -100000 }], 110000, '2026-01-01');
    assert.ok(xirr !== null && Math.abs(xirr - 10) < 0.1);
    assert.equal(computeSchemeXirr([], 110000, '2026-01-01'), null);
  });

  it('matches scheme names strictly and excludes non-MF assets', () => {
    assert.equal(
      isExactSchemeNameMatch(
        'Parag Parikh Flexi Cap Fund - Direct Plan - Growth',
        'Parag Parikh Flexi Cap Fund Direct Growth'
      ),
      true
    );
    assert.equal(
      isExactSchemeNameMatch(
        'Parag Parikh Flexi Cap Fund - Direct Plan - Growth',
        'Parag Parikh Flexi Cap Fund - Regular Plan - Growth'
      ),
      false
    );
    assert.equal(isMfApiEligibleRecord({ fundType: 'EQUITY', schemeName: 'PPFAS Flexi Cap' }), true);
    assert.equal(isMfApiEligibleRecord({ fundType: 'EPF', schemeName: 'Employees Provident Fund' }), false);
    assert.equal(isMfApiEligibleRecord({ fundType: 'DEBT', schemeName: 'Public Provident Fund (PPF)' }), false);
    assert.equal(isMfApiEligibleRecord({ fundType: 'DEBT', schemeName: 'HDFC Fixed Deposit' }), false);
  });

  it('builds end-to-end MfFundAnalytics payload from raw MFAPI response', () => {
    const raw = generateDailySeries('2023-01-01', 420, 0.0004).map((p) => {
      const [y, m, d] = p.date.split('-');
      return { date: `${d}-${m}-${y}`, nav: String(p.nav) };
    });
    const res = buildMfFundAnalytics(
      {
        status: 'SUCCESS',
        meta: {
          fund_house: 'PPFAS Mutual Fund',
          scheme_type: 'Open Ended Schemes',
          scheme_category: 'Equity Scheme - Flexi Cap Fund',
          scheme_code: 122639,
          scheme_name: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth',
          isin_growth: 'INF879O01027',
          isin_div_reinvestment: null,
        },
        data: raw.reverse(), // MFAPI returns newest first
      },
      { riskFreeRatePercent: 6.5 }
    );
    assert.equal(res.experimental, true);
    assert.equal(res.benchmarkInfo.name, 'Nifty 500 TRI');
    assert.equal(res.benchmarkInfo.officialSeriesAvailable, false);
    assert.ok(res.returns['1Y'] !== null);
    assert.ok(res.risk.sharpeRatio !== null);
  });
});
