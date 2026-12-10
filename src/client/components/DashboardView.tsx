import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Edit3,
  Plus,
  Search,
  Sparkles,
  TrendingUp,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatINR, formatPercent } from '../../shared/formatters.ts';
import type {
  ComputedHolding,
  CurrencyFormat,
  DashboardSummary,
  GoalDoc,
  InvestmentDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import {
  CompactProgressRing,
  computeAllEnrichedGoals,
  generateWealthInsights,
  getGoalCategoryLabel,
  GoalIllustration,
  RadialWealthRing,
} from './GoalVisuals.tsx';

interface DashboardViewProps {
  dashboard: DashboardSummary;
  goals: GoalDoc[];
  investments: InvestmentDoc[];
  currencyFormat: CurrencyFormat;
  onSelectGoal: (goalId: string) => void;
  onOpenNewGoal: () => void;
  onNavigateCams: () => void;
  onRefresh: () => Promise<void>;
}

export function DashboardView({
  dashboard,
  goals,
  investments,
  currencyFormat,
  onSelectGoal,
  onOpenNewGoal,
  onNavigateCams,
  onRefresh,
}: DashboardViewProps) {
  const [holdingsExpanded, setHoldingsExpanded] = useState(false);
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
    };
  }, [enrichedGoals, dashboard]);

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
        const hay = `${h.schemeName} ${h.fundHouse} ${h.folioNumber} ${h.goalName} ${h.category}`.toLowerCase();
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

  return (
    <div className="space-y-10 sm:space-y-12 pb-6">
      {/* 1. Editorial Hero Header */}
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="max-w-2xl">
          <p className="text-[11px] uppercase tracking-[0.18em] font-semibold text-[#14532D] dark:text-emerald-400">
            Personal Wealth & Life Goals
          </p>
          <h1 className="mt-2 text-3xl sm:text-4xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50 leading-[1.15]">
            Your Financial Future
          </h1>
          <p className="mt-2.5 text-sm sm:text-base text-stone-600 dark:text-stone-400 leading-relaxed">
            Every investment has a purpose. Track your journey towards the life you want.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onNavigateCams}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl border border-stone-300/90 dark:border-stone-700 bg-white dark:bg-[#131B18] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800/80 transition-colors whitespace-nowrap"
          >
            <UploadCloud className="w-4 h-4 text-[#0F766E] dark:text-teal-400" />
            Import CAMS
          </button>
          <button
            type="button"
            onClick={onOpenNewGoal}
            className="min-h-[44px] inline-flex items-center gap-2 px-4.5 py-2.5 text-sm font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Plan New Goal
          </button>
        </div>
      </header>

      {/* 2. Overall Financial Progress Visualization */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-8 lg:p-10">
        <div className="flex flex-col lg:flex-row items-center gap-8 lg:gap-12">
          {/* Primary Radial Progress Ring */}
          <div className="flex flex-col items-center shrink-0">
            <RadialWealthRing
              completionPercent={portfolioOverview.overallCompletionPercent}
              equityPercent={dashboard.equityPercent}
              size={224}
              strokeWidth={14}
              centerLabel="Goal Progress"
              centerValue={`${portfolioOverview.overallCompletionPercent.toFixed(1)}%`}
              subLabel={`${enrichedGoals.length} active ${enrichedGoals.length === 1 ? 'goal' : 'goals'}`}
            />
            <div className="mt-4 flex items-center gap-4 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#14532D] dark:bg-emerald-400" />
                Funded Progress
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#B88E3F]" />
                Equity {dashboard.equityPercent.toFixed(0)}%
              </span>
            </div>
          </div>

          {/* Editorial Financial Narrative & Core Figures */}
          <div className="flex-1 w-full space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-5 border-b border-stone-200/80 dark:border-stone-800">
              <div>
                <p className="text-xs uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400 font-medium">
                  Total Target Wealth Across All Goals
                </p>
                <p className="mt-1.5 text-3xl sm:text-4xl font-display font-semibold tracking-tight tabular-nums text-stone-900 dark:text-stone-50">
                  {formatINR(portfolioOverview.totalTargetWealth, currencyFormat)}
                </p>
              </div>
              <div className="sm:text-right">
                <p className="text-xs text-stone-500 dark:text-stone-400">Overall Return</p>
                <p
                  className={`mt-0.5 text-base font-mono font-semibold tabular-nums ${
                    dashboard.overallReturnPercent >= 0
                      ? 'text-[#14532D] dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatPercent(dashboard.overallReturnPercent, 2, true)}{' '}
                  <span className="text-xs font-sans font-normal text-stone-500 dark:text-stone-400">
                    ({formatINR(dashboard.totalGains, currencyFormat, { signed: true })})
                  </span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-5">
              <div>
                <p className="text-xs text-stone-500 dark:text-stone-400">Current Portfolio Value</p>
                <p className="mt-1 text-xl sm:text-2xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
                  {formatINR(portfolioOverview.totalCurrentValue, currencyFormat)}
                </p>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                  {formatINR(portfolioOverview.totalInvested, currencyFormat)} invested
                </p>
              </div>

              <div>
                <p className="text-xs text-stone-500 dark:text-stone-400">Remaining to Achieve</p>
                <p className="mt-1 text-xl sm:text-2xl font-mono font-semibold tabular-nums text-[#8F6B28] dark:text-amber-300">
                  {formatINR(portfolioOverview.remainingToAchieve, currencyFormat)}
                </p>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                  {formatINR(portfolioOverview.totalMonthlySip, 'FULL')}/mo planned SIP
                </p>
              </div>

              <div className="col-span-2 sm:col-span-1 pt-4 sm:pt-0 border-t sm:border-t-0 border-stone-200/70 dark:border-stone-800">
                <p className="text-xs text-stone-500 dark:text-stone-400">Goal Health Status</p>
                <div className="mt-1.5 space-y-1">
                  <p className="text-sm font-medium text-[#14532D] dark:text-emerald-400 tabular-nums">
                    {portfolioOverview.onTrackCount}{' '}
                    {portfolioOverview.onTrackCount === 1 ? 'goal' : 'goals'} on track
                    {portfolioOverview.aheadCount > 0 && (
                      <span className="text-stone-500 dark:text-stone-400 font-normal">
                        {' '}
                        · {portfolioOverview.aheadCount} ahead
                      </span>
                    )}
                  </p>
                  <p
                    className={`text-sm tabular-nums ${
                      portfolioOverview.attentionCount > 0
                        ? 'font-medium text-amber-700 dark:text-amber-400'
                        : 'text-stone-500 dark:text-stone-400'
                    }`}
                  >
                    {portfolioOverview.attentionCount}{' '}
                    {portfolioOverview.attentionCount === 1 ? 'goal' : 'goals'} requiring attention
                  </p>
                </div>
              </div>
            </div>

            {/* Equity / Debt Portfolio Balance Bar */}
            <div className="pt-2">
              <div className="flex items-center justify-between text-xs mb-2 tabular-nums">
                <span className="font-medium text-stone-700 dark:text-stone-300">
                  Portfolio Asset Mix · Equity {dashboard.equityPercent.toFixed(1)}% ({formatINR(dashboard.equityValue, currencyFormat)})
                </span>
                <span className="text-stone-500 dark:text-stone-400">
                  Debt {dashboard.debtPercent.toFixed(1)}% ({formatINR(dashboard.debtValue, currencyFormat)})
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-stone-200/80 dark:bg-stone-800 overflow-hidden flex">
                <div
                  className="h-full bg-[#14532D] dark:bg-emerald-500 transition-all duration-500"
                  style={{ width: `${Math.min(100, dashboard.equityPercent)}%` }}
                />
                <div
                  className="h-full bg-[#B88E3F]/85 transition-all duration-500"
                  style={{ width: `${Math.min(100, dashboard.debtPercent)}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Personal Goal Cards */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-xl sm:text-2xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
              Your Life Goals
            </h2>
            <p className="text-sm text-stone-600 dark:text-stone-400 mt-0.5">
              Select any goal to explore its wealth curve, glide path, SIP step-ups, and rebalancing guidance.
            </p>
          </div>
          <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            {enrichedGoals.length} segregated {enrichedGoals.length === 1 ? 'portfolio' : 'portfolios'}
          </span>
        </div>

        {enrichedGoals.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-stone-300 dark:border-stone-700 bg-white/70 dark:bg-[#121916] p-10 text-center">
            <Compass className="w-9 h-9 mx-auto text-[#14532D] dark:text-emerald-400 opacity-80" />
            <h3 className="mt-3 text-lg font-display font-semibold text-stone-900 dark:text-stone-100">
              Begin your first goal plan
            </h3>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
              Map your retirement, dream home, or children’s education to an inflation-adjusted corpus and automatic equity-to-debt glide path.
            </p>
            <button
              type="button"
              onClick={onOpenNewGoal}
              className="mt-5 min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 text-white transition-colors"
            >
              <Plus className="w-4 h-4" />
              Create First Goal
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {enrichedGoals.map((item) => {
              const needsAttention = item.status === 'NEEDS_ATTENTION';
              const isAhead = item.status === 'AHEAD';

              return (
                <button
                  key={item.goal._id}
                  type="button"
                  onClick={() => onSelectGoal(item.goal._id)}
                  className={`group text-left rounded-3xl border bg-white dark:bg-[#121916] p-6 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/40 ${
                    needsAttention
                      ? 'border-amber-300/80 dark:border-amber-800/70'
                      : 'border-stone-200/90 dark:border-stone-800 hover:border-[#14532D]/40 dark:hover:border-emerald-600/50'
                  }`}
                >
                  {/* Card Top: Illustration + Title + Compact Progress Ring */}
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <GoalIllustration motif={item.motif} size={50} />
                      <div className="min-w-0">
                        <p className="text-[11px] uppercase tracking-[0.12em] text-stone-500 dark:text-stone-400 font-medium">
                          {getGoalCategoryLabel(item.motif)} · {item.goal.targetYear} ·{' '}
                          {item.yearsRemaining === 0
                            ? 'Due this year'
                            : `${item.yearsRemaining} ${item.yearsRemaining === 1 ? 'yr' : 'yrs'} left`}
                        </p>
                        <h3 className="mt-1 text-lg font-display font-semibold text-stone-900 dark:text-stone-50 truncate group-hover:text-[#14532D] dark:group-hover:text-emerald-300 transition-colors">
                          {item.goal.name}
                        </h3>
                        <p
                          className={`mt-1 text-xs font-medium ${
                            needsAttention
                              ? 'text-amber-700 dark:text-amber-400'
                              : isAhead
                                ? 'text-[#14532D] dark:text-emerald-400'
                                : 'text-[#0F766E] dark:text-teal-400'
                          }`}
                        >
                          {item.statusLabel}
                          {item.driftAlert && item.currentValue > 0 && (
                            <span className="text-amber-700 dark:text-amber-400">
                              {' '}
                              · Rebalance ({item.driftPercent.toFixed(1)}% drift)
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <CompactProgressRing percent={item.completionPercent} status={item.status} size={54} />
                  </div>

                  {/* Portfolio Value vs Target Amount */}
                  <div className="mt-5 pt-4 border-t border-stone-100 dark:border-stone-800/80 grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs text-stone-500 dark:text-stone-400">Current Portfolio</p>
                      <p className="mt-0.5 text-xl font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-50">
                        {formatINR(item.currentValue, currencyFormat)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-stone-500 dark:text-stone-400">
                        Inflated Target ({item.goal.targetYear})
                      </p>
                      <p className="mt-0.5 text-xl font-mono font-semibold tabular-nums text-stone-700 dark:text-stone-200">
                        {formatINR(item.targetCorpus, currencyFormat)}
                      </p>
                    </div>
                  </div>

                  {/* Linear Progress Track */}
                  <div className="mt-3.5">
                    <div className="h-2 w-full rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          needsAttention
                            ? 'bg-amber-500 dark:bg-amber-400'
                            : isAhead
                              ? 'bg-[#14532D] dark:bg-emerald-400'
                              : 'bg-[#0F766E] dark:bg-teal-400'
                        }`}
                        style={{ width: `${Math.max(2, Math.min(100, item.completionPercent))}%` }}
                      />
                    </div>
                  </div>

                  {/* SIP + Asset Allocation Split */}
                  <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 text-stone-600 dark:text-stone-400 tabular-nums">
                      <span>
                        SIP{' '}
                        <strong className="font-mono text-stone-900 dark:text-stone-100">
                          {formatINR(item.plannedMonthlySip, 'FULL')}/mo
                        </strong>
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span>
                        Projected{' '}
                        <strong className="font-mono text-stone-900 dark:text-stone-100">
                          {formatINR(item.projectedCorpusAtTarget, currencyFormat)}
                        </strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <div className="w-16 h-1.5 rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden flex">
                        <div
                          className="h-full bg-[#14532D] dark:bg-emerald-500"
                          style={{ width: `${item.actualEquityPercent}%` }}
                        />
                        <div
                          className="h-full bg-[#B88E3F]"
                          style={{ width: `${item.actualDebtPercent}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-mono text-stone-500 dark:text-stone-400">
                        {Math.round(item.actualEquityPercent)}E / {Math.round(item.actualDebtPercent)}D
                      </span>
                    </div>
                  </div>

                  {/* Subtle inline attention note when behind schedule */}
                  {needsAttention && (
                    <div className="mt-4 pt-3 border-t border-amber-200/70 dark:border-amber-900/50 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {item.additionalMonthlySipNeeded > 0
                          ? `Add ${formatINR(item.additionalMonthlySipNeeded, 'FULL')}/mo to get back on schedule`
                          : item.statusDescription}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0 opacity-70 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Intelligent Financial Insights Section */}
      {insights.length > 0 && (
        <section className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] font-semibold text-[#8F6B28] dark:text-amber-400">
                <Sparkles className="w-3.5 h-3.5" />
                Actionable Guidance
              </div>
              <h2 className="mt-1 text-xl sm:text-2xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
                Financial Insights
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {insights.map((insight) => (
              <article
                key={insight.id}
                className="rounded-2xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-5 sm:p-6 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] uppercase tracking-[0.14em] font-semibold ${
                        insight.tone === 'warning'
                          ? 'text-amber-700 dark:text-amber-400'
                          : insight.tone === 'positive'
                            ? 'text-[#14532D] dark:text-emerald-400'
                            : 'text-[#0F766E] dark:text-teal-400'
                      }`}
                    >
                      {insight.category}
                    </span>
                    {insight.tone === 'positive' ? (
                      <TrendingUp className="w-4 h-4 text-[#14532D] dark:text-emerald-400 shrink-0" />
                    ) : insight.tone === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    ) : (
                      <Compass className="w-4 h-4 text-[#0F766E] dark:text-teal-400 shrink-0" />
                    )}
                  </div>

                  <h3 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
                    {insight.title}
                  </h3>

                  <p className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
                    {insight.what}
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                    {insight.why}
                  </p>
                </div>

                <div className="pt-3.5 border-t border-stone-100 dark:border-stone-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs font-medium text-stone-800 dark:text-stone-200 leading-relaxed">
                    <span className="text-[#14532D] dark:text-emerald-400">Next step:</span>{' '}
                    {insight.action}
                  </p>
                  {insight.goalId && (
                    <button
                      type="button"
                      onClick={() => onSelectGoal(insight.goalId!)}
                      className="min-h-[36px] inline-flex items-center gap-1 text-xs font-semibold text-[#14532D] dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Open Goal
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 5. Life Milestones Timeline */}
      {timelineGoals.length > 0 && (
        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#8F6B28] dark:text-amber-400">
                Chronological Roadmap
              </p>
              <h2 className="mt-1 text-xl sm:text-2xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
                Life Milestones Timeline
              </h2>
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              {timelineGoals[0].goal.targetYear} –{' '}
              {timelineGoals[timelineGoals.length - 1].goal.targetYear}
            </p>
          </div>

          {/* Desktop Horizontal Milestone Rail / Mobile Vertical Timeline */}
          <div className="hidden md:block overflow-x-auto pb-2 no-scrollbar">
            <div className="relative flex items-start gap-6 min-w-max pt-4">
              {/* Connecting hairline */}
              <div
                className="absolute left-6 right-6 top-[34px] h-px bg-stone-200 dark:bg-stone-800"
                aria-hidden="true"
              />

              {timelineGoals.map((item) => (
                <button
                  key={item.goal._id}
                  type="button"
                  onClick={() => onSelectGoal(item.goal._id)}
                  className="relative z-10 w-52 text-left group flex flex-col items-start focus:outline-none"
                >
                  <div className="flex items-center gap-2.5 bg-white dark:bg-[#121916] pr-3">
                    <span
                      className={`w-3.5 h-3.5 rounded-full border-2 ${
                        item.status === 'NEEDS_ATTENTION'
                          ? 'border-amber-500 bg-amber-100 dark:bg-amber-950'
                          : 'border-[#14532D] dark:border-emerald-400 bg-[#EEF5F0] dark:bg-emerald-950'
                      }`}
                    />
                    <span className="text-sm font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                      {item.goal.targetYear}
                    </span>
                  </div>

                  <div className="mt-4 w-full rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] p-4 group-hover:border-[#14532D]/40 dark:group-hover:border-emerald-600/50 transition-colors">
                    <div className="flex items-center gap-2.5">
                      <GoalIllustration motif={item.motif} size={34} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {item.goal.name}
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                          {item.completionPercent.toFixed(0)}% funded
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-stone-200/70 dark:border-stone-800/80 flex items-baseline justify-between text-xs tabular-nums">
                      <span className="text-stone-500 dark:text-stone-400">Est. Corpus</span>
                      <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                        {formatINR(item.projectedCorpusAtTarget, currencyFormat)}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Mobile Vertical Milestone Rail */}
          <div className="md:hidden relative pl-6 space-y-4">
            <div
              className="absolute left-[7px] top-3 bottom-3 w-px bg-stone-200 dark:bg-stone-800"
              aria-hidden="true"
            />
            {timelineGoals.map((item) => (
              <button
                key={item.goal._id}
                type="button"
                onClick={() => onSelectGoal(item.goal._id)}
                className="relative w-full text-left rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] p-4 flex items-center justify-between gap-3 min-h-[44px]"
              >
                <span
                  className={`absolute -left-[22px] top-1/2 -translate-y-1/2 w-3 h-3 rounded-full border-2 ${
                    item.status === 'NEEDS_ATTENTION'
                      ? 'border-amber-500 bg-amber-100 dark:bg-amber-950'
                      : 'border-[#14532D] dark:border-emerald-400 bg-[#EEF5F0] dark:bg-emerald-950'
                  }`}
                />
                <div className="flex items-center gap-3 min-w-0">
                  <GoalIllustration motif={item.motif} size={38} />
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-semibold text-[#8F6B28] dark:text-amber-400 tabular-nums">
                      {item.goal.targetYear} · {item.completionPercent.toFixed(0)}% funded
                    </p>
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {item.goal.name}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                    {formatINR(item.projectedCorpusAtTarget, currencyFormat)}
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">projected</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 6. Collapsible Portfolio Holdings & NAV Valuation Drawer (Clean, Non-Spreadsheet Default) */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] overflow-hidden">
        <button
          type="button"
          onClick={() => setHoldingsExpanded((v) => !v)}
          className="w-full min-h-[64px] px-6 py-5 flex items-center justify-between gap-4 text-left hover:bg-stone-50/70 dark:hover:bg-stone-900/40 transition-colors"
        >
          <div>
            <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
              Underlying Mutual Fund Folios & NAV Valuations
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
              {activeHoldingsCount} active holdings across {dashboard.fundHouseExposure.length} fund houses · Update latest NAVs or inspect FIFO cost basis
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] dark:text-emerald-400 shrink-0">
            {holdingsExpanded ? 'Hide Folios' : 'View & Update NAVs'}
            {holdingsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {holdingsExpanded && (
          <div className="border-t border-stone-200/80 dark:border-stone-800">
            {/* Filter Controls */}
            <div className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FAF9F6] dark:bg-[#0E1412]">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search fund, AMC, or folio..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter holdings by goal"
                  value={goalFilter}
                  onChange={(e) => setGoalFilter(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-3 py-1.5 text-xs"
                >
                  <option value="ALL">All Goals</option>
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
                  className="min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-3 py-1.5 text-xs"
                >
                  <option value="ACTIVE">Active Only</option>
                  <option value="REDEEMED">Redeemed</option>
                  <option value="ALL">All Statuses</option>
                </select>
              </div>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-stone-200/80 dark:divide-stone-800">
              {filteredHoldings.length === 0 ? (
                <p className="py-10 text-center text-sm text-stone-500">
                  No holdings match your current filter.
                </p>
              ) : (
                filteredHoldings.map((h) => (
                  <div key={h.key} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                          {h.schemeName}
                        </p>
                        <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                          {h.goalName} · {h.fundType} · Folio {h.folioNumber}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openValuationEditor(h)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-medium text-[#14532D] dark:text-emerald-400 shrink-0"
                      >
                        NAV
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-1 text-xs font-mono tabular-nums">
                      <div>
                        <span className="block font-sans text-[11px] text-stone-500">Invested</span>
                        {formatINR(h.netInvested, currencyFormat)}
                      </div>
                      <div>
                        <span className="block font-sans text-[11px] text-stone-500">Value</span>
                        <strong className="text-stone-900 dark:text-stone-100">
                          {formatINR(h.currentValue, currencyFormat)}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="block font-sans text-[11px] text-stone-500">Return</span>
                        <span
                          className={
                            h.returnPercent >= 0
                              ? 'text-[#14532D] dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          {formatPercent(h.returnPercent, 1, true)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Clean Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500 dark:text-stone-400">
                    <th className="py-3 px-6 font-medium">Scheme & Folio</th>
                    <th className="py-3 px-3 font-medium">Goal</th>
                    <th className="py-3 px-3 font-medium">Asset</th>
                    <th className="py-3 px-3 font-medium text-right">Net Invested</th>
                    <th className="py-3 px-3 font-medium text-right">NAV</th>
                    <th className="py-3 px-3 font-medium text-right">Market Value</th>
                    <th className="py-3 px-3 font-medium text-right">Total Gains</th>
                    <th className="py-3 px-6 font-medium text-right">Update</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                  {filteredHoldings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-stone-500">
                        No holdings match your current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredHoldings.map((h) => (
                      <tr key={h.key} className="hover:bg-stone-50/70 dark:hover:bg-stone-900/30">
                        <td className="py-3 px-6 max-w-xs">
                          <div className="font-medium text-stone-900 dark:text-stone-100 truncate">
                            {h.schemeName}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400">
                            {h.fundHouse} · Folio {h.folioNumber}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-stone-700 dark:text-stone-300">
                          {h.goalName}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-stone-600 dark:text-stone-400">
                          {h.fundType}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-700 dark:text-stone-300">
                          {formatINR(h.netInvested, currencyFormat)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                          ₹{h.currentNav.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-100">
                          {formatINR(h.currentValue, currencyFormat)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                            h.totalGains >= 0
                              ? 'text-[#14532D] dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatINR(h.totalGains, currencyFormat, { signed: true })} (
                          {formatPercent(h.returnPercent, 1)})
                        </td>
                        <td className="py-3 px-6 text-right">
                          <button
                            type="button"
                            onClick={() => openValuationEditor(h)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] dark:text-emerald-400 hover:underline"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            NAV
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Edit Holding Valuation Modal */}
      {editingHolding && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/60 backdrop-blur-xs sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131B18] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
                  Update Holding Valuation
                </h3>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                  {editingHolding.schemeName} · Folio {editingHolding.folioNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingHolding(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveValuation} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  Latest NAV (₹) — {editingHolding.remainingUnits.toFixed(3)} units remaining
                </label>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={navInput}
                  onChange={(e) => setNavInput(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3.5 py-2 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  Manual Market Value Override (Optional — for EPF / PPF / FD)
                </label>
                <input
                  type="number"
                  step="1"
                  value={overrideInput}
                  onChange={(e) => setOverrideInput(e.target.value)}
                  placeholder="Leave blank to compute Units × NAV"
                  className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3.5 py-2 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  Status
                </label>
                <select
                  value={statusInput}
                  onChange={(e) => setStatusInput(e.target.value as 'ACTIVE' | 'REDEEMED')}
                  className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3.5 py-2 text-sm"
                >
                  <option value="ACTIVE">Active</option>
                  <option value="REDEEMED">Redeemed / Closed</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                  Notes
                </label>
                <input
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="Optional valuation note"
                  className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3.5 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 pb-safe">
                <button
                  type="button"
                  onClick={() => setEditingHolding(null)}
                  className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingValuation}
                  className="min-h-[44px] px-5 py-2 text-sm font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 text-white disabled:opacity-50"
                >
                  {savingValuation ? 'Saving...' : 'Save Valuation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
