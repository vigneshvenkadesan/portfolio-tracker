import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Edit3,
  Plus,
  Search,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { isExecutedInvestment } from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR, formatPercent } from '../../shared/formatters.ts';
import type {
  ComputedHolding,
  CurrencyFormat,
  DashboardSummary,
  GoalDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import {
  CompactProgressRing,
  computeAllEnrichedGoals,
  generateWealthInsights,
  getGoalCategoryLabel,
  GoalIllustration,
} from './GoalVisuals.tsx';

interface DashboardViewProps {
  dashboard: DashboardSummary;
  goals: GoalDoc[];
  investments: InvestmentDoc[];
  snapshots: PortfolioSnapshotDoc[];
  currencyFormat: CurrencyFormat;
  onSelectGoal: (goalId: string) => void;
  onOpenNewGoal: () => void;
  onAddLumpSum?: (goalId: string) => void;
  onNavigateCams: () => void;
  onNavigateReview?: () => void;
  onNavigateSips?: () => void;
  onRefresh: () => Promise<void>;
}

export function DashboardView({
  dashboard,
  goals,
  investments,
  snapshots,
  currencyFormat,
  onSelectGoal,
  onOpenNewGoal,
  onAddLumpSum,
  onNavigateCams,
  onNavigateReview,
  onNavigateSips,
  onRefresh,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [goalFilter, setGoalFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'REDEEMED'>('ACTIVE');

  // Valuation editor modal state
  const [editingHolding, setEditingHolding] = useState<ComputedHolding | null>(null);
  const [navInput, setNavInput] = useState('');
  const [overrideInput, setOverrideInput] = useState('');
  const [statusInput, setStatusInput] = useState<'ACTIVE' | 'REDEEMED'>('ACTIVE');
  const [notesInput, setNotesInput] = useState('');
  const [savingValuation, setSavingValuation] = useState(false);

  const enrichedGoals = useMemo(
    () => computeAllEnrichedGoals(goals, dashboard, investments),
    [goals, dashboard, investments]
  );

  const portfolioOverview = useMemo(() => {
    const totalTargetWealth = enrichedGoals.reduce((sum, g) => sum + g.targetCorpus, 0);
    const totalCurrentValue = dashboard.totalCurrentValue;
    const totalInvested = dashboard.totalNetInvested;
    const remainingToAchieve = Math.max(0, totalTargetWealth - totalCurrentValue);
    const overallCompletionPercent =
      totalTargetWealth > 0
        ? Math.min(100, Number(((totalCurrentValue / totalTargetWealth) * 100).toFixed(1)))
        : 0;
    const onTrackCount = enrichedGoals.filter(
      (g) => g.status === 'ON_TRACK' || g.status === 'AHEAD'
    ).length;
    const aheadCount = enrichedGoals.filter((g) => g.status === 'AHEAD').length;
    const attentionCount = enrichedGoals.filter((g) => g.status === 'NEEDS_ATTENTION').length;
    const totalMonthlySip = enrichedGoals.reduce((sum, g) => sum + g.plannedMonthlySip, 0);

    // Weighted portfolio target allocation across goals
    const useValueWeights = enrichedGoals.some((g) => g.currentValue > 0);
    const totalWeight = enrichedGoals.reduce(
      (sum, g) => sum + (useValueWeights ? g.currentValue : g.targetCorpus),
      0
    );
    const weightedTargetEquity =
      totalWeight > 0
        ? enrichedGoals.reduce(
            (sum, g) =>
              sum + g.targetEquityPercent * (useValueWeights ? g.currentValue : g.targetCorpus),
            0
          ) / totalWeight
        : 60;
    const weightedTargetDebt = Math.max(0, 100 - weightedTargetEquity);

    return {
      totalTargetWealth,
      totalCurrentValue,
      totalInvested,
      remainingToAchieve,
      overallCompletionPercent,
      onTrackCount,
      aheadCount,
      attentionCount,
      totalMonthlySip,
      weightedTargetEquity: Number(weightedTargetEquity.toFixed(0)),
      weightedTargetDebt: Number(weightedTargetDebt.toFixed(0)),
    };
  }, [enrichedGoals, dashboard]);

  // Build real performance chart series from snapshots + live dashboard valuation
  const performanceSeries = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const sortedSnaps = [...snapshots].sort((a, b) => a.year - b.year);

    if (sortedSnaps.length > 0) {
      let runningInvested = sortedSnaps[0].existingCorpus;
      let runningBenchmark = sortedSnaps[0].existingCorpus;

      const points = sortedSnaps.map((s, idx) => {
        if (idx === 0) {
          runningInvested = s.existingCorpus + s.currentYearInvestment;
          runningBenchmark = Math.round(
            (s.existingCorpus + s.currentYearInvestment * 0.5) *
              (1 + (s.benchmarkReturnPercent || 11) / 100) +
              s.currentYearInvestment * 0.5
          );
        } else {
          runningInvested += s.currentYearInvestment;
          runningBenchmark = Math.round(
            (runningBenchmark + s.currentYearInvestment * 0.5) *
              (1 + (s.benchmarkReturnPercent || 11) / 100) +
              s.currentYearInvestment * 0.5
          );
        }
        return {
          label: String(s.year),
          portfolio: Math.round(s.currentValue),
          benchmark: Math.round(runningBenchmark),
          invested: Math.round(runningInvested),
        };
      });

      const lastSnapYear = sortedSnaps[sortedSnaps.length - 1].year;
      if (lastSnapYear < currentYear) {
        const lastBench = points[points.length - 1]?.benchmark ?? dashboard.totalNetInvested;
        points.push({
          label: String(currentYear),
          portfolio: Math.round(dashboard.totalCurrentValue),
          benchmark: Math.round(lastBench * 1.11),
          invested: Math.round(dashboard.totalNetInvested),
        });
      } else if (points.length > 0) {
        points[points.length - 1] = {
          ...points[points.length - 1],
          portfolio: Math.round(dashboard.totalCurrentValue),
          invested: Math.round(dashboard.totalNetInvested),
        };
      }
      return points;
    }

    // Fallback when no snapshots exist yet: derive yearly cumulative invested from executed ledger
    const byYear = new Map<number, number>();
    for (const inv of investments) {
      if (!isExecutedInvestment(inv)) continue;
      const y = Number(inv.date.slice(0, 4));
      if (Number.isFinite(y)) {
        byYear.set(y, (byYear.get(y) ?? 0) + inv.amount);
      }
    }
    const years = Array.from(byYear.keys()).sort((a, b) => a - b);
    if (years.length === 0) {
      return [
        {
          label: String(currentYear - 1),
          portfolio: Math.round(dashboard.totalNetInvested * 0.85),
          benchmark: Math.round(dashboard.totalNetInvested * 0.88),
          invested: Math.round(dashboard.totalNetInvested * 0.85),
        },
        {
          label: String(currentYear),
          portfolio: Math.round(dashboard.totalCurrentValue),
          benchmark: Math.round(dashboard.totalNetInvested * 1.11),
          invested: Math.round(dashboard.totalNetInvested),
        },
      ];
    }

    let cumInvested = 0;
    let cumBench = 0;
    const pts = years.map((y, idx) => {
      const inflow = byYear.get(y) ?? 0;
      cumInvested += inflow;
      cumBench = Math.round((cumBench + inflow * 0.5) * 1.11 + inflow * 0.5);
      const isLast = idx === years.length - 1;
      return {
        label: String(y),
        portfolio: isLast
          ? Math.round(dashboard.totalCurrentValue)
          : Math.round(cumInvested * (1 + 0.09 * (idx + 1) / years.length)),
        benchmark: cumBench,
        invested: Math.round(cumInvested),
      };
    });
    return pts;
  }, [snapshots, investments, dashboard]);

  const insights = useMemo(
    () => generateWealthInsights(enrichedGoals, currencyFormat),
    [enrichedGoals, currencyFormat]
  );

  const timelineGoals = useMemo(
    () => [...enrichedGoals].sort((a, b) => a.goal.targetYear - b.goal.targetYear),
    [enrichedGoals]
  );

  const filteredHoldings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dashboard.holdings.filter((h) => {
      if (statusFilter !== 'ALL' && h.status !== statusFilter) return false;
      if (goalFilter !== 'ALL' && h.goalId !== goalFilter) return false;
      if (q) {
        const hay =
          `${h.schemeName} ${h.fundHouse} ${h.folioNumber} ${h.goalName} ${h.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dashboard.holdings, searchQuery, goalFilter, statusFilter]);

  const activeHoldingsCount = useMemo(
    () => dashboard.holdings.filter((h) => h.status === 'ACTIVE').length,
    [dashboard.holdings]
  );

  const openValuationEditor = (holding: ComputedHolding) => {
    setEditingHolding(holding);
    setNavInput(String(holding.currentNav));
    setOverrideInput('');
    setStatusInput(holding.status);
    setNotesInput(holding.notes || '');
  };

  const handleSaveValuation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHolding) return;
    setSavingValuation(true);
    try {
      await api.upsertHolding({
        goalId: editingHolding.goalId,
        fundHouse: editingHolding.fundHouse,
        fundType: editingHolding.fundType,
        category: editingHolding.category,
        schemeName: editingHolding.schemeName,
        folioNumber: editingHolding.folioNumber,
        isin: editingHolding.isin,
        currentNav: Number(navInput) || editingHolding.currentNav,
        currentValueOverride: overrideInput.trim() === '' ? null : Number(overrideInput),
        status: statusInput,
        notes: notesInput,
      });
      setEditingHolding(null);
      await onRefresh();
    } finally {
      setSavingValuation(false);
    }
  };

  const heroValueText = formatINR(portfolioOverview.totalCurrentValue, currencyFormat);
  const heroFitFactor = Math.max(5.5, Number((heroValueText.length * 0.68).toFixed(2)));
  const isGain = dashboard.totalGains >= 0;

  const eqPct = Math.max(0, Math.min(100, dashboard.equityPercent));
  const dtPct = Math.max(0, Math.min(100, dashboard.debtPercent));
  // Ensure narrow segments remain readable while reflecting actual split visually
  const eqFlex = eqPct === 0 && dtPct === 0 ? 50 : Math.max(18, Math.min(82, eqPct));
  const dtFlex = 100 - eqFlex;

  return (
    <div className="w-full">
      {/* BAND 1: HERO VALUE + KEY STATS */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div className="font-mono text-xs sm:text-sm uppercase tracking-wider font-medium">
            PORTFOLIO VALUE · {enrichedGoals.length} {enrichedGoals.length === 1 ? 'GOAL' : 'GOALS'} ·{' '}
            {portfolioOverview.overallCompletionPercent.toFixed(1)}% FUNDED
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onNavigateCams}
              className="poster-btn-secondary inline-flex items-center gap-2 px-4 text-xs sm:text-sm uppercase tracking-wide whitespace-nowrap"
            >
              <UploadCloud className="w-4 h-4 stroke-[2.5]" />
              Import CAS
            </button>
            <button
              type="button"
              onClick={onOpenNewGoal}
              className="poster-btn-primary inline-flex items-center gap-2 px-4 text-xs sm:text-sm uppercase tracking-wide whitespace-nowrap"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              New Goal
            </button>
          </div>
        </div>

        {/* Hero Big Number — guaranteed non-overflow even without web fonts */}
        <div className="w-full overflow-hidden py-1">
          <h1
            className="poster-hero-num text-[var(--ink)] tabular-nums"
            style={{ ['--hero-fit' as string]: heroFitFactor }}
          >
            {heroValueText}
          </h1>
        </div>

        {/* Gain / Loss on Vermilion: ALWAYS ink with ▲ or ▼ */}
        <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2 font-mono text-sm sm:text-base font-medium text-[var(--ink)] tabular-nums">
          <span>
            {isGain ? '▲' : '▼'}{' '}
            {formatINR(dashboard.totalGains, currencyFormat, { signed: true })} (
            {formatPercent(dashboard.overallReturnPercent, 2, true)})
          </span>
          <span>
            REMAINING {formatINR(portfolioOverview.remainingToAchieve, currencyFormat)}
          </span>
        </div>

        {/* Key Stats Row: DM Mono label left, 36px display value right, 3px ink rule above each */}
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-5">
          <div className="border-t-[3px] border-[var(--ink)] pt-3 flex items-baseline justify-between gap-4">
            <span className="font-mono text-xs uppercase tracking-wider">TARGET WEALTH</span>
            <span className="poster-stat-value text-right">
              {formatINR(portfolioOverview.totalTargetWealth, currencyFormat)}
            </span>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3 flex items-baseline justify-between gap-4">
            <span className="font-mono text-xs uppercase tracking-wider">NET INVESTED</span>
            <span className="poster-stat-value text-right">
              {formatINR(portfolioOverview.totalInvested, currencyFormat)}
            </span>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3 flex items-baseline justify-between gap-4">
            <span className="font-mono text-xs uppercase tracking-wider">MONTHLY SIP</span>
            <span className="poster-stat-value text-right">
              {formatINR(portfolioOverview.totalMonthlySip, currencyFormat)}
            </span>
          </div>

          <div className="border-t-[3px] border-[var(--ink)] pt-3 flex items-baseline justify-between gap-4">
            <span className="font-mono text-xs uppercase tracking-wider">ON TRACK / FIX</span>
            <span className="poster-stat-value text-right">
              {portfolioOverview.onTrackCount} / {portfolioOverview.attentionCount}
            </span>
          </div>
        </div>
      </section>

      {/* BAND 2: PERFORMANCE CHART (INK) */}
      <section className="on-ink poster-band bg-[var(--ink)] text-[var(--paper)]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
          <div>
            <h2 className="poster-section-title text-[var(--paper)]">PERFORMANCE</h2>
            <p className="mt-1 font-mono text-xs text-[var(--muted-ink)] uppercase tracking-wider">
              PORTFOLIO CORPUS VS BENCHMARK &amp; NET INVESTED
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-mono text-xs uppercase">
            <span className="inline-flex items-center gap-2 text-[var(--lime)]">
              <span className="inline-block w-6 h-[4px] bg-[var(--lime)]" aria-hidden="true" />
              PORTFOLIO
            </span>
            <span className="inline-flex items-center gap-2 text-[var(--paper)]">
              <span
                className="inline-block w-6 h-0 border-t-2 border-dashed border-[var(--paper)]"
                aria-hidden="true"
              />
              BENCHMARK
            </span>
            <span className="inline-flex items-center gap-2 text-[#A8A8A0]">
              <span
                className="inline-block w-6 h-0 border-t-2 border-dotted border-[#A8A8A0]"
                aria-hidden="true"
              />
              INVESTED
            </span>
          </div>
        </div>

        <div className="h-[260px] sm:h-[320px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={performanceSeries} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <CartesianGrid stroke="#2A2A27" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#F1F1EA', fontSize: 12, fontFamily: 'DM Mono, monospace' }}
                axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => formatINR(v, 'COMPACT')}
                tick={{ fill: '#F1F1EA', fontSize: 12, fontFamily: 'DM Mono, monospace' }}
                axisLine={{ stroke: '#F1F1EA', strokeWidth: 2 }}
                tickLine={false}
                width={74}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatINR(Number(value ?? 0), currencyFormat),
                  String(name ?? '').toUpperCase(),
                ]}
                contentStyle={{
                  backgroundColor: '#111111',
                  border: '2px solid #F1F1EA',
                  borderRadius: 0,
                  color: '#F1F1EA',
                  fontFamily: 'DM Mono, monospace',
                  fontSize: '12px',
                }}
                labelStyle={{ color: '#D7FF3E', fontWeight: 700, marginBottom: '4px' }}
              />
              <Line
                type="monotone"
                dataKey="invested"
                name="Invested"
                stroke="#A8A8A0"
                strokeWidth={2}
                strokeDasharray="2 5"
                dot={false}
                activeDot={{ r: 5, fill: '#A8A8A0', stroke: '#111111', strokeWidth: 2 }}
              />
              <Line
                type="monotone"
                dataKey="benchmark"
                name="Benchmark"
                stroke="#F1F1EA"
                strokeWidth={2}
                strokeDasharray="7 5"
                dot={false}
                activeDot={{ r: 5, fill: '#F1F1EA', stroke: '#111111', strokeWidth: 2 }}
              />
              <Line
                type="monotone"
                dataKey="portfolio"
                name="Portfolio"
                stroke="#D7FF3E"
                strokeWidth={4}
                dot={{ r: 4, fill: '#D7FF3E', stroke: '#111111', strokeWidth: 2 }}
                activeDot={{ r: 6, fill: '#D7FF3E', stroke: '#111111', strokeWidth: 2 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* BAND 3: ALLOCATION STRIP (PAPER, VERMILION EQUITY + LILAC DEBT) */}
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-4">
          <h2 className="poster-section-title">ALLOCATION</h2>
          <div className="font-mono text-xs uppercase tabular-nums">
            ACTUAL {eqPct.toFixed(1)}% EQ / {dtPct.toFixed(1)}% DT · WEIGHTED TARGET{' '}
            {portfolioOverview.weightedTargetEquity}% / {portfolioOverview.weightedTargetDebt}%
          </div>
        </div>

        <div className="w-full border-[3px] border-[var(--ink)] flex flex-col sm:flex-row">
          <div
            style={{ flexBasis: `${eqFlex}%` }}
            className="bg-[var(--vermilion)] text-[var(--ink)] p-4 sm:p-6 flex flex-col justify-between min-h-[112px] border-b-[3px] sm:border-b-0 sm:border-r-[3px] border-[var(--ink)]"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-extrabold text-sm sm:text-base uppercase tracking-wide">
                EQUITY
              </span>
              <span className="font-mono text-xs uppercase">
                TARGET {portfolioOverview.weightedTargetEquity}%
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-3 flex-wrap">
              <span className="poster-display text-4xl sm:text-5xl leading-none tabular-nums">
                {eqPct.toFixed(1)}%
              </span>
              <span className="font-mono text-xs sm:text-sm font-medium tabular-nums">
                {formatINR(dashboard.equityValue, currencyFormat)}
              </span>
            </div>
          </div>

          <div
            style={{ flexBasis: `${dtFlex}%` }}
            className="bg-[var(--lilac)] text-[var(--ink)] p-4 sm:p-6 flex flex-col justify-between min-h-[112px]"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-extrabold text-sm sm:text-base uppercase tracking-wide">
                DEBT
              </span>
              <span className="font-mono text-xs uppercase">
                TARGET {portfolioOverview.weightedTargetDebt}%
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-3 flex-wrap">
              <span className="poster-display text-4xl sm:text-5xl leading-none tabular-nums">
                {dtPct.toFixed(1)}%
              </span>
              <span className="font-mono text-xs sm:text-sm font-medium tabular-nums">
                {formatINR(dashboard.debtValue, currencyFormat)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* BAND 4: HOLDINGS TABLE WIDE (MINT) BESIDE NUMBERED "FIX THESE" LIST NARROW (YELLOW) */}
      <section className="w-full grid grid-cols-1 lg:grid-cols-12 border-b-[3px] border-[var(--ink)]">
        {/* Wide Holdings Table on Mint */}
        <div className="lg:col-span-8 bg-[var(--mint)] text-[var(--ink)] px-4 py-5 sm:px-8 sm:py-6 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-4">
            <div>
              <h2 className="poster-section-title">HOLDINGS</h2>
              <p className="mt-1 font-mono text-xs uppercase tabular-nums">
                {activeHoldingsCount} ACTIVE FOLIOS · {dashboard.fundHouseExposure.length} AMCS
              </p>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full md:w-auto">
              <div className="relative col-span-2 sm:col-span-1">
                <Search className="w-4 h-4 text-[var(--ink)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search fund or folio..."
                  aria-label="Search holdings"
                  className="poster-input pl-9 pr-3 py-1.5 text-xs w-full sm:w-48"
                />
              </div>

              <select
                aria-label="Filter holdings by goal"
                value={goalFilter}
                onChange={(e) => setGoalFilter(e.target.value)}
                className="poster-input px-3 py-1.5 text-xs font-mono uppercase w-full sm:w-auto"
              >
                <option value="ALL">ALL GOALS</option>
                {dashboard.goalSummaries.map((g) => (
                  <option key={g.goalId} value={g.goalId}>
                    {g.goalName}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter holdings by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'REDEEMED')}
                className="poster-input px-3 py-1.5 text-xs font-mono uppercase w-full sm:w-auto"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="REDEEMED">REDEEMED</option>
                <option value="ALL">ALL</option>
              </select>
            </div>
          </div>

          {/* Mobile Card Layout for Holdings */}
          <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)]">
            {filteredHoldings.length === 0 ? (
              <div className="py-10 text-center font-mono text-sm">
                NO HOLDINGS MATCH THIS FILTER.
              </div>
            ) : (
              filteredHoldings.map((h) => {
                const positive = h.totalGains >= 0;
                return (
                  <div key={h.key} className="py-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm leading-snug">{h.schemeName}</div>
                        <div className="font-mono text-[11px] uppercase mt-0.5 truncate">
                          {h.goalName} · {h.fundType} · {h.folioNumber}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openValuationEditor(h)}
                        className="inline-flex items-center gap-1 min-h-[44px] px-3 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] text-xs font-extrabold uppercase shrink-0"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        NAV
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums pt-1 border-t border-[var(--ink)]/25">
                      <div>
                        <span className="block text-[10px] uppercase">INVESTED</span>
                        <span>{formatINR(h.netInvested, currencyFormat)}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">VALUE</span>
                        <strong>{formatINR(h.currentValue, currencyFormat)}</strong>
                      </div>
                      <div className={positive ? 'text-[var(--gain)]' : 'text-[var(--loss)]'}>
                        <span className="block text-[10px] uppercase text-[var(--ink)]">GAIN</span>
                        <strong>
                          {positive ? '▲' : '▼'} {formatPercent(h.returnPercent, 1)}
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table Layout for Holdings */}
          <div className="hidden md:block overflow-x-auto border-t-[3px] border-[var(--ink)]">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b-[3px] border-[var(--ink)] font-mono text-xs uppercase">
                  <th className="py-3 pr-3 font-medium">SCHEME / FOLIO</th>
                  <th className="py-3 px-3 font-medium">GOAL</th>
                  <th className="py-3 px-3 font-medium">TYPE</th>
                  <th className="py-3 px-3 font-medium text-right">INVESTED</th>
                  <th className="py-3 px-3 font-medium text-right">NAV</th>
                  <th className="py-3 px-3 font-medium text-right">VALUE</th>
                  <th className="py-3 px-3 font-medium text-right">GAIN / LOSS</th>
                  <th className="py-3 pl-3 font-medium text-right">ACTION</th>
                </tr>
              </thead>
              <tbody>
                {filteredHoldings.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center font-mono text-sm">
                      NO HOLDINGS MATCH THIS FILTER.
                    </td>
                  </tr>
                ) : (
                  filteredHoldings.map((h) => {
                    const positive = h.totalGains >= 0;
                    return (
                      <tr key={h.key} className="border-b-2 border-[var(--ink)]">
                        <td className="py-3 pr-3 max-w-[230px]">
                          <div className="font-extrabold text-sm leading-snug truncate">
                            {h.schemeName}
                          </div>
                          <div className="font-mono text-[11px] truncate">
                            {h.fundHouse} · {h.folioNumber}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-sm font-extrabold whitespace-nowrap">
                          {h.goalName}
                        </td>
                        <td className="py-3 px-3 font-mono text-xs uppercase whitespace-nowrap">
                          {h.fundType}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-sm tabular-nums whitespace-nowrap">
                          {formatINR(h.netInvested, currencyFormat)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-sm tabular-nums whitespace-nowrap">
                          ₹{h.currentNav.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-sm font-medium tabular-nums whitespace-nowrap">
                          {formatINR(h.currentValue, currencyFormat)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono text-sm font-medium tabular-nums whitespace-nowrap ${
                            positive ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                          }`}
                        >
                          {positive ? '▲' : '▼'}{' '}
                          {formatINR(h.totalGains, currencyFormat, { signed: true })} (
                          {formatPercent(h.returnPercent, 1)})
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openValuationEditor(h)}
                            className="inline-flex items-center gap-1 min-h-[38px] px-2.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] text-xs font-extrabold uppercase"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            NAV
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Narrow Numbered "Fix These" List on Yellow */}
        <aside className="lg:col-span-4 bg-[var(--yellow)] text-[var(--ink)] px-4 py-5 sm:px-8 sm:py-6 border-t-[3px] lg:border-t-0 lg:border-l-[3px] border-[var(--ink)] flex flex-col justify-between">
          <div>
            <div className="flex items-baseline justify-between gap-2 mb-4">
              <h2 className="poster-section-title">FIX THESE</h2>
              <span className="font-mono text-xs uppercase">
                {insights.length + ((dashboard.pendingScheduledSipCount ?? 0) > 0 ? 1 : 0)}{' '}
                {insights.length + ((dashboard.pendingScheduledSipCount ?? 0) > 0 ? 1 : 0) === 1
                  ? 'ITEM'
                  : 'ITEMS'}
              </span>
            </div>

            {(dashboard.pendingScheduledSipCount ?? 0) > 0 && (
              <div className="border-t-[3px] border-[var(--ink)] py-4 border-b-2 border-[var(--ink)] flex items-start gap-3">
                <span className="poster-display text-2xl leading-none shrink-0 tabular-nums">
                  00
                </span>
                <div className="flex-1 min-w-0">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--loss)] font-extrabold">
                    ▲ PENDING SIPS
                  </div>
                  <h3 className="mt-0.5 font-extrabold text-sm sm:text-base leading-snug">
                    {dashboard.pendingScheduledSipCount} Scheduled SIP
                    {dashboard.pendingScheduledSipCount === 1 ? '' : 's'} awaiting confirmation
                  </h3>
                  <p className="mt-1 font-mono text-xs tabular-nums">
                    NOT COUNTED AS INVESTED UNTIL CONFIRMED EXECUTED
                  </p>
                  {onNavigateSips && (
                    <div className="mt-2.5 flex justify-end">
                      <button
                        type="button"
                        onClick={onNavigateSips}
                        className="inline-flex items-center gap-1 min-h-[38px] px-3 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] text-xs font-extrabold uppercase"
                      >
                        REVIEW SIPS
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {insights.length === 0 && (dashboard.pendingScheduledSipCount ?? 0) === 0 ? (
              <div className="border-t-[3px] border-[var(--ink)] pt-4 space-y-3">
                <p className="font-extrabold text-base">ALL GOALS ARE ON TRACK.</p>
                <p className="font-mono text-xs">
                  NO DRIFT ALERTS OR SHORTFALLS DETECTED RIGHT NOW.
                </p>
                {onNavigateReview && (
                  <button
                    type="button"
                    onClick={onNavigateReview}
                    className="poster-btn-primary inline-flex items-center gap-2 px-4 text-xs uppercase"
                  >
                    Annual Review
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            ) : (
              <ol className="border-t-[3px] border-[var(--ink)]">
                {insights.map((insight, idx) => (
                  <li
                    key={insight.id}
                    className="py-4 border-b-2 border-[var(--ink)] last:border-b-0 flex items-start gap-3"
                  >
                    <span className="poster-display text-2xl leading-none shrink-0 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="font-mono text-[11px] uppercase tracking-wider">
                        {insight.tone === 'warning'
                          ? `▼ ${insight.category}`
                          : insight.tone === 'positive'
                            ? `▲ ${insight.category}`
                            : `● ${insight.category}`}
                      </div>
                      <h3 className="mt-0.5 font-extrabold text-sm sm:text-base leading-snug">
                        {insight.title}
                      </h3>
                      <p className="mt-1 font-mono text-xs tabular-nums">{insight.what}</p>
                      <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-mono text-xs font-medium tabular-nums">
                          {insight.action}
                        </span>
                        {insight.goalId && (
                          <button
                            type="button"
                            onClick={() => onSelectGoal(insight.goalId!)}
                            className="inline-flex items-center gap-1 min-h-[38px] px-3 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] text-xs font-extrabold uppercase"
                          >
                            OPEN
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {onNavigateReview && (
            <div className="mt-5 pt-4 border-t-[3px] border-[var(--ink)]">
              <button
                type="button"
                onClick={onNavigateReview}
                className="w-full poster-btn-ink inline-flex items-center justify-center gap-2 px-4 text-xs sm:text-sm uppercase tracking-wide"
              >
                RUN ANNUAL REBALANCE REVIEW
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </aside>
      </section>

      {/* BAND 5: LIFE GOALS & MILESTONES (PAPER) */}
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-5">
          <h2 className="poster-section-title">LIFE GOALS</h2>
          <span className="font-mono text-xs uppercase tabular-nums">
            {timelineGoals.length > 0
              ? `${formatDateShort(timelineGoals[0].timelineStartDate)} – ${formatDateShort(
                  timelineGoals[timelineGoals.length - 1].timelineEndDate
                )} · ${enrichedGoals.length} GOALS`
              : '0 GOALS'}
          </span>
        </div>

        {enrichedGoals.length === 0 ? (
          <div className="border-[3px] border-[var(--ink)] p-8 text-center">
            <p className="poster-display text-2xl uppercase">NO GOALS CONFIGURED YET</p>
            <button
              type="button"
              onClick={onOpenNewGoal}
              className="mt-4 poster-btn-primary inline-flex items-center gap-2 px-5 text-sm uppercase"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              CREATE FIRST GOAL
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 border-t-[3px] border-l-[3px] border-[var(--ink)]">
            {timelineGoals.map((item) => {
              const needsAttention = item.status === 'NEEDS_ATTENTION';
              const isAhead = item.status === 'AHEAD';

              return (
                <div
                  key={item.goal._id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectGoal(item.goal._id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectGoal(item.goal._id);
                    }
                  }}
                  className="group cursor-pointer text-left p-5 sm:p-6 bg-[var(--paper)] hover:bg-[var(--mint)] border-r-[3px] border-b-[3px] border-[var(--ink)] transition-colors flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <GoalIllustration motif={item.motif} size={48} />
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] uppercase tracking-wider tabular-nums">
                          {getGoalCategoryLabel(item.motif)} ·{' '}
                          {formatDateShort(item.timelineStartDate)} →{' '}
                          {formatDateShort(item.timelineEndDate)} · {item.durationLabel} (
                          {item.investmentMonths}M)
                          {item.goal.type !== 'RETIREMENT' &&
                          (item.goal.payoutDurationYears ?? 1) > 1
                            ? (() => {
                                const drawdowns = item.projection.rows.filter(
                                  (r) => r.phase === 'DRAWDOWN'
                                );
                                const lastDraw = drawdowns[drawdowns.length - 1];
                                return ` · ${item.goal.payoutDurationYears}Y SPEND${
                                  lastDraw ? ` → ${lastDraw.year}` : ''
                                }`;
                              })()
                            : ''}
                        </p>
                        <h3 className="mt-1 font-extrabold text-lg sm:text-xl leading-tight truncate">
                          {item.goal.name}
                        </h3>
                        <p
                          className={`mt-1 font-mono text-xs font-medium uppercase ${
                            needsAttention
                              ? 'text-[var(--loss)]'
                              : isAhead
                                ? 'text-[var(--gain)]'
                                : 'text-[var(--ink)]'
                          }`}
                        >
                          {needsAttention ? '▼' : isAhead ? '▲' : '●'} {item.statusLabel}
                          {item.driftAlert && item.currentValue > 0
                            ? ` · ${item.driftPercent.toFixed(1)}% DRIFT`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <CompactProgressRing percent={item.completionPercent} status={item.status} size={52} />
                  </div>

                  {/* Current vs Target */}
                  <div className="pt-3 border-t-2 border-[var(--ink)] grid grid-cols-2 gap-4">
                    <div>
                      <span className="block font-mono text-[11px] uppercase">CURRENT</span>
                      <span className="poster-display text-2xl sm:text-3xl tabular-nums">
                        {formatINR(item.currentValue, currencyFormat)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block font-mono text-[11px] uppercase">
                        TARGET ({item.goal.targetYear})
                      </span>
                      <span className="poster-display text-2xl sm:text-3xl tabular-nums">
                        {formatINR(item.targetCorpus, currencyFormat)}
                      </span>
                    </div>
                  </div>

                  {/* Square Progress Track */}
                  <div className="h-3 w-full border-2 border-[var(--ink)] bg-[var(--paper)] flex">
                    <div
                      className={needsAttention ? 'bg-[var(--vermilion)]' : 'bg-[var(--ink)]'}
                      style={{ width: `${Math.max(2, Math.min(100, item.completionPercent))}%` }}
                    />
                  </div>

                  {/* SIP + Projected + Mix */}
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                    <span>
                      {item.goal.type === 'CUSTOM' &&
                      item.goal.isCompletedSavings &&
                      item.plannedMonthlySip === 0 ? (
                        <>
                          COMPLETED SAVINGS · <strong>₹0/MO SIP</strong>
                        </>
                      ) : (
                        <>
                          SIP <strong>{formatINR(item.plannedMonthlySip, 'FULL')}/MO</strong>
                        </>
                      )}{' '}
                      · PROJ <strong>{formatINR(item.projectedCorpusAtTarget, currencyFormat)}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-extrabold">
                      {Math.round(item.actualEquityPercent)}E / {Math.round(item.actualDebtPercent)}D
                      <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </span>
                  </div>

                  {needsAttention && item.additionalMonthlySipNeeded > 0 && (
                    <div className="px-3 py-2 bg-[var(--yellow)] border-2 border-[var(--ink)] font-mono text-xs font-medium flex items-center justify-between gap-2">
                      <span>
                        ▼ SHORTFALL BRIDGE: +{formatINR(item.additionalMonthlySipNeeded, 'FULL')}/MO SIP
                      </span>
                      <span className="font-extrabold">FIX →</span>
                    </div>
                  )}

                  {onAddLumpSum && (
                    <div className="pt-2 border-t border-[var(--ink)]/25 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddLumpSum(item.goal._id);
                        }}
                        className="px-3 py-1.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] font-mono text-[11px] font-bold uppercase inline-flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3 stroke-[3]" />
                        ADD LUMP SUM
                      </button>
                      <span className="font-mono text-[11px] uppercase font-bold">OPEN PLANNER →</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Edit Holding Valuation Modal (Poster Form Style: Paper bg, 2px Ink border, Square, Lime Submit) */}
      {editingHolding && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/75 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="valuation-modal-title"
        >
          <div className="w-full sm:max-w-md bg-[var(--paper)] text-[var(--ink)] border-2 border-[var(--ink)]">
            <div className="on-ink bg-[var(--ink)] text-[var(--paper)] px-5 py-4 flex items-start justify-between gap-4 border-b-2 border-[var(--ink)]">
              <div>
                <h3 id="valuation-modal-title" className="poster-display text-xl uppercase">
                  UPDATE VALUATION
                </h3>
                <p className="font-mono text-xs text-[var(--lime)] mt-0.5 truncate max-w-[280px]">
                  {editingHolding.schemeName} · {editingHolding.folioNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingHolding(null)}
                aria-label="Close valuation modal"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveValuation} className="p-5 space-y-4">
              <div>
                <label className="block font-mono text-xs uppercase mb-1.5">
                  LATEST NAV (₹) — {editingHolding.remainingUnits.toFixed(3)} UNITS
                </label>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={navInput}
                  onChange={(e) => setNavInput(e.target.value)}
                  className="poster-input w-full px-3.5 py-2 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block font-mono text-xs uppercase mb-1.5">
                  MANUAL VALUE OVERRIDE (OPTIONAL — EPF / PPF / FD / RD)
                </label>
                <input
                  type="number"
                  step="1"
                  value={overrideInput}
                  onChange={(e) => setOverrideInput(e.target.value)}
                  placeholder="Leave blank for Units × NAV"
                  className="poster-input w-full px-3.5 py-2 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block font-mono text-xs uppercase mb-1.5">STATUS</label>
                <select
                  value={statusInput}
                  onChange={(e) => setStatusInput(e.target.value as 'ACTIVE' | 'REDEEMED')}
                  className="poster-input w-full px-3.5 py-2 text-sm font-mono uppercase"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="REDEEMED">REDEEMED / CLOSED</option>
                </select>
              </div>

              <div>
                <label className="block font-mono text-xs uppercase mb-1.5">NOTES</label>
                <input
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="Optional valuation note"
                  className="poster-input w-full px-3.5 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 pb-safe">
                <button
                  type="button"
                  onClick={() => setEditingHolding(null)}
                  className="poster-btn-secondary px-4 text-xs uppercase"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={savingValuation}
                  className="poster-btn-primary px-5 text-xs uppercase"
                >
                  {savingValuation ? 'SAVING...' : 'SAVE VALUATION'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
