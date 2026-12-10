import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarCheck,
  Compass,
  FileUp,
  Moon,
  Plus,
  Settings,
  Sun,
  Target,
} from 'lucide-react';
import type {
  CurrencyFormat,
  DashboardSummary,
  FolioGoalMappingDoc,
  GoalDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
} from './shared/types.ts';
import { api, type SettingsResponse } from './client/api.ts';
import { AddGoalWizard } from './client/components/AddGoalWizard.tsx';
import { AnnualReviewView } from './client/components/AnnualReviewView.tsx';
import { CamsImportView } from './client/components/CamsImportView.tsx';
import { DashboardView } from './client/components/DashboardView.tsx';
import { GoalPlannerView } from './client/components/GoalPlannerView.tsx';
import { SettingsView } from './client/components/SettingsView.tsx';
import { TransactionsView } from './client/components/TransactionsView.tsx';

type NavTab = 'overview' | 'goals' | 'transactions' | 'cams' | 'review' | 'settings';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Financial Future', mobileLabel: 'Overview', icon: Compass },
  { id: 'goals', label: 'Goal Journey', mobileLabel: 'Goals', icon: Target },
  { id: 'cams', label: 'Import CAMS AI', mobileLabel: 'Import', icon: FileUp },
  { id: 'transactions', label: 'Transactions', mobileLabel: 'Ledger', icon: ArrowLeftRight },
  { id: 'review', label: 'Annual Review', mobileLabel: 'Review', icon: CalendarCheck },
  { id: 'settings', label: 'Preferences', mobileLabel: 'Settings', icon: Settings },
];

const MOBILE_TABS: NavTab[] = ['overview', 'goals', 'cams', 'transactions', 'settings'];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [goals, setGoals] = useState<GoalDoc[]>([]);
  const [investments, setInvestments] = useState<InvestmentDoc[]>([]);
  const [redemptions, setRedemptions] = useState<RedemptionDoc[]>([]);
  const [snapshots, setSnapshots] = useState<PortfolioSnapshotDoc[]>([]);
  const [folioMappings, setFolioMappings] = useState<FolioGoalMappingDoc[]>([]);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    try {
      const [dashRes, goalsRes, invRes, redRes, snapRes, mapRes, setRes] = await Promise.all([
        api.getDashboard(),
        api.listGoals(),
        api.listInvestments(),
        api.listRedemptions(),
        api.listSnapshots(),
        api.listFolioMappings(),
        api.getSettings(),
      ]);
      setDashboard(dashRes);
      setGoals(goalsRes);
      setInvestments(invRes);
      setRedemptions(redRes);
      setSnapshots(snapRes);
      setFolioMappings(mapRes);
      setSettings(setRes);
      setSelectedGoalId((prev) => prev ?? goalsRes[0]?._id ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wealth workspace');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Sync Tailwind dark mode class
  useEffect(() => {
    if (!settings) return;
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings?.theme]);

  const handleUpdateSettings = async (patch: Partial<SettingsResponse>) => {
    const updated = await api.updateSettings(patch);
    setSettings((prev) => (prev ? { ...prev, ...updated } : prev));
  };

  const toggleCurrencyFormat = () => {
    if (!settings) return;
    const next: CurrencyFormat = settings.currencyFormat === 'COMPACT' ? 'FULL' : 'COMPACT';
    handleUpdateSettings({ currencyFormat: next });
  };

  const toggleTheme = () => {
    if (!settings) return;
    handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
  };

  const handleOpenGoal = (goalId: string) => {
    setSelectedGoalId(goalId);
    setActiveTab('goals');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGoalCreated = async (goal: GoalDoc) => {
    await fetchAll();
    setSelectedGoalId(goal._id);
    setActiveTab('goals');
  };

  const currencyFormat: CurrencyFormat = settings?.currencyFormat ?? 'COMPACT';

  return (
    <div className="min-h-screen bg-[#F8F7F3] dark:bg-[#0B100E] text-stone-900 dark:text-stone-100 flex flex-col lg:flex-row">
      {/* Desktop Editorial Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-stone-200/90 dark:border-stone-800/90 bg-white dark:bg-[#101614] z-30">
        <div className="h-16 px-6 flex items-center gap-3 border-b border-stone-200/80 dark:border-stone-800/80">
          <div className="w-8 h-8 rounded-xl bg-[#14532D] dark:bg-emerald-600 flex items-center justify-center text-white font-display font-semibold text-sm shrink-0">
            GP
          </div>
          <div className="min-w-0">
            <span className="font-display font-semibold text-base tracking-tight text-stone-900 dark:text-stone-50 block leading-none">
              GlidePath
            </span>
            <span className="text-[11px] text-stone-500 dark:text-stone-400">
              Goal-Based Wealth
            </span>
          </div>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#EEF5F0] dark:bg-emerald-950/60 text-[#14532D] dark:text-emerald-300'
                    : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100/80 dark:hover:bg-stone-900 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    active ? 'text-[#14532D] dark:text-emerald-400' : 'text-stone-400 dark:text-stone-500'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Sidebar Compact Utility Controls */}
        <div className="p-4 border-t border-stone-200/80 dark:border-stone-800/80 space-y-2.5">
          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            Plan New Goal
          </button>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={toggleCurrencyFormat}
              className="flex-1 min-h-[36px] px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-800 text-xs font-mono font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-900 transition-colors"
              title="Toggle Indian Lakhs/Crores vs full digits"
            >
              {currencyFormat === 'COMPACT' ? '₹ L / Cr' : '₹ Full'}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-900 transition-colors"
            >
              {settings?.theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Compact Mobile Top Header (h-12 = 48px to keep total sticky mobile chrome <= 15%) */}
      <header className="lg:hidden sticky top-0 z-30 h-12 px-4 bg-white/90 dark:bg-[#101614]/90 backdrop-blur-md border-b border-stone-200/80 dark:border-stone-800/80 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className="flex items-center gap-2 min-h-[44px]"
        >
          <div className="w-7 h-7 rounded-lg bg-[#14532D] dark:bg-emerald-600 flex items-center justify-center text-white font-display font-semibold text-xs shrink-0">
            GP
          </div>
          <span className="font-display font-semibold text-sm tracking-tight text-stone-900 dark:text-stone-50">
            GlidePath
          </span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('review')}
            className={`min-h-[36px] px-2.5 text-xs font-medium rounded-lg whitespace-nowrap ${
              activeTab === 'review'
                ? 'text-[#14532D] dark:text-emerald-400 bg-[#EEF5F0] dark:bg-emerald-950/50'
                : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            Review
          </button>
          <button
            type="button"
            onClick={toggleCurrencyFormat}
            className="min-h-[36px] px-2 text-[11px] font-mono font-medium rounded-lg border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-300"
          >
            {currencyFormat === 'COMPACT' ? '₹L/Cr' : '₹Full'}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-stone-600 dark:text-stone-300"
          >
            {settings?.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 lg:py-10 pb-24 lg:pb-12">
          {loading ? (
            <div className="space-y-6 animate-pulse">
              <div className="h-10 w-64 rounded-xl bg-stone-200/80 dark:bg-stone-800" />
              <div className="h-64 rounded-3xl bg-stone-200/70 dark:bg-stone-800/70" />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="h-52 rounded-3xl bg-stone-200/70 dark:bg-stone-800/70" />
                <div className="h-52 rounded-3xl bg-stone-200/70 dark:bg-stone-800/70" />
              </div>
            </div>
          ) : error || !dashboard || !settings ? (
            <div className="rounded-3xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-[#121916] p-8 text-center">
              <p className="text-sm font-medium text-rose-700 dark:text-rose-400">
                {error || 'Unable to connect to the wealth server.'}
              </p>
              <button
                type="button"
                onClick={fetchAll}
                className="mt-4 min-h-[44px] px-5 py-2 text-sm font-medium rounded-xl bg-[#14532D] text-white"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <DashboardView
                  dashboard={dashboard}
                  goals={goals}
                  investments={investments}
                  currencyFormat={currencyFormat}
                  onSelectGoal={handleOpenGoal}
                  onOpenNewGoal={() => setWizardOpen(true)}
                  onNavigateCams={() => setActiveTab('cams')}
                  onRefresh={fetchAll}
                />
              )}

              {activeTab === 'goals' && (
                <GoalPlannerView
                  goals={goals}
                  dashboard={dashboard}
                  investments={investments}
                  selectedGoalId={selectedGoalId}
                  currencyFormat={currencyFormat}
                  onSelectGoal={(id) => setSelectedGoalId(id)}
                  onBackToOverview={() => setActiveTab('overview')}
                  onOpenNewGoal={() => setWizardOpen(true)}
                  onRefresh={fetchAll}
                />
              )}

              {activeTab === 'transactions' && (
                <TransactionsView
                  goals={goals}
                  investments={investments}
                  redemptions={redemptions}
                  currencyFormat={currencyFormat}
                  onRefresh={fetchAll}
                />
              )}

              {activeTab === 'cams' && (
                <CamsImportView
                  goals={goals}
                  currencyFormat={currencyFormat}
                  preferredModel={settings.preferredModel}
                  onImportComplete={fetchAll}
                />
              )}

              {activeTab === 'review' && (
                <AnnualReviewView
                  goals={goals}
                  dashboard={dashboard}
                  investments={investments}
                  snapshots={snapshots}
                  currencyFormat={currencyFormat}
                  onSelectGoal={handleOpenGoal}
                  onRefresh={fetchAll}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  settings={settings}
                  goals={goals}
                  folioMappings={folioMappings}
                  onUpdateSettings={handleUpdateSettings}
                  onRefresh={fetchAll}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (Natural Thumb Zone, Compact Height) */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#101614]/95 backdrop-blur-md border-t border-stone-200/90 dark:border-stone-800/90 pb-safe"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          {MOBILE_TABS.map((tabId) => {
            const item = NAV_ITEMS.find((n) => n.id === tabId)!;
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'text-[#14532D] dark:text-emerald-400'
                    : 'text-stone-500 dark:text-stone-400'
                }`}
              >
                <Icon className="w-[20px] h-[20px]" />
                <span className="text-[10px] font-medium tracking-tight leading-none">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Guided 7-Step Add Goal Wizard */}
      <AddGoalWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={handleGoalCreated}
        currencyFormat={currencyFormat}
      />
    </div>
  );
}
