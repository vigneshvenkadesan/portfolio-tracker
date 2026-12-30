/**
 * Experimental Mutual Fund Analytics Engine (MF Analytics Lab)
 *
 * Pure, framework-agnostic math and strict matching helpers built for MFAPI (api.mfapi.in).
 * Completely isolated from GlidePath's core portfolio, SIP, goal, and rebalancing calculations.
 */

import { computeAnnualizedXirr } from './financeEngine.ts';

export interface MfApiSearchResult {
  schemeCode: number;
  schemeName: string;
}

export interface MfApiSchemeMeta {
  fund_house: string;
  scheme_type: string;
  scheme_category: string;
  scheme_code: number;
  scheme_name: string;
  isin_growth?: string | null;
  isin_div_reinvestment?: string | null;
}

export interface MfApiRawNavEntry {
  date: string; // DD-MM-YYYY
  nav: string;
}

export interface MfApiSchemeResponse {
  meta: MfApiSchemeMeta;
  data: MfApiRawNavEntry[];
  status: string;
}

export interface MfNavPoint {
  date: string; // YYYY-MM-DD (UTC-safe ISO date)
  nav: number;
}

export type MfSchemeMatchStatus =
  | 'MATCHED_EXACT_ISIN'
  | 'MATCHED_EXACT_NAME'
  | 'MANUAL_MAPPED'
  | 'UNMATCHED_MANUAL_REQUIRED';

export interface MfRollingReturnStats {
  windowYears: 1 | 3;
  observations: number;
  averageCagr: number | null;
  medianCagr: number | null;
  minCagr: number | null;
  maxCagr: number | null;
  positivePercent: number | null;
}

export interface MfDrawdownInfo {
  maxDrawdownPercent: number | null; // negative percentage, e.g. -32.4
  peakDate: string | null;
  peakNav: number | null;
  troughDate: string | null;
  troughNav: number | null;
  recoveryDate: string | null;
}

export interface MfRiskMetrics {
  dailyStdDevPercent: number | null;
  annualizedVolatilityPercent: number | null;
  sharpeRatio: number | null;
  riskFreeRateUsed: number | null;
  tradingDaysCount: number;
  drawdown: MfDrawdownInfo;
}

export interface MfTrailingReturns {
  '1M': number | null; // absolute %
  '3M': number | null; // absolute %
  '6M': number | null; // absolute %
  '1Y': number | null; // annualized CAGR %
  '3Y': number | null; // annualized CAGR %
  '5Y': number | null; // annualized CAGR %
  sinceInceptionCagr: number | null; // annualized CAGR %
  absoluteReturnSinceInception: number | null; // absolute %
}

export interface MfBenchmarkInfo {
  name: string;
  rationale: string;
  source: 'CATEGORY_HEURISTIC';
  suggestedProxyQuery: string;
  officialSeriesAvailable: false;
  note: string;
}

export interface MfBenchmarkPeriodComparison {
  period: '1Y' | '3Y' | '5Y';
  fundReturn: number | null;
  benchmarkReturn: number | null;
  alpha: number | null; // fund - benchmark
}

export interface MfBenchmarkGrowthPoint {
  date: string;
  fundIndexed: number;
  benchmarkIndexed: number;
}

export interface MfBenchmarkComparison {
  benchmarkCode: number;
  benchmarkName: string;
  dataKind: 'INDEX_FUND_PROXY_ACTUAL_NAV';
  overlapStartDate: string | null;
  overlapEndDate: string | null;
  periods: MfBenchmarkPeriodComparison[];
  growthSeries: MfBenchmarkGrowthPoint[];
}

export interface MfFundAnalytics {
  meta: MfApiSchemeMeta;
  latestNav: number;
  latestNavDate: string;
  earliestNav: number;
  earliestNavDate: string;
  historyCount: number;
  returns: MfTrailingReturns;
  risk: MfRiskMetrics;
  rolling1Y: MfRollingReturnStats;
  rolling3Y: MfRollingReturnStats;
  benchmarkInfo: MfBenchmarkInfo;
  benchmarkComparison: MfBenchmarkComparison | null;
  navSeries: MfNavPoint[]; // downsampled for smooth chart rendering
  fetchedAt: string;
  experimental: true;
}

export interface MfPortfolioSchemeSummary {
  key: string; // normalized key (ISIN or normalized scheme name)
  schemeName: string;
  fundHouse: string;
  category: string;
  fundType: string;
  isin: string;
  folios: string[];
  goalIds: string[];
  investedAmount: number;
  currentValue: number;
  unitsHeld: number;
  latestPortfolioNav: number;
  absoluteReturnAmount: number;
  absoluteReturnPercent: number | null;
  xirrPercent: number | null;
  transactionCount: number;
  firstTransactionDate: string | null;
  lastTransactionDate: string | null;
}

export interface MfSchemeMatchResult {
  status: MfSchemeMatchStatus;
  matchedScheme: MfApiSearchResult | null;
  matchedMeta: MfApiSchemeMeta | null;
  candidates: MfApiSearchResult[];
  reason: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Convert MFAPI "DD-MM-YYYY" date string into UTC-safe ISO "YYYY-MM-DD".
 * Returns null for invalid dates.
 */
export function parseMfApiDateToIso(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const ddmmyyyy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(trimmed);
  if (ddmmyyyy) {
    const [, dd, mm, yyyy] = ddmmyyyy;
    const day = Number(dd);
    const month = Number(mm);
    const year = Number(yyyy);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return null;
    }
    return `${yyyy}-${mm}-${dd}`;
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  return null;
}

function isoToUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function utcMsToIso(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function diffDaysIso(startIso: string, endIso: string): number {
  return Math.round((isoToUtcMs(endIso) - isoToUtcMs(startIso)) / MS_PER_DAY);
}

export function shiftDateByMonthsIso(iso: string, deltaMonths: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + deltaMonths, 1));
  const lastDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d || 1, lastDay));
  return utcMsToIso(dt.getTime());
}

/**
 * Clean, deduplicate, and sort raw MFAPI NAV records ascending by ISO date.
 */
export function parseAndSortNavHistory(raw: MfApiRawNavEntry[] | undefined | null): MfNavPoint[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const byDate = new Map<string, number>();
  for (const row of raw) {
    const iso = parseMfApiDateToIso(row?.date);
    const nav = Number(row?.nav);
    if (!iso || !Number.isFinite(nav) || nav <= 0) continue;
    byDate.set(iso, nav);
  }
  return Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, nav]) => ({ date, nav }));
}

/**
 * Binary-search the latest NAV observation on or before `targetIso`.
 * Returns null if the observation is older than `maxStalenessDays` (handles holidays/gaps cleanly).
 */
export function findNavOnOrBefore(
  sortedNavs: MfNavPoint[],
  targetIso: string,
  maxStalenessDays = 10
): MfNavPoint | null {
  if (sortedNavs.length === 0) return null;
  let lo = 0;
  let hi = sortedNavs.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedNavs[mid].date <= targetIso) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best === -1) return null;
  const candidate = sortedNavs[best];
  const gap = diffDaysIso(candidate.date, targetIso);
  if (gap > maxStalenessDays) return null;
  return candidate;
}

export function round2(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Compute absolute return (%) for short windows (<1Y).
 */
function calcAbsoluteReturn(startNav: number, endNav: number): number | null {
  if (!Number.isFinite(startNav) || !Number.isFinite(endNav) || startNav <= 0) return null;
  return ((endNav / startNav) - 1) * 100;
}

/**
 * Compute annualized CAGR (%) using exact day count / 365.25.
 */
export function calcCagrPercent(
  startNav: number,
  endNav: number,
  startIso: string,
  endIso: string
): number | null {
  if (!Number.isFinite(startNav) || !Number.isFinite(endNav) || startNav <= 0 || endNav <= 0) {
    return null;
  }
  const days = diffDaysIso(startIso, endIso);
  if (days < 1) return null;
  const years = days / 365.25;
  return (Math.pow(endNav / startNav, 1 / years) - 1) * 100;
}

export function computeTrailingReturns(sortedNavs: MfNavPoint[]): MfTrailingReturns {
  const empty: MfTrailingReturns = {
    '1M': null,
    '3M': null,
    '6M': null,
    '1Y': null,
    '3Y': null,
    '5Y': null,
    sinceInceptionCagr: null,
    absoluteReturnSinceInception: null,
  };
  if (sortedNavs.length < 2) return empty;
  const earliest = sortedNavs[0];
  const latest = sortedNavs[sortedNavs.length - 1];

  const getAbs = (monthsBack: number) => {
    const target = shiftDateByMonthsIso(latest.date, -monthsBack);
    const point = findNavOnOrBefore(sortedNavs, target, 10);
    return point ? round2(calcAbsoluteReturn(point.nav, latest.nav)) : null;
  };

  const getCagr = (yearsBack: number) => {
    const target = shiftDateByMonthsIso(latest.date, -yearsBack * 12);
    const point = findNavOnOrBefore(sortedNavs, target, 10);
    return point ? round2(calcCagrPercent(point.nav, latest.nav, point.date, latest.date)) : null;
  };

  const totalDays = diffDaysIso(earliest.date, latest.date);
  return {
    '1M': getAbs(1),
    '3M': getAbs(3),
    '6M': getAbs(6),
    '1Y': getCagr(1),
    '3Y': getCagr(3),
    '5Y': getCagr(5),
    sinceInceptionCagr:
      totalDays >= 30 ? round2(calcCagrPercent(earliest.nav, latest.nav, earliest.date, latest.date)) : null,
    absoluteReturnSinceInception: round2(calcAbsoluteReturn(earliest.nav, latest.nav)),
  };
}

export function computeMaxDrawdown(sortedNavs: MfNavPoint[]): MfDrawdownInfo {
  if (sortedNavs.length < 2) {
    return {
      maxDrawdownPercent: null,
      peakDate: null,
      peakNav: null,
      troughDate: null,
      troughNav: null,
      recoveryDate: null,
    };
  }
  let runningPeak = sortedNavs[0].nav;
  let runningPeakDate = sortedNavs[0].date;

  let maxDd = 0; // <= 0
  let bestPeakDate = sortedNavs[0].date;
  let bestPeakNav = sortedNavs[0].nav;
  let bestTroughDate = sortedNavs[0].date;
  let bestTroughNav = sortedNavs[0].nav;
  let bestTroughIdx = 0;

  for (let i = 1; i < sortedNavs.length; i++) {
    const pt = sortedNavs[i];
    if (pt.nav >= runningPeak) {
      runningPeak = pt.nav;
      runningPeakDate = pt.date;
    } else {
      const dd = ((pt.nav - runningPeak) / runningPeak) * 100;
      if (dd < maxDd) {
        maxDd = dd;
        bestPeakDate = runningPeakDate;
        bestPeakNav = runningPeak;
        bestTroughDate = pt.date;
        bestTroughNav = pt.nav;
        bestTroughIdx = i;
      }
    }
  }

  let recoveryDate: string | null = null;
  if (maxDd < 0) {
    for (let i = bestTroughIdx + 1; i < sortedNavs.length; i++) {
      if (sortedNavs[i].nav >= bestPeakNav) {
        recoveryDate = sortedNavs[i].date;
        break;
      }
    }
  }

  return {
    maxDrawdownPercent: round2(maxDd),
    peakDate: maxDd < 0 ? bestPeakDate : null,
    peakNav: maxDd < 0 ? round2(bestPeakNav) : null,
    troughDate: maxDd < 0 ? bestTroughDate : null,
    troughNav: maxDd < 0 ? round2(bestTroughNav) : null,
    recoveryDate,
  };
}

/**
 * Sample standard deviation of daily simple returns, annualized volatility (sqrt(252)),
 * max drawdown, and optional Sharpe ratio (ONLY when riskFreeRatePercent is supplied).
 */
export function computeRiskMetrics(
  sortedNavs: MfNavPoint[],
  riskFreeRatePercent?: number | null
): MfRiskMetrics {
  const drawdown = computeMaxDrawdown(sortedNavs);
  const dailyReturns: number[] = [];

  for (let i = 1; i < sortedNavs.length; i++) {
    const prev = sortedNavs[i - 1];
    const curr = sortedNavs[i];
    // Skip very large stale gaps (> 15 days) to avoid distorting daily volatility
    if (prev.nav > 0 && diffDaysIso(prev.date, curr.date) <= 15) {
      dailyReturns.push((curr.nav - prev.nav) / prev.nav);
    }
  }

  const hasValidRf =
    typeof riskFreeRatePercent === 'number' && Number.isFinite(riskFreeRatePercent);

  if (dailyReturns.length < 2) {
    return {
      dailyStdDevPercent: null,
      annualizedVolatilityPercent: null,
      sharpeRatio: null,
      riskFreeRateUsed: hasValidRf ? riskFreeRatePercent! : null,
      tradingDaysCount: dailyReturns.length,
      drawdown,
    };
  }

  const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
  const variance =
    dailyReturns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (dailyReturns.length - 1);
  const dailyStdDev = Math.sqrt(Math.max(0, variance));
  const annualizedVolPct = dailyStdDev * Math.sqrt(252) * 100;

  let sharpeRatio: number | null = null;
  if (hasValidRf && annualizedVolPct > 0) {
    // Use 3Y CAGR when available, else since-inception CAGR, else annualized mean return
    const trailing = computeTrailingReturns(sortedNavs);
    const annualizedReturnPct =
      trailing['3Y'] ?? trailing.sinceInceptionCagr ?? mean * 252 * 100;
    if (annualizedReturnPct !== null && Number.isFinite(annualizedReturnPct)) {
      sharpeRatio = round2((annualizedReturnPct - riskFreeRatePercent!) / annualizedVolPct);
    }
  }

  return {
    dailyStdDevPercent: round2(dailyStdDev * 100),
    annualizedVolatilityPercent: round2(annualizedVolPct),
    sharpeRatio,
    riskFreeRateUsed: hasValidRf ? riskFreeRatePercent! : null,
    tradingDaysCount: dailyReturns.length,
    drawdown,
  };
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Compute rolling N-year CAGR statistics across the historical NAV series.
 * Samples roughly weekly/monthly points if history is very long to keep computation crisp.
 */
export function computeRollingReturns(
  sortedNavs: MfNavPoint[],
  windowYears: 1 | 3
): MfRollingReturnStats {
  const empty: MfRollingReturnStats = {
    windowYears,
    observations: 0,
    averageCagr: null,
    medianCagr: null,
    minCagr: null,
    maxCagr: null,
    positivePercent: null,
  };
  if (sortedNavs.length < 30) return empty;
  const latestDate = sortedNavs[sortedNavs.length - 1].date;
  const earliestPossibleEnd = shiftDateByMonthsIso(sortedNavs[0].date, windowYears * 12);
  if (earliestPossibleEnd > latestDate) return empty;

  // Step through observations (~every 5 trading days for >1000 points for speed + accuracy)
  const step = sortedNavs.length > 1500 ? 5 : 1;
  const cagrs: number[] = [];

  for (let i = 0; i < sortedNavs.length; i += step) {
    const endPt = sortedNavs[i];
    if (endPt.date < earliestPossibleEnd) continue;
    const startTarget = shiftDateByMonthsIso(endPt.date, -windowYears * 12);
    const startPt = findNavOnOrBefore(sortedNavs, startTarget, 10);
    if (!startPt) continue;
    const cagr = calcCagrPercent(startPt.nav, endPt.nav, startPt.date, endPt.date);
    if (cagr !== null && Number.isFinite(cagr)) {
      cagrs.push(cagr);
    }
  }

  if (cagrs.length === 0) return empty;
  const sum = cagrs.reduce((s, v) => s + v, 0);
  const min = Math.min(...cagrs);
  const max = Math.max(...cagrs);
  const positiveCount = cagrs.filter((v) => v > 0).length;

  return {
    windowYears,
    observations: cagrs.length,
    averageCagr: round2(sum / cagrs.length),
    medianCagr: round2(medianOf(cagrs)),
    minCagr: round2(min),
    maxCagr: round2(max),
    positivePercent: round2((positiveCount / cagrs.length) * 100),
  };
}

/**
 * Downsample a sorted NAV series for charting while preserving first, last,
 * and local extremes in each bucket.
 */
export function downsampleNavSeries(sortedNavs: MfNavPoint[], maxPoints = 240): MfNavPoint[] {
  if (sortedNavs.length <= maxPoints) return sortedNavs;
  const out: MfNavPoint[] = [sortedNavs[0]];
  const step = (sortedNavs.length - 2) / (maxPoints - 2);
  for (let i = 1; i < maxPoints - 1; i++) {
    const idx = Math.min(sortedNavs.length - 2, Math.round(i * step));
    out.push(sortedNavs[idx]);
  }
  out.push(sortedNavs[sortedNavs.length - 1]);
  return out;
}

/**
 * Infer a category reference benchmark from MFAPI `scheme_category` / `scheme_name`.
 * MFAPI does not supply benchmark names or historical index values.
 */
export function inferBenchmarkFromCategory(
  schemeCategory?: string | null,
  schemeName?: string | null
): MfBenchmarkInfo {
  const hay = `${schemeCategory ?? ''} ${schemeName ?? ''}`.toLowerCase();

  let name = 'Nifty 500 TRI';
  let rationale = 'Broad diversified equity reference benchmark.';
  let suggestedProxyQuery = 'Nifty 500 Index Fund Direct Growth';

  if (hay.includes('large cap') || hay.includes('nifty 50') || hay.includes('sensex')) {
    name = 'Nifty 50 TRI';
    rationale = 'Large-cap / blue-chip Indian equity category.';
    suggestedProxyQuery = 'UTI Nifty 50 Index Fund Direct Growth';
  } else if (hay.includes('mid cap') || hay.includes('midcap')) {
    name = 'Nifty Midcap 150 TRI';
    rationale = 'Mid-cap Indian equity category.';
    suggestedProxyQuery = 'Motilal Oswal Nifty Midcap 150 Index Fund Direct Growth';
  } else if (hay.includes('small cap') || hay.includes('smallcap')) {
    name = 'Nifty Smallcap 250 TRI';
    rationale = 'Small-cap Indian equity category.';
    suggestedProxyQuery = 'Nippon India Nifty Smallcap 250 Index Fund Direct Growth';
  } else if (hay.includes('nifty next 50') || hay.includes('next 50')) {
    name = 'Nifty Next 50 TRI';
    rationale = 'Large-mid / Nifty Next 50 index category.';
    suggestedProxyQuery = 'UTI Nifty Next 50 Index Fund Direct Growth';
  } else if (hay.includes('large & mid') || hay.includes('large and mid')) {
    name = 'Nifty LargeMidcap 250 TRI';
    rationale = 'Large & mid-cap blended equity category.';
    suggestedProxyQuery = 'Zerodha Nifty LargeMidcap 250 Index Fund Direct Growth';
  } else if (
    hay.includes('flexi cap') ||
    hay.includes('multi cap') ||
    hay.includes('elss') ||
    hay.includes('tax saver') ||
    hay.includes('value') ||
    hay.includes('contra') ||
    hay.includes('focused')
  ) {
    name = 'Nifty 500 TRI';
    rationale = 'Multi-cap / flexi-cap / ELSS diversified equity category.';
    suggestedProxyQuery = 'Motilal Oswal Nifty 500 Index Fund Direct Growth';
  } else if (hay.includes('liquid') || hay.includes('overnight') || hay.includes('money market')) {
    name = 'CRISIL Liquid Debt Index';
    rationale = 'Ultra-short / liquid fixed-income category.';
    suggestedProxyQuery = 'Liquid Fund Direct Growth';
  } else if (
    hay.includes('debt') ||
    hay.includes('bond') ||
    hay.includes('gilt') ||
    hay.includes('short duration') ||
    hay.includes('corporate') ||
    hay.includes('banking and psu')
  ) {
    name = 'CRISIL Short Duration Debt Index';
    rationale = 'Debt / fixed-income category.';
    suggestedProxyQuery = 'Bharat Bond ETF';
  } else if (hay.includes('hybrid') || hay.includes('balanced') || hay.includes('aggressive')) {
    name = 'CRISIL Hybrid 35+65 Aggressive Index';
    rationale = 'Hybrid equity-debt allocation category.';
    suggestedProxyQuery = 'Nifty 50 Index Fund Direct Growth';
  } else if (hay.includes('gold')) {
    name = 'Domestic Gold Price Index';
    rationale = 'Gold commodity fund category.';
    suggestedProxyQuery = 'SBI Gold Fund Direct Growth';
  }

  return {
    name,
    rationale,
    source: 'CATEGORY_HEURISTIC',
    suggestedProxyQuery,
    officialSeriesAvailable: false,
    note: 'MFAPI does not provide official benchmark index history. Pick an optional index-fund proxy below to compare against actual MFAPI NAV data.',
  };
}

/**
 * Compare fund NAV history against an actual benchmark index-fund proxy NAV series
 * over matching overlapping periods only.
 */
export function buildBenchmarkComparison(
  fundNavs: MfNavPoint[],
  benchmarkNavs: MfNavPoint[],
  benchmarkCode: number,
  benchmarkName: string
): MfBenchmarkComparison | null {
  if (fundNavs.length < 2 || benchmarkNavs.length < 2) return null;

  const overlapStart =
    fundNavs[0].date > benchmarkNavs[0].date ? fundNavs[0].date : benchmarkNavs[0].date;
  const overlapEnd =
    fundNavs[fundNavs.length - 1].date < benchmarkNavs[benchmarkNavs.length - 1].date
      ? fundNavs[fundNavs.length - 1].date
      : benchmarkNavs[benchmarkNavs.length - 1].date;

  if (overlapStart >= overlapEnd) return null;

  const periods: MfBenchmarkPeriodComparison[] = (['1Y', '3Y', '5Y'] as const).map((period) => {
    const years = Number(period[0]);
    const targetStart = shiftDateByMonthsIso(overlapEnd, -years * 12);
    const fEnd = findNavOnOrBefore(fundNavs, overlapEnd, 10);
    const bEnd = findNavOnOrBefore(benchmarkNavs, overlapEnd, 10);
    const fStart = findNavOnOrBefore(fundNavs, targetStart, 10);
    const bStart = findNavOnOrBefore(benchmarkNavs, targetStart, 10);

    if (!fEnd || !bEnd || !fStart || !bStart || fStart.date < overlapStart || bStart.date < overlapStart) {
      return { period, fundReturn: null, benchmarkReturn: null, alpha: null };
    }
    const fCagr = round2(calcCagrPercent(fStart.nav, fEnd.nav, fStart.date, fEnd.date));
    const bCagr = round2(calcCagrPercent(bStart.nav, bEnd.nav, bStart.date, bEnd.date));
    const alpha = fCagr !== null && bCagr !== null ? round2(fCagr - bCagr) : null;
    return { period, fundReturn: fCagr, benchmarkReturn: bCagr, alpha };
  });

  // Rebase both to 100 on overlapping dates (exact date intersections)
  const benchMap = new Map<string, number>();
  for (const pt of benchmarkNavs) {
    if (pt.date >= overlapStart && pt.date <= overlapEnd) {
      benchMap.set(pt.date, pt.nav);
    }
  }
  const common: Array<{ date: string; fund: number; bench: number }> = [];
  for (const pt of fundNavs) {
    if (pt.date < overlapStart || pt.date > overlapEnd) continue;
    const bVal = benchMap.get(pt.date);
    if (bVal !== undefined && bVal > 0 && pt.nav > 0) {
      common.push({ date: pt.date, fund: pt.nav, bench: bVal });
    }
  }

  let growthSeries: MfBenchmarkGrowthPoint[] = [];
  if (common.length >= 2) {
    const fBase = common[0].fund;
    const bBase = common[0].bench;
    const maxPts = 180;
    const step = common.length > maxPts ? (common.length - 1) / (maxPts - 1) : 1;
    const sampled: typeof common = [];
    if (common.length <= maxPts) {
      sampled.push(...common);
    } else {
      for (let i = 0; i < maxPts - 1; i++) {
        sampled.push(common[Math.round(i * step)]);
      }
      sampled.push(common[common.length - 1]);
    }
    growthSeries = sampled.map((pt) => ({
      date: pt.date,
      fundIndexed: round2((pt.fund / fBase) * 100) ?? 100,
      benchmarkIndexed: round2((pt.bench / bBase) * 100) ?? 100,
    }));
  }

  return {
    benchmarkCode,
    benchmarkName,
    dataKind: 'INDEX_FUND_PROXY_ACTUAL_NAV',
    overlapStartDate: overlapStart,
    overlapEndDate: overlapEnd,
    periods,
    growthSeries,
  };
}

export function buildMfFundAnalytics(
  response: MfApiSchemeResponse,
  options?: {
    riskFreeRatePercent?: number | null;
    benchmarkResponse?: MfApiSchemeResponse | null;
  }
): MfFundAnalytics {
  const sortedNavs = parseAndSortNavHistory(response.data);
  if (sortedNavs.length === 0) {
    throw new Error('No valid historical NAV records returned by MFAPI for this scheme.');
  }
  const earliest = sortedNavs[0];
  const latest = sortedNavs[sortedNavs.length - 1];
  const returns = computeTrailingReturns(sortedNavs);
  const risk = computeRiskMetrics(sortedNavs, options?.riskFreeRatePercent);
  const rolling1Y = computeRollingReturns(sortedNavs, 1);
  const rolling3Y = computeRollingReturns(sortedNavs, 3);
  const benchmarkInfo = inferBenchmarkFromCategory(
    response.meta?.scheme_category,
    response.meta?.scheme_name
  );

  let benchmarkComparison: MfBenchmarkComparison | null = null;
  if (options?.benchmarkResponse && Array.isArray(options.benchmarkResponse.data)) {
    const benchNavs = parseAndSortNavHistory(options.benchmarkResponse.data);
    benchmarkComparison = buildBenchmarkComparison(
      sortedNavs,
      benchNavs,
      options.benchmarkResponse.meta.scheme_code,
      options.benchmarkResponse.meta.scheme_name
    );
  }

  return {
    meta: response.meta,
    latestNav: latest.nav,
    latestNavDate: latest.date,
    earliestNav: earliest.nav,
    earliestNavDate: earliest.date,
    historyCount: sortedNavs.length,
    returns,
    risk,
    rolling1Y,
    rolling3Y,
    benchmarkInfo,
    benchmarkComparison,
    navSeries: downsampleNavSeries(sortedNavs, 260),
    fetchedAt: new Date().toISOString(),
    experimental: true,
  };
}

/**
 * Compute XIRR exclusively from actual user transaction cash flows + current valuation.
 * Never derives XIRR from NAV history alone.
 */
export function computeSchemeXirr(
  cashFlows: Array<{ date: string; amount: number }>,
  currentValue: number,
  valuationDateIso?: string
): number | null {
  if (!Array.isArray(cashFlows) || cashFlows.length === 0) return null;
  const flows = [...cashFlows];
  if (currentValue > 0) {
    const todayIso = valuationDateIso ?? new Date().toISOString().slice(0, 10);
    flows.push({ date: todayIso, amount: currentValue });
  }
  const xirr = computeAnnualizedXirr(flows);
  return xirr !== null && Number.isFinite(xirr) ? round2(xirr) : null;
}

/**
 * Normalize a mutual fund scheme name for strict exact matching.
 * Strips punctuation and collapses whitespace without dropping Direct/Regular or Growth/IDCW tokens.
 */
export function normalizeSchemeNameForMatch(name: string): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\bplan\b/g, '')
    .replace(/\boption\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isExactSchemeNameMatch(a: string, b: string): boolean {
  const na = normalizeSchemeNameForMatch(a);
  const nb = normalizeSchemeNameForMatch(b);
  return na.length > 0 && na === nb;
}

/**
 * Build a concise search query for MFAPI `/mf/search?q=...` from a CAMS scheme name.
 */
export function buildMfSearchQuery(schemeName: string): string {
  const cleaned = String(schemeName ?? '')
    .replace(/[-–—]/g, ' ')
    .replace(/\b(direct|regular|plan|growth|option|idcw|dividend|payout|reinvestment|formerly)\b/gi, ' ')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter(Boolean).slice(0, 5);
  return words.join(' ');
}

/**
 * Identify whether an investment/holding record is likely a Mutual Fund eligible for MFAPI lookup
 * (excludes EPF, PPF, FD, RD, SGB, etc.).
 */
export function isMfApiEligibleRecord(record: {
  fundType?: string;
  category?: string;
  fundHouse?: string;
  schemeName?: string;
  isin?: string;
}): boolean {
  const ft = String(record.fundType ?? '').toUpperCase();
  const nonMfTypes = new Set(['EPF', 'PPF', 'FD', 'RD', 'NPS', 'SGB', 'GOLD', 'BONDS', 'CASH']);
  if (nonMfTypes.has(ft)) return false;

  const hay = `${record.fundHouse ?? ''} ${record.category ?? ''} ${record.schemeName ?? ''}`.toLowerCase();
  if (
    hay.includes('epfo') ||
    hay.includes('provident fund') ||
    hay.includes('public provident') ||
    /\bppf\b/.test(hay) ||
    /\bepf\b/.test(hay) ||
    /\bfixed deposit\b/.test(hay) ||
    /\brecurring deposit\b/.test(hay)
  ) {
    return false;
  }
  return true;
}
