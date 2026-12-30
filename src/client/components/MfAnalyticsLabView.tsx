'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Info,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  MfApiSearchResult,
  MfFundAnalytics,
  MfPortfolioSchemeSummary,
  MfSchemeMatchResult,
  MfSchemeMatchStatus,
} from '../../shared/mfAnalytics.ts';
import type { CurrencyFormat } from '../../shared/types.ts';

interface MfAnalyticsLabViewProps {
  currencyFormat: CurrencyFormat;
  userId?: string;
}

interface StoredMapping {
  schemeCode: number;
  schemeName: string;
}

interface MatchState {
  status: MfSchemeMatchStatus | 'LOADING' | 'ERROR';
  schemeCode: number | null;
  matchedName: string | null;
  reason: string;
  candidates: MfApiSearchResult[];
}

function fmtPct(v: number | null | undefined, signed = true): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(2)}%`;
}

function storageKeyForUser(userId?: string): string {
  return `glidepath_mf_lab_mappings_v1_${userId || 'default'}`;
}

function loadStoredMappings(userId?: string): Record<string, StoredMapping> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKeyForUser(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveStoredMappings(userId: string | undefined, map: Record<string, StoredMapping>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKeyForUser(userId), JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function matchBadge(status: MatchState['status']) {
  switch (status) {
    case 'MATCHED_EXACT_ISIN':
      return { label: 'EXACT ISIN', cls: 'bg-[var(--mint)] text-[var(--ink)]' };
    case 'MATCHED_EXACT_NAME':
      return { label: 'EXACT NAME', cls: 'bg-[var(--yellow)] text-[var(--ink)]' };
    case 'MANUAL_MAPPED':
      return { label: 'MAPPED', cls: 'bg-[var(--lime)] text-[var(--ink)]' };
    case 'UNMATCHED_MANUAL_REQUIRED':
      return { label: 'MANUAL MAP', cls: 'bg-[var(--vermilion)] text-[var(--paper)]' };
    case 'ERROR':
      return { label: 'API ERROR', cls: 'bg-[var(--vermilion)] text-[var(--paper)]' };
    default:
      return { label: 'MATCHING…', cls: 'bg-[var(--paper)] text-[var(--ink)]' };
  }
}

export function MfAnalyticsLabView({ currencyFormat, userId }: MfAnalyticsLabViewProps) {
  const [funds, setFunds] = useState<MfPortfolioSchemeSummary[]>([]);
  const [skippedNonMfCount, setSkippedNonMfCount] = useState(0);
  const [loadingFunds, setLoadingFunds] = useState(true);
  const [fundsError, setFundsError] = useState<string | null>(null);

  const [manualMappings, setManualMappings] = useState<Record<string, StoredMapping>>({});
  const [matchStates, setMatchStates] = useState<Record<string, MatchState>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<MfFundAnalytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const [navRange, setNavRange] = useState<'1Y' | '3Y' | '5Y' | 'ALL'>('3Y');
  const [riskFreeInput, setRiskFreeInput] = useState<string>('');
  const [showMethodology, setShowMethodology] = useState(false);

  // Benchmark proxy state
  const [benchmarkProxy, setBenchmarkProxy] = useState<StoredMapping | null>(null);
  const [benchQuery, setBenchQuery] = useState('');
  const [benchResults, setBenchResults] = useState<MfApiSearchResult[]>([]);
  const [benchSearching, setBenchSearching] = useState(false);

  // Manual mapping modal state
  const [mappingTargetFund, setMappingTargetFund] = useState<MfPortfolioSchemeSummary | null>(null);
  const [mapQuery, setMapQuery] = useState('');
  const [mapResults, setMapResults] = useState<MfApiSearchResult[]>([]);
  const [mapSearching, setMapSearching] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    setManualMappings(loadStoredMappings(userId));
  }, [userId]);

  const loadPortfolioFunds = useCallback(async () => {
    setLoadingFunds(true);
    setFundsError(null);
    try {
      const res = await fetch('/api/mf-lab/portfolio-funds', { cache: 'no-store' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const loaded: MfPortfolioSchemeSummary[] = Array.isArray(data.funds) ? data.funds : [];
      setFunds(loaded);
      setSkippedNonMfCount(Number(data.skippedNonMfCount ?? 0));
      if (loaded.length > 0) {
        setSelectedKey((prev) => (prev && loaded.some((f) => f.key === prev) ? prev : loaded[0].key));
      }
    } catch (err) {
      setFundsError(err instanceof Error ? err.message : 'Unable to load invested funds');
    } finally {
      setLoadingFunds(false);
    }
  }, []);

  useEffect(() => {
    loadPortfolioFunds();
  }, [loadPortfolioFunds]);

  // Match each invested fund strictly against MFAPI (unless manually mapped)
  useEffect(() => {
    if (funds.length === 0) return;
    let cancelled = false;

    for (const f of funds) {
      const manual = manualMappings[f.key];
      if (manual) {
        setMatchStates((prev) => ({
          ...prev,
          [f.key]: {
            status: 'MANUAL_MAPPED',
            schemeCode: manual.schemeCode,
            matchedName: manual.schemeName,
            reason: 'Manually mapped by you.',
            candidates: prev[f.key]?.candidates ?? [],
          },
        }));
        continue;
      }

      if (matchStates[f.key]) continue;

      setMatchStates((prev) => ({
        ...prev,
        [f.key]: {
          status: 'LOADING',
          schemeCode: null,
          matchedName: null,
          reason: 'Searching MFAPI…',
          candidates: [],
        },
      }));

      fetch('/api/mf-lab/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schemeName: f.schemeName, isin: f.isin }),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()) as MfSchemeMatchResult;
        })
        .then((result) => {
          if (cancelled) return;
          setMatchStates((prev) => ({
            ...prev,
            [f.key]: {
              status: result.status,
              schemeCode: result.matchedScheme?.schemeCode ?? null,
              matchedName: result.matchedScheme?.schemeName ?? null,
              reason: result.reason,
              candidates: result.candidates ?? [],
            },
          }));
        })
        .catch((err) => {
          if (cancelled) return;
          setMatchStates((prev) => ({
            ...prev,
            [f.key]: {
              status: 'ERROR',
              schemeCode: null,
              matchedName: null,
              reason: err instanceof Error ? err.message : 'MFAPI match failed',
              candidates: [],
            },
          }));
        });
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [funds, manualMappings]);

  const selectedFund = useMemo(
    () => funds.find((f) => f.key === selectedKey) ?? null,
    [funds, selectedKey]
  );

  const selectedMatch = selectedKey ? matchStates[selectedKey] ?? null : null;
  const activeSchemeCode = selectedMatch?.schemeCode ?? null;

  const fetchSchemeAnalytics = useCallback(
    async (schemeCode: number, rfRaw: string, benchCode: number | null) => {
      setLoadingAnalytics(true);
      setAnalyticsError(null);
      try {
        const params = new URLSearchParams();
        const rfNum = Number(rfRaw);
        if (rfRaw.trim() !== '' && Number.isFinite(rfNum)) {
          params.set('riskFreeRate', String(rfNum));
        }
        if (benchCode && benchCode > 0) {
          params.set('benchmarkCode', String(benchCode));
        }
        const qs = params.toString();
        const res = await fetch(`/api/mf-lab/scheme/${schemeCode}${qs ? `?${qs}` : ''}`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `MFAPI returned HTTP ${res.status}`);
        }
        const data = (await res.json()) as MfFundAnalytics;
        setAnalytics(data);
      } catch (err) {
        setAnalytics(null);
        setAnalyticsError(err instanceof Error ? err.message : 'Failed to load fund analytics');
      } finally {
        setLoadingAnalytics(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!activeSchemeCode) {
      setAnalytics(null);
      setAnalyticsError(null);
      return;
    }
    fetchSchemeAnalytics(activeSchemeCode, riskFreeInput, benchmarkProxy?.schemeCode ?? null);
  }, [activeSchemeCode, riskFreeInput, benchmarkProxy, fetchSchemeAnalytics]);

  // Reset benchmark proxy when switching to a different fund
  useEffect(() => {
    setBenchmarkProxy(null);
    setBenchResults([]);
    setBenchQuery('');
  }, [selectedKey]);

  const filteredNavSeries = useMemo(() => {
    if (!analytics?.navSeries?.length) return [];
    if (navRange === 'ALL') return analytics.navSeries;
    const years = navRange === '1Y' ? 1 : navRange === '3Y' ? 3 : 5;
    const latestDate = analytics.navSeries[analytics.navSeries.length - 1].date;
    const [y, m, d] = latestDate.split('-').map(Number);
    const cutoff = new Date(Date.UTC(y - years, (m || 1) - 1, d || 1))
      .toISOString()
      .slice(0, 10);
    return analytics.navSeries.filter((p) => p.date >= cutoff);
  }, [analytics, navRange]);

  const liveNavEstimatedValue = useMemo(() => {
    if (!selectedFund || !analytics || selectedFund.unitsHeld <= 0) return null;
    return selectedFund.unitsHeld * analytics.latestNav;
  }, [selectedFund, analytics]);

  const openManualMapModal = (fund: MfPortfolioSchemeSummary) => {
    setMappingTargetFund(fund);
    setMapQuery(fund.schemeName.split('-')[0].trim());
    setMapResults(matchStates[fund.key]?.candidates ?? []);
    setMapError(null);
  };

  const runManualSearch = async (query: string) => {
    const q = query.trim();
    if (q.length < 2) return;
    setMapSearching(true);
    setMapError(null);
    try {
      const res = await fetch(`/api/mf-lab/search?q=${encodeURIComponent(q)}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`Search failed (HTTP ${res.status})`);
      const data = await res.json();
      setMapResults(Array.isArray(data.results) ? data.results : []);
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setMapSearching(false);
    }
  };

  const confirmManualMapping = (fundKey: string, choice: MfApiSearchResult) => {
    const next = {
      ...manualMappings,
      [fundKey]: { schemeCode: choice.schemeCode, schemeName: choice.schemeName },
    };
    setManualMappings(next);
    saveStoredMappings(userId, next);
    setMappingTargetFund(null);
    setSelectedKey(fundKey);
  };

  const runBenchmarkSearch = async (query: string) => {
    const q = query.trim();
    if (q.length < 2) return;
    setBenchSearching(true);
    try {
      const res = await fetch(`/api/mf-lab/search?q=${encodeURIComponent(q)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      setBenchResults(Array.isArray(data.results) ? data.results.slice(0, 8) : []);
    } finally {
      setBenchSearching(false);
    }
  };

  return (
    <div className="space-y-0">
      {/* Experimental Banner Hero */}
      <section className="poster-band bg-[var(--yellow)] text-[var(--ink)] border-b-[3px] border-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--lime)] font-mono text-[10px] font-extrabold uppercase tracking-wider mb-2">
              <FlaskConical className="w-3.5 h-3.5" />
              EXPERIMENTAL · TEST LAB
            </div>
            <h1 className="poster-display text-2xl sm:text-4xl uppercase leading-none">
              MF ANALYTICS LAB
            </h1>
            <p className="mt-1.5 font-mono text-[11px] sm:text-xs max-w-2xl">
              Live NAV &amp; risk analytics powered by <strong>mfapi.in</strong> strictly for your
              invested portfolio funds. Isolated from core valuation, SIP, goal, and rebalancing
              calculations.
            </p>
          </div>
          <button
            type="button"
            onClick={loadPortfolioFunds}
            disabled={loadingFunds}
            className="poster-btn-secondary px-3.5 py-2 text-xs uppercase inline-flex items-center gap-1.5 self-start sm:self-center shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingFunds ? 'animate-spin' : ''}`} />
            REFRESH
          </button>
        </div>
      </section>

      {/* Disclaimer Strip */}
      <div className="bg-[var(--ink)] text-[var(--paper)] px-4 sm:px-8 py-2 flex items-center gap-2 font-mono text-[10px] sm:text-[11px] border-b-[3px] border-[var(--ink)]">
        <ShieldAlert className="w-3.5 h-3.5 text-[var(--lime)] shrink-0" />
        <span>
          <strong>NOT VERIFIED FINANCIAL PERFORMANCE:</strong> Experimental calculations using
          public MFAPI data. Does not modify your MongoDB holdings, transactions, or goal plans.
          {skippedNonMfCount > 0 &&
            ` ${skippedNonMfCount} non-MF asset(s) (EPF/PPF/FD/RD) excluded from MFAPI lookup.`}
        </span>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border-b-[3px] border-[var(--ink)]">
        {/* Left: My Invested Mutual Funds */}
        <aside className="lg:col-span-4 bg-[var(--paper)] border-b-[3px] lg:border-b-0 lg:border-r-[3px] border-[var(--ink)]">
          <div className="px-4 py-3 border-b-2 border-[var(--ink)] flex items-center justify-between bg-[var(--mint)]">
            <span className="font-mono text-xs font-extrabold uppercase">
              MY INVESTED FUNDS ({funds.length})
            </span>
            <span className="font-mono text-[10px] uppercase opacity-75">MONGODB SOURCE</span>
          </div>

          {loadingFunds ? (
            <div className="p-6 font-mono text-xs uppercase">Loading your invested schemes…</div>
          ) : fundsError ? (
            <div className="p-5 font-mono text-xs text-[var(--vermilion)] space-y-2">
              <p className="font-bold">▼ {fundsError}</p>
              <button
                type="button"
                onClick={loadPortfolioFunds}
                className="poster-btn-secondary px-3 py-1 text-[11px] uppercase"
              >
                Retry
              </button>
            </div>
          ) : funds.length === 0 ? (
            <div className="p-6 font-mono text-xs space-y-2">
              <p className="font-bold uppercase">No invested mutual funds found.</p>
              <p className="opacity-75">
                Import a CAMS statement or record a mutual fund transaction first. Only funds where
                you have invested money appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y-2 divide-[var(--ink)]/20 max-h-[680px] overflow-y-auto">
              {funds.map((fund) => {
                const isSelected = fund.key === selectedKey;
                const ms = matchStates[fund.key];
                const badge = matchBadge(ms?.status ?? 'LOADING');
                return (
                  <div
                    key={fund.key}
                    onClick={() => setSelectedKey(fund.key)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSelectedKey(fund.key);
                    }}
                    className={`p-3.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--hero)] text-[var(--ink)]'
                        : 'hover:bg-[var(--yellow)]/35'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-extrabold uppercase leading-snug line-clamp-2">
                          {fund.schemeName}
                        </p>
                        <p className="font-mono text-[10px] opacity-75 mt-0.5 truncate">
                          {fund.fundHouse || fund.category || fund.fundType}
                          {fund.isin ? ` · ${fund.isin}` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-1.5 py-0.5 border border-[var(--ink)] font-mono text-[9px] font-extrabold uppercase ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-2.5 grid grid-cols-3 gap-2 font-mono text-[10px] tabular-nums">
                      <div>
                        <span className="block opacity-70 uppercase">INVESTED</span>
                        <strong>{formatINR(fund.investedAmount, currencyFormat)}</strong>
                      </div>
                      <div>
                        <span className="block opacity-70 uppercase">VALUE</span>
                        <strong>{formatINR(fund.currentValue, currencyFormat)}</strong>
                      </div>
                      <div>
                        <span className="block opacity-70 uppercase">XIRR</span>
                        <strong>{fmtPct(fund.xirrPercent)}</strong>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] opacity-75 tabular-nums">
                        {ms?.schemeCode ? `MFAPI #${ms.schemeCode}` : 'Not mapped'}
                        {fund.latestPortfolioNav > 0
                          ? ` · Port. NAV ₹${fund.latestPortfolioNav.toFixed(2)}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openManualMapModal(fund);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 border border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[9px] font-extrabold uppercase"
                      >
                        <Link2 className="w-2.5 h-2.5" />
                        {ms?.schemeCode ? 'RE-MAP' : 'MAP FUND'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right: Detailed Analytics Panel */}
        <section className="lg:col-span-8 bg-[var(--paper)] p-4 sm:p-6 space-y-5">
          {!selectedFund ? (
            <div className="p-8 border-2 border-dashed border-[var(--ink)] text-center font-mono text-xs uppercase opacity-75">
              Select an invested fund from the left to inspect MFAPI analytics.
            </div>
          ) : (
            <>
              {/* Selected Fund Header & Portfolio Position */}
              <div className="border-2 border-[var(--ink)] bg-[var(--paper)] p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="px-2 py-0.5 border border-[var(--ink)] bg-[var(--ink)] text-[var(--lime)] font-mono text-[10px] font-extrabold uppercase">
                        {selectedFund.fundType}
                      </span>
                      {analytics?.meta?.scheme_category && (
                        <span className="px-2 py-0.5 border border-[var(--ink)] bg-[var(--mint)] font-mono text-[10px] font-bold uppercase">
                          {analytics.meta.scheme_category}
                        </span>
                      )}
                      {selectedMatch?.schemeCode && (
                        <span className="px-2 py-0.5 border border-[var(--ink)] bg-[var(--yellow)] font-mono text-[10px] font-bold tabular-nums">
                          CODE {selectedMatch.schemeCode}
                        </span>
                      )}
                    </div>
                    <h2 className="font-mono text-base sm:text-lg font-extrabold uppercase leading-tight">
                      {analytics?.meta?.scheme_name || selectedFund.schemeName}
                    </h2>
                    <p className="font-mono text-[11px] opacity-80 mt-0.5">
                      {analytics?.meta?.fund_house || selectedFund.fundHouse || 'Mutual Fund'}
                      {analytics?.meta?.isin_growth ? ` · ISIN ${analytics.meta.isin_growth}` : ''}
                      {selectedMatch?.reason ? ` · ${selectedMatch.reason}` : ''}
                    </p>
                  </div>

                  {analytics && (
                    <div className="text-left sm:text-right border-2 border-[var(--ink)] bg-[var(--lime)] px-3.5 py-2 shrink-0">
                      <span className="block font-mono text-[10px] font-bold uppercase">
                        LATEST MFAPI NAV
                      </span>
                      <span className="poster-display text-2xl sm:text-3xl leading-none tabular-nums">
                        ₹{analytics.latestNav.toFixed(4)}
                      </span>
                      <span className="block font-mono text-[10px] mt-0.5 tabular-nums">
                        as of {formatDateShort(analytics.latestNavDate)}
                      </span>
                    </div>
                  )}
                </div>

                {/* User's Actual Portfolio Position */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t-2 border-[var(--ink)]/25 font-mono">
                  <div>
                    <span className="block text-[10px] uppercase opacity-75">NET INVESTED</span>
                    <strong className="text-sm sm:text-base tabular-nums">
                      {formatINR(selectedFund.investedAmount, currencyFormat)}
                    </strong>
                    <span className="block text-[10px] opacity-70">
                      {selectedFund.transactionCount} txns
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase opacity-75">PORTFOLIO VALUE</span>
                    <strong className="text-sm sm:text-base tabular-nums">
                      {formatINR(selectedFund.currentValue, currencyFormat)}
                    </strong>
                    <span className="block text-[10px] opacity-70 tabular-nums">
                      {selectedFund.unitsHeld.toFixed(2)} units
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase opacity-75">
                      LIVE NAV EST. (LAB)
                    </span>
                    <strong className="text-sm sm:text-base tabular-nums">
                      {liveNavEstimatedValue !== null
                        ? formatINR(liveNavEstimatedValue, currencyFormat)
                        : '—'}
                    </strong>
                    <span className="block text-[10px] opacity-70">units × latest NAV</span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase opacity-75">ACTUAL XIRR</span>
                    <strong className="text-sm sm:text-base tabular-nums">
                      {fmtPct(selectedFund.xirrPercent)}
                    </strong>
                    <span className="block text-[10px] opacity-70">
                      from real cash flows
                    </span>
                  </div>
                </div>
              </div>

              {/* Unmatched Warning */}
              {selectedMatch?.status === 'UNMATCHED_MANUAL_REQUIRED' && (
                <div className="p-4 border-2 border-[var(--ink)] bg-[var(--vermilion)]/15 space-y-2.5">
                  <div className="flex items-start gap-2 font-mono text-xs">
                    <AlertTriangle className="w-4 h-4 text-[var(--vermilion)] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-extrabold uppercase">
                        MANUAL MAPPING REQUIRED — NO EXACT MATCH FOUND
                      </p>
                      <p className="text-[11px] mt-0.5">
                        To prevent wrong NAV analytics, this lab never auto-selects a merely similar
                        scheme. Please confirm the exact MFAPI scheme code manually.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openManualMapModal(selectedFund)}
                    className="poster-btn-primary px-3.5 py-2 text-xs uppercase inline-flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    SELECT MFAPI SCHEME
                  </button>
                </div>
              )}

              {/* Loading / Error for Analytics */}
              {loadingAnalytics && (
                <div className="p-6 border-2 border-[var(--ink)] bg-[var(--yellow)]/30 font-mono text-xs uppercase">
                  Fetching live NAV history &amp; computing analytics from mfapi.in…
                </div>
              )}
              {analyticsError && !loadingAnalytics && (
                <div className="p-4 border-2 border-[var(--ink)] bg-[var(--vermilion)]/15 font-mono text-xs space-y-2">
                  <p className="font-bold text-[var(--vermilion)]">▼ {analyticsError}</p>
                  {activeSchemeCode && (
                    <button
                      type="button"
                      onClick={() =>
                        fetchSchemeAnalytics(
                          activeSchemeCode,
                          riskFreeInput,
                          benchmarkProxy?.schemeCode ?? null
                        )
                      }
                      className="poster-btn-secondary px-3 py-1 text-[11px] uppercase"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}

              {/* Full Analytics */}
              {analytics && !loadingAnalytics && (
                <>
                  {/* Trailing Returns Cards */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-mono text-xs font-extrabold uppercase flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5" />
                        HISTORICAL NAV RETURNS (1M–6M ABS · 1Y+ CAGR)
                      </h3>
                      <span className="font-mono text-[10px] opacity-70 tabular-nums">
                        {analytics.historyCount} NAV points · since{' '}
                        {formatDateShort(analytics.earliestNavDate)}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 font-mono">
                      {(
                        [
                          { label: '1M', val: analytics.returns['1M'] },
                          { label: '3M', val: analytics.returns['3M'] },
                          { label: '6M', val: analytics.returns['6M'] },
                          { label: '1Y', val: analytics.returns['1Y'] },
                          { label: '3Y', val: analytics.returns['3Y'] },
                          { label: '5Y', val: analytics.returns['5Y'] },
                          { label: 'INCEP.', val: analytics.returns.sinceInceptionCagr },
                          { label: 'ABS TOT', val: analytics.returns.absoluteReturnSinceInception },
                        ] as const
                      ).map((item) => {
                        const pos = (item.val ?? 0) >= 0;
                        return (
                          <div
                            key={item.label}
                            className={`border-2 border-[var(--ink)] p-2 text-center ${
                              item.val === null
                                ? 'bg-[var(--paper)] opacity-60'
                                : pos
                                  ? 'bg-[var(--mint)]'
                                  : 'bg-[var(--vermilion)]/20'
                            }`}
                          >
                            <span className="block text-[9px] font-bold uppercase">
                              {item.label}
                            </span>
                            <strong className="block text-xs sm:text-sm tabular-nums mt-0.5">
                              {fmtPct(item.val)}
                            </strong>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Historical NAV Growth Chart */}
                  <div className="border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <span className="font-mono text-xs font-extrabold uppercase text-[var(--lime)]">
                        NAV GROWTH CURVE
                      </span>
                      <div className="flex items-center gap-1">
                        {(['1Y', '3Y', '5Y', 'ALL'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setNavRange(r)}
                            className={`px-2.5 py-1 border font-mono text-[10px] font-extrabold uppercase ${
                              navRange === r
                                ? 'bg-[var(--lime)] text-[var(--ink)] border-[var(--lime)]'
                                : 'border-[var(--paper)]/40 text-[var(--paper)] hover:border-[var(--lime)]'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={filteredNavSeries}>
                          <CartesianGrid stroke="#ffffff22" strokeDasharray="3 3" />
                          <XAxis
                            dataKey="date"
                            tick={{ fill: '#F1F1EA', fontSize: 10 }}
                            minTickGap={36}
                          />
                          <YAxis
                            domain={['auto', 'auto']}
                            tick={{ fill: '#F1F1EA', fontSize: 10 }}
                            width={52}
                          />
                          <Tooltip
                            contentStyle={{
                              background: '#111111',
                              border: '2px solid #D7FF3E',
                              color: '#F1F1EA',
                              fontSize: '11px',
                            }}
                            formatter={(val: unknown) => [`₹${Number(val).toFixed(4)}`, 'NAV']}
                          />
                          <Area
                            type="monotone"
                            dataKey="nav"
                            stroke="#D7FF3E"
                            fill="#D7FF3E33"
                            strokeWidth={2}
                            dot={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Risk Metrics & Rolling Returns */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Risk Metrics */}
                    <div className="border-2 border-[var(--ink)] p-3.5 bg-[var(--paper)] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-mono text-xs font-extrabold uppercase flex items-center gap-1.5">
                          <BarChart3 className="w-3.5 h-3.5" />
                          RISK METRICS
                        </h3>
                        <label className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase">
                          <span>RF %</span>
                          <input
                            type="number"
                            step="0.25"
                            min={0}
                            max={15}
                            placeholder="e.g. 6.5"
                            value={riskFreeInput}
                            onChange={(e) => setRiskFreeInput(e.target.value)}
                            className="poster-input w-20 px-1.5 py-0.5 text-[11px] font-mono tabular-nums"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular-nums">
                        <div className="p-2 border border-[var(--ink)] bg-[var(--lilac)]/35">
                          <span className="block text-[9px] uppercase opacity-75">
                            ANNUALIZED VOLATILITY
                          </span>
                          <strong className="text-sm">
                            {fmtPct(analytics.risk.annualizedVolatilityPercent, false)}
                          </strong>
                        </div>
                        <div className="p-2 border border-[var(--ink)] bg-[var(--lilac)]/35">
                          <span className="block text-[9px] uppercase opacity-75">
                            DAILY STD DEV
                          </span>
                          <strong className="text-sm">
                            {fmtPct(analytics.risk.dailyStdDevPercent, false)}
                          </strong>
                        </div>
                        <div className="p-2 border border-[var(--ink)] bg-[var(--vermilion)]/15">
                          <span className="block text-[9px] uppercase opacity-75">
                            MAX DRAWDOWN
                          </span>
                          <strong className="text-sm">
                            {fmtPct(analytics.risk.drawdown.maxDrawdownPercent, false)}
                          </strong>
                          {analytics.risk.drawdown.peakDate &&
                            analytics.risk.drawdown.troughDate && (
                              <span className="block text-[9px] opacity-75 mt-0.5">
                                {formatDateShort(analytics.risk.drawdown.peakDate)} →{' '}
                                {formatDateShort(analytics.risk.drawdown.troughDate)}
                              </span>
                            )}
                        </div>
                        <div className="p-2 border border-[var(--ink)] bg-[var(--yellow)]/35">
                          <span className="block text-[9px] uppercase opacity-75">
                            SHARPE RATIO
                          </span>
                          <strong className="text-sm">
                            {analytics.risk.sharpeRatio !== null
                              ? analytics.risk.sharpeRatio.toFixed(2)
                              : 'Enter RF%'}
                          </strong>
                          <span className="block text-[9px] opacity-75 mt-0.5">
                            {analytics.risk.riskFreeRateUsed !== null
                              ? `at ${analytics.risk.riskFreeRateUsed}% RF`
                              : 'Requires risk-free rate'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Rolling Returns */}
                    <div className="border-2 border-[var(--ink)] p-3.5 bg-[var(--paper)] space-y-3">
                      <h3 className="font-mono text-xs font-extrabold uppercase">
                        ROLLING RETURNS (CAGR)
                      </h3>
                      <div className="grid grid-cols-2 gap-2.5 font-mono text-[11px] tabular-nums">
                        {[analytics.rolling1Y, analytics.rolling3Y].map((r) => (
                          <div key={r.windowYears} className="p-2.5 border border-[var(--ink)]">
                            <span className="block text-[10px] font-extrabold uppercase mb-1.5">
                              {r.windowYears}Y ROLLING ({r.observations} OBS)
                            </span>
                            {r.observations === 0 ? (
                              <p className="text-[10px] opacity-70">Insufficient history</p>
                            ) : (
                              <div className="space-y-1 text-[10px]">
                                <div className="flex justify-between">
                                  <span>AVG</span>
                                  <strong>{fmtPct(r.averageCagr)}</strong>
                                </div>
                                <div className="flex justify-between">
                                  <span>MEDIAN</span>
                                  <strong>{fmtPct(r.medianCagr)}</strong>
                                </div>
                                <div className="flex justify-between">
                                  <span>MIN / MAX</span>
                                  <strong>
                                    {fmtPct(r.minCagr)} / {fmtPct(r.maxCagr)}
                                  </strong>
                                </div>
                                <div className="flex justify-between">
                                  <span>POSITIVE</span>
                                  <strong>{fmtPct(r.positivePercent, false)}</strong>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Benchmark Comparison */}
                  <div className="border-2 border-[var(--ink)] p-4 bg-[var(--paper)] space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="font-mono text-xs font-extrabold uppercase">
                          BENCHMARK COMPARISON — {analytics.benchmarkInfo.name}
                        </h3>
                        <p className="font-mono text-[10px] opacity-80 mt-0.5">
                          {analytics.benchmarkInfo.rationale}{' '}
                          <span className="underline">
                            {analytics.benchmarkInfo.note}
                          </span>
                        </p>
                      </div>
                      {benchmarkProxy && (
                        <button
                          type="button"
                          onClick={() => setBenchmarkProxy(null)}
                          className="px-2 py-0.5 border border-[var(--ink)] font-mono text-[10px] font-bold uppercase hover:bg-[var(--yellow)]"
                        >
                          CLEAR PROXY
                        </button>
                      )}
                    </div>

                    {/* Optional Index-Fund Proxy Search */}
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        placeholder={analytics.benchmarkInfo.suggestedProxyQuery}
                        value={benchQuery}
                        onChange={(e) => setBenchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') runBenchmarkSearch(benchQuery);
                        }}
                        className="poster-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={benchSearching}
                        onClick={() =>
                          runBenchmarkSearch(
                            benchQuery.trim() || analytics.benchmarkInfo.suggestedProxyQuery
                          )
                        }
                        className="poster-btn-secondary px-3 py-1.5 text-[11px] uppercase inline-flex items-center gap-1"
                      >
                        <Search className="w-3 h-3" />
                        {benchSearching ? 'SEARCHING…' : 'FIND INDEX PROXY'}
                      </button>
                    </div>

                    {benchResults.length > 0 && !benchmarkProxy && (
                      <div className="border border-[var(--ink)] divide-y divide-[var(--ink)]/20 max-h-40 overflow-y-auto">
                        {benchResults.map((b) => (
                          <button
                            key={b.schemeCode}
                            type="button"
                            onClick={() => {
                              setBenchmarkProxy(b);
                              setBenchResults([]);
                            }}
                            className="w-full px-3 py-1.5 text-left font-mono text-[11px] hover:bg-[var(--lime)] flex items-center justify-between gap-2"
                          >
                            <span className="truncate">{b.schemeName}</span>
                            <span className="shrink-0 opacity-70 tabular-nums">
                              #{b.schemeCode}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {analytics.benchmarkComparison ? (
                      <div className="space-y-3 pt-2 border-t border-[var(--ink)]/30">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                          <span className="inline-flex items-center gap-1 font-bold uppercase text-[var(--ink)] bg-[var(--mint)] px-2 py-0.5 border border-[var(--ink)]">
                            <CheckCircle2 className="w-3 h-3" />
                            ACTUAL NAV PROXY: {analytics.benchmarkComparison.benchmarkName}
                          </span>
                          <span className="opacity-75 tabular-nums">
                            Overlap:{' '}
                            {formatDateShort(analytics.benchmarkComparison.overlapStartDate ?? '')}{' '}
                            → {formatDateShort(analytics.benchmarkComparison.overlapEndDate ?? '')}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                          {analytics.benchmarkComparison.periods.map((p) => (
                            <div
                              key={p.period}
                              className="p-2.5 border-2 border-[var(--ink)] bg-[var(--paper)]"
                            >
                              <span className="block text-[10px] font-extrabold uppercase">
                                {p.period} CAGR
                              </span>
                              <div className="mt-1 space-y-0.5 text-[11px]">
                                <div className="flex justify-between">
                                  <span>FUND</span>
                                  <strong>{fmtPct(p.fundReturn)}</strong>
                                </div>
                                <div className="flex justify-between">
                                  <span>PROXY</span>
                                  <strong>{fmtPct(p.benchmarkReturn)}</strong>
                                </div>
                                <div className="flex justify-between pt-0.5 border-t border-[var(--ink)]/20">
                                  <span>ALPHA</span>
                                  <strong>{fmtPct(p.alpha)}</strong>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>

                        {analytics.benchmarkComparison.growthSeries.length > 1 && (
                          <div className="h-52 w-full bg-[var(--ink)] p-3 border-2 border-[var(--ink)]">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={analytics.benchmarkComparison.growthSeries}>
                                <CartesianGrid stroke="#ffffff22" strokeDasharray="3 3" />
                                <XAxis
                                  dataKey="date"
                                  tick={{ fill: '#F1F1EA', fontSize: 10 }}
                                  minTickGap={36}
                                />
                                <YAxis
                                  domain={['auto', 'auto']}
                                  tick={{ fill: '#F1F1EA', fontSize: 10 }}
                                  width={44}
                                />
                                <Tooltip
                                  contentStyle={{
                                    background: '#111111',
                                    border: '2px solid #D7FF3E',
                                    color: '#F1F1EA',
                                    fontSize: '11px',
                                  }}
                                />
                                <Line
                                  type="monotone"
                                  dataKey="fundIndexed"
                                  name="Fund (Base 100)"
                                  stroke="#D7FF3E"
                                  strokeWidth={2}
                                  dot={false}
                                />
                                <Line
                                  type="monotone"
                                  dataKey="benchmarkIndexed"
                                  name="Proxy (Base 100)"
                                  stroke="#9CC4F4"
                                  strokeWidth={2}
                                  dot={false}
                                />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-2.5 border border-dashed border-[var(--ink)]/60 font-mono text-[10px] opacity-80">
                        Official benchmark index history is unavailable via MFAPI. Select an
                        index-fund proxy above to plot actual matching-period Fund vs Benchmark
                        returns (Base 100).
                      </div>
                    )}
                  </div>

                  {/* Methodology & Freshness */}
                  <div className="border-2 border-[var(--ink)] bg-[var(--paper)]">
                    <button
                      type="button"
                      onClick={() => setShowMethodology((v) => !v)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between font-mono text-xs font-extrabold uppercase hover:bg-[var(--yellow)]/30"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5" />
                        METHODOLOGY &amp; DATA FRESHNESS
                      </span>
                      {showMethodology ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                    {showMethodology && (
                      <div className="px-3.5 pb-3.5 pt-1 border-t border-[var(--ink)]/30 font-mono text-[11px] space-y-1.5">
                        <p>
                          <strong>Source:</strong> Live public JSON from <code>api.mfapi.in</code>{' '}
                          (cached server-side: 15m latest, 1h history, 6h search). Fetched at{' '}
                          {new Date(analytics.fetchedAt).toLocaleString()}.
                        </p>
                        <p>
                          <strong>Returns:</strong> 1M/3M/6M use absolute percentage change. 1Y,
                          3Y, 5Y, and Since-Inception use annualized CAGR (exact day count / 365.25).
                          Holidays &amp; weekends resolve to the latest NAV on or before the target
                          date (max 10-day gap).
                        </p>
                        <p>
                          <strong>XIRR:</strong> Calculated strictly from your actual executed
                          MongoDB transaction dates and cash flows plus current portfolio value —
                          never from NAV history alone.
                        </p>
                        <p>
                          <strong>Risk Metrics:</strong> Volatility uses sample standard deviation
                          of daily simple returns annualized by √252 (gaps &gt;15 days skipped).
                          Sharpe Ratio is shown only when you supply a risk-free rate.
                        </p>
                        <p>
                          <strong>Isolation:</strong> Read-only experimental lab. Manual scheme
                          mappings are saved locally in your browser and never alter core holdings,
                          goals, SIPs, or rebalancing.
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </section>
      </div>

      {/* Manual Mapping Modal */}
      {mappingTargetFund && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink)]/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Map mutual fund scheme to MFAPI"
        >
          <div className="w-full max-w-xl bg-[var(--paper)] border-[3px] border-[var(--ink)] p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-extrabold uppercase opacity-75">
                  MANUAL MFAPI MAPPING
                </span>
                <h3 className="font-mono text-sm font-extrabold uppercase truncate">
                  {mappingTargetFund.schemeName}
                </h3>
                {mappingTargetFund.isin && (
                  <p className="font-mono text-[10px] opacity-75">
                    Portfolio ISIN: {mappingTargetFund.isin}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMappingTargetFund(null)}
                aria-label="Close mapping modal"
                className="p-1.5 border-2 border-[var(--ink)] hover:bg-[var(--yellow)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={mapQuery}
                onChange={(e) => setMapQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') runManualSearch(mapQuery);
                }}
                placeholder="Search MFAPI scheme name…"
                className="poster-input flex-1 px-3 py-2 text-xs font-mono"
              />
              <button
                type="button"
                disabled={mapSearching}
                onClick={() => runManualSearch(mapQuery)}
                className="poster-btn-primary px-4 py-2 text-xs uppercase"
              >
                {mapSearching ? 'SEARCHING…' : 'SEARCH'}
              </button>
            </div>

            {mapError && (
              <p className="font-mono text-xs text-[var(--vermilion)]">▼ {mapError}</p>
            )}

            <div className="border-2 border-[var(--ink)] divide-y divide-[var(--ink)]/20 max-h-64 overflow-y-auto">
              {mapResults.length === 0 ? (
                <p className="p-4 font-mono text-xs opacity-70 text-center">
                  No results yet. Click Search to query MFAPI.
                </p>
              ) : (
                mapResults.map((cand) => (
                  <button
                    key={cand.schemeCode}
                    type="button"
                    onClick={() => confirmManualMapping(mappingTargetFund.key, cand)}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--lime)] flex items-center justify-between gap-2 font-mono text-xs"
                  >
                    <span className="truncate">{cand.schemeName}</span>
                    <span className="shrink-0 text-[10px] opacity-75 tabular-nums">
                      #{cand.schemeCode}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
