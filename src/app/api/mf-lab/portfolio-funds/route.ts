import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import {
  apiError,
  ensureRepositoryReady,
  guardApiRoute,
} from '../../../../server/lib/apiHelpers.ts';
import { isExecutedInvestment } from '../../../../shared/financeEngine.ts';
import {
  computeSchemeXirr,
  isMfApiEligibleRecord,
  normalizeSchemeNameForMatch,
  round2,
  type MfPortfolioSchemeSummary,
} from '../../../../shared/mfAnalytics.ts';

export const dynamic = 'force-dynamic';

/**
 * Returns ONLY mutual fund schemes that exist in the authenticated user's MongoDB portfolio
 * where money has actually been invested (executed transactions).
 * Non-MF assets (EPF, PPF, FD, RD, etc.) are excluded from MFAPI lookup and counted separately.
 */
export async function GET(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    const [investments, redemptions, holdings] = await Promise.all([
      repository.listInvestments(undefined, auth.userId),
      repository.listRedemptions(undefined, auth.userId),
      repository.listHoldings(auth.userId),
    ]);

    const holdingByKey = new Map<
      string,
      { currentValueOverride: number | null; currentNav: number; isin: string }
    >();
    for (const h of holdings) {
      if (!isMfApiEligibleRecord(h)) continue;
      const k = h.isin?.trim().toUpperCase() || normalizeSchemeNameForMatch(h.schemeName);
      const existing = holdingByKey.get(k);
      const curOverride =
        typeof h.currentValueOverride === 'number' && Number.isFinite(h.currentValueOverride)
          ? h.currentValueOverride
          : null;
      const curNav = Number(h.currentNav ?? 0);
      if (existing) {
        if (curOverride !== null) {
          existing.currentValueOverride = (existing.currentValueOverride ?? 0) + curOverride;
        }
        if (curNav > 0) existing.currentNav = curNav;
        if (!existing.isin && h.isin) existing.isin = h.isin.trim().toUpperCase();
      } else {
        holdingByKey.set(k, {
          currentValueOverride: curOverride,
          currentNav: curNav,
          isin: h.isin?.trim().toUpperCase() ?? '',
        });
      }
    }

    interface Bucket {
      key: string;
      schemeName: string;
      fundHouse: string;
      category: string;
      fundType: string;
      isin: string;
      folios: Set<string>;
      goalIds: Set<string>;
      grossInvested: number;
      grossUnits: number;
      redeemedAmount: number;
      redeemedUnits: number;
      latestNav: number;
      cashFlows: Array<{ date: string; amount: number }>;
      txCount: number;
      firstDate: string | null;
      lastDate: string | null;
    }

    const buckets = new Map<string, Bucket>();
    let skippedNonMfCount = 0;
    const skippedNonMfSchemes = new Set<string>();

    for (const inv of investments) {
      if (!isExecutedInvestment(inv)) continue;
      if (!isMfApiEligibleRecord(inv)) {
        if (!skippedNonMfSchemes.has(inv.schemeName)) {
          skippedNonMfSchemes.add(inv.schemeName);
          skippedNonMfCount += 1;
        }
        continue;
      }

      const isin = String(inv.isin ?? '').trim().toUpperCase();
      const key = isin || normalizeSchemeNameForMatch(inv.schemeName);
      let b = buckets.get(key);
      if (!b) {
        b = {
          key,
          schemeName: inv.schemeName,
          fundHouse: inv.fundHouse || '',
          category: inv.category || '',
          fundType: inv.fundType || 'EQUITY',
          isin,
          folios: new Set(),
          goalIds: new Set(),
          grossInvested: 0,
          grossUnits: 0,
          redeemedAmount: 0,
          redeemedUnits: 0,
          latestNav: 0,
          cashFlows: [],
          txCount: 0,
          firstDate: null,
          lastDate: null,
        };
        buckets.set(key, b);
      }

      const amount = Number(inv.amount ?? 0);
      const units = Number(inv.units ?? 0);
      const nav = Number(inv.nav ?? 0);
      const dateIso = String(inv.date ?? '').slice(0, 10);

      if (inv.folioNumber) b.folios.add(inv.folioNumber);
      if (inv.goalId) b.goalIds.add(inv.goalId);
      if (!b.isin && isin) b.isin = isin;
      if (!b.fundHouse && inv.fundHouse) b.fundHouse = inv.fundHouse;
      if (!b.category && inv.category) b.category = inv.category;

      if (amount > 0) {
        b.grossInvested += amount;
        b.grossUnits += units;
        b.txCount += 1;
        if (dateIso) {
          b.cashFlows.push({ date: dateIso, amount: -amount });
          if (!b.firstDate || dateIso < b.firstDate) b.firstDate = dateIso;
          if (!b.lastDate || dateIso > b.lastDate) {
            b.lastDate = dateIso;
            if (nav > 0) b.latestNav = nav;
          }
        }
      }
    }

    for (const red of redemptions) {
      if (!isMfApiEligibleRecord(red)) continue;
      const key = normalizeSchemeNameForMatch(red.schemeName);
      let b = buckets.get(key);
      if (!b) {
        // Fallback match by scheme name across ISIN-keyed buckets
        for (const existing of buckets.values()) {
          if (normalizeSchemeNameForMatch(existing.schemeName) === key) {
            b = existing;
            break;
          }
        }
      }
      if (!b) continue;
      const amount = Number(red.amount ?? 0);
      const units = Number(red.units ?? 0);
      const dateIso = String(red.date ?? '').slice(0, 10);
      if (amount > 0) {
        b.redeemedAmount += amount;
        b.redeemedUnits += units;
        if (dateIso) {
          b.cashFlows.push({ date: dateIso, amount });
        }
      }
    }

    const funds: MfPortfolioSchemeSummary[] = [];
    for (const b of buckets.values()) {
      const netUnits = Math.max(0, b.grossUnits - b.redeemedUnits);
      const netInvested = Math.max(0, b.grossInvested - b.redeemedAmount);
      if (b.grossInvested <= 0 && netUnits <= 0) continue;

      const hInfo = holdingByKey.get(b.key);
      const latestPortfolioNav =
        hInfo && hInfo.currentNav > 0 ? hInfo.currentNav : b.latestNav;
      const currentValue =
        hInfo && hInfo.currentValueOverride !== null && hInfo.currentValueOverride > 0
          ? hInfo.currentValueOverride
          : netUnits > 0 && latestPortfolioNav > 0
            ? netUnits * latestPortfolioNav
            : netInvested;

      const absAmt = currentValue - netInvested;
      const absPct = netInvested > 0 ? round2((absAmt / netInvested) * 100) : null;
      const xirrPercent = computeSchemeXirr(b.cashFlows, currentValue);

      funds.push({
        key: b.key,
        schemeName: b.schemeName,
        fundHouse: b.fundHouse,
        category: b.category,
        fundType: b.fundType,
        isin: b.isin,
        folios: Array.from(b.folios),
        goalIds: Array.from(b.goalIds),
        investedAmount: Math.round(netInvested * 100) / 100,
        currentValue: Math.round(currentValue * 100) / 100,
        unitsHeld: Math.round(netUnits * 10000) / 10000,
        latestPortfolioNav: Math.round(latestPortfolioNav * 10000) / 10000,
        absoluteReturnAmount: Math.round(absAmt * 100) / 100,
        absoluteReturnPercent: absPct,
        xirrPercent,
        transactionCount: b.txCount,
        firstTransactionDate: b.firstDate,
        lastTransactionDate: b.lastDate,
      });
    }

    funds.sort((a, b) => b.currentValue - a.currentValue);

    return NextResponse.json({
      funds,
      skippedNonMfCount,
      experimental: true,
      sourceOfTruth: 'MONGODB_PORTFOLIO',
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return apiError(err, 'Failed to load invested mutual funds for MF Analytics Lab', 500);
  }
}
