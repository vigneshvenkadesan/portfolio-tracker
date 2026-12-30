'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  CalendarCheck,
  CalendarClock,
  ClipboardCheck,
  Compass,
  FileUp,
  FlaskConical,
  Heart,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CurrencyFormat,
  DashboardSummary,
  FolioGoalMappingDoc,
  GoalDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipScheduleDoc,
} from '../../shared/types.ts';
import { api, type SettingsResponse } from '../api.ts';
import { AddGoalWizard } from './AddGoalWizard.tsx';
import { AddLumpSumModal } from './AddLumpSumModal.tsx';
import { AdvisorView } from './AdvisorView.tsx';
import { AnnualReviewView } from './AnnualReviewView.tsx';
import { CamsImportView } from './CamsImportView.tsx';
import { DashboardView } from './DashboardView.tsx';
import { GoalCheckView } from './GoalCheckView.tsx';
import { GoalPlannerView } from './GoalPlannerView.tsx';
import { MfAnalyticsLabView } from './MfAnalyticsLabView.tsx';
import { SettingsView } from './SettingsView.tsx';
import { SipManagementView } from './SipManagementView.tsx';
import { ThanksView } from './ThanksView.tsx';
import { TransactionsView } from './TransactionsView.tsx';
import { useDelayedLoading, WorkspaceSkeleton } from '../loadingUX.tsx';

type NavTab =
  | 'overview'
  | 'goals'
  | 'goal-check'
  | 'sips'
  | 'advisor'
  | 'transactions'
  | 'cams'
  | 'review'
  | 'mf-lab'
  | 'thanks'
  | 'settings';

const TAB_TO_PATH: Record<NavTab, string> = {
  overview: '/',
  goals: '/goals',
  'goal-check': '/goal-check',
  sips: '/sips',
  advisor: '/advisor',
  cams: '/import',
  transactions: '/ledger',
  review: '/review',
  'mf-lab': '/mf-lab',
  thanks: '/thanks',
  settings: '/settings',
};

function pathnameToTab(pathname: string | null): NavTab {
  if (!pathname || pathname === '/') return 'overview';
  if (pathname.startsWith('/goal-check')) return 'review';
  if (pathname.startsWith('/goals')) return 'goals';
  if (pathname.startsWith('/sips')) return 'sips';
  if (pathname.startsWith('/advisor')) return 'advisor';
  if (pathname.startsWith('/import') || pathname.startsWith('/cams')) return 'cams';
  if (pathname.startsWith('/ledger') || pathname.startsWith('/transactions')) return 'transactions';
  if (pathname.startsWith('/review')) return 'review';
  if (pathname.startsWith('/mf-lab')) return 'mf-lab';
  if (pathname.startsWith('/thanks')) return 'thanks';
  if (pathname.startsWith('/settings')) return 'settings';
  return 'overview';
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', mobileLabel: 'Home', icon: Compass },
  { id: 'goals', label: 'Goals', mobileLabel: 'Goals', icon: Target },
  { id: 'review', label: 'Review', mobileLabel: 'Review', icon: ClipboardCheck },
  { id: 'sips', label: 'SIPs', mobileLabel: 'SIPs', icon: CalendarClock },
  { id: 'advisor', label: 'Advisor', mobileLabel: 'AI', icon: Sparkles },
  { id: 'cams', label: 'Import', mobileLabel: 'Import', icon: FileUp },
  { id: 'transactions', label: 'Ledger', mobileLabel: 'Ledger', icon: ArrowLeftRight },
  { id: 'mf-lab', label: 'MF Lab', mobileLabel: 'MF Lab', icon: FlaskConical },
  { id: 'thanks', label: 'Thanks', mobileLabel: 'Thanks', icon: Heart },
];

const MOBILE_PRIMARY_TABS: NavTab[] = ['overview', 'goals', 'review', 'sips'];

const MOBILE_MORE_TABS: NavTab[] = [
  'advisor',
  'cams',
  'transactions',
  'mf-lab',
  'thanks',
];

export function GlidePathShell() {
  const pathname = usePathname();
  const router = useRouter();
  const activeTab: NavTab = pathnameToTab(pathname);

  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [reviewSubTab, setReviewSubTab] = useState<'check' | 'annual'>(
    pathname?.startsWith('/review') ? 'annual' : 'check'
  );
  const [wizardOpen, setWizardOpen] = useState(false);
  const [lumpSumGoalId, setLumpSumGoalId] = useState<string | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [goals, setGoals] = useState<GoalDoc[]>([]);
  const [investments, setInvestments] = useState<InvestmentDoc[]>([]);
  const [redemptions, setRedemptions] = useState<RedemptionDoc[]>([]);
  const [snapshots, setSnapshots] = useState<PortfolioSnapshotDoc[]>([]);
  const [folioMappings, setFolioMappings] = useState<FolioGoalMappingDoc[]>([]);
  const [sipSchedules, setSipSchedules] = useState<SipScheduleDoc[]>([]);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const showSkeleton = useDelayedLoading(loading, 300);
  const showSlowNotice = useDelayedLoading(loading, 8000);

  const navigateTab = useCallback(
    (tab: NavTab) => {
      setMobileMoreOpen(false);
      const targetPath = TAB_TO_PATH[tab];
      if (pathname !== targetPath) {
        router.push(targetPath);
      }
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [pathname, router]
  );

  const fetchAll = useCallback(async () => {
    try {
      const [meRes, dashRes, goalsRes, invRes, redRes, snapRes, mapRes, sipRes, setRes] =
        await Promise.all([
          api.getMe(),
          api.getDashboard(),
          api.listGoals(),
          api.listInvestments(),
          api.listRedemptions(),
          api.listSnapshots(),
          api.listFolioMappings(),
          api.listSipSchedules(),
          api.getSettings(),
        ]);
      setCurrentUser(meRes.user);
      setDashboard(dashRes);
      setGoals(goalsRes);
      setInvestments(invRes);
      setRedemptions(redRes);
      setSnapshots(snapRes);
      setFolioMappings(mapRes);
      setSipSchedules(sipRes);
      setSettings(setRes);
      setSelectedGoalId((prev) =>
        prev && goalsRes.some((g) => g._id === prev) ? prev : goalsRes[0]?._id ?? null
      );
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

  const handleUpdateSettings = async (patch: Partial<SettingsResponse>) => {
    const updated = await api.updateSettings(patch);
    setSettings((prev) => (prev ? { ...prev, ...updated } : prev));
  };

  const toggleCurrencyFormat = () => {
    if (!settings) return;
    const next: CurrencyFormat = settings.currencyFormat === 'COMPACT' ? 'FULL' : 'COMPACT';
    handleUpdateSettings({ currencyFormat: next });
  };

  const handleOpenGoal = (goalId: string) => {
    setSelectedGoalId(goalId);
    navigateTab('goals');
  };

  const handleGoalCreated = async (goal: GoalDoc) => {
    await fetchAll();
    setSelectedGoalId(goal._id);
    navigateTab('goals');
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      // Redirect to login even if server logout call fails
    } finally {
      router.replace('/login');
      router.refresh();
    }
  };

  const currencyFormat: CurrencyFormat = settings?.currencyFormat ?? 'COMPACT';

  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)] flex flex-col">
      {/* Top Navigation Bar on Ink (No Sidebar) */}
      <header className="on-ink sticky top-0 z-40 w-full bg-[var(--ink)] text-[var(--paper)] border-b-[3px] border-[var(--ink)]">
        <div className="w-full px-3 sm:px-8 h-12 md:h-[68px] flex items-center justify-between gap-2 md:gap-8">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => navigateTab('overview')}
            className="poster-display text-xl sm:text-[28px] uppercase tracking-tight text-[var(--paper)] hover:text-[var(--lime)] transition-colors whitespace-nowrap shrink-0 min-h-[40px] md:min-h-[44px] inline-flex items-center"
          >
            GLIDEPATH
          </button>

          {/* Zone 2: Desktop Nav Links (Active = Lime + Underlined) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-5 lg:gap-6 overflow-x-auto no-scrollbar"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[44px] inline-flex items-center text-sm uppercase tracking-wider font-extrabold whitespace-nowrap shrink-0 transition-colors border-b-[3px] ${
                    active
                      ? 'text-[var(--lime)] border-[var(--lime)]'
                      : 'text-[var(--paper)] border-transparent hover:text-[var(--lime)]'
                  }`}
                >
                  {item.label}
                  {item.id === 'sips' && (dashboard?.pendingScheduledSipCount ?? 0) > 0 && (
                    <span className="ml-1.5 font-mono text-[11px] text-[var(--yellow)]">
                      ({dashboard?.pendingScheduledSipCount})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action + Mobile Currency & Settings */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleCurrencyFormat}
              title="Toggle Indian Lakhs/Crores vs full digits"
              className="inline-flex items-center justify-center min-h-[38px] md:min-h-[44px] px-2 sm:px-3 border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)] font-mono text-[11px] sm:text-xs uppercase whitespace-nowrap shrink-0 transition-colors"
            >
              <span className="sm:hidden">{currencyFormat === 'COMPACT' ? '₹L' : '₹F'}</span>
              <span className="hidden sm:inline">
                {currencyFormat === 'COMPACT' ? '₹ L/CR' : '₹ FULL'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => navigateTab('settings')}
              aria-label="Settings"
              title="Settings"
              className={`min-h-[38px] min-w-[38px] md:min-h-[44px] md:min-w-[44px] inline-flex items-center justify-center border-2 transition-colors ${
                activeTab === 'settings'
                  ? 'border-[var(--lime)] text-[var(--lime)]'
                  : 'border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="poster-btn-primary inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-5 text-[11px] sm:text-sm uppercase tracking-wide whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
              <span className="sm:hidden">Goal</span>
              <span className="hidden sm:inline">New Goal</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              title={currentUser ? `Sign out (${currentUser.email})` : 'Sign out'}
              aria-label="Sign out"
              className="hidden md:inline-flex items-center gap-1.5 min-h-[44px] px-2.5 border-2 border-[var(--paper)]/70 text-[var(--paper)] hover:border-[var(--vermilion)] hover:text-[var(--vermilion)] font-mono text-[11px] uppercase whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{loggingOut ? '...' : 'Out'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Edge-to-Edge Poster Workspace */}
      <main className="flex-1 w-full pb-16 md:pb-0">
        {loading ? (
          showSkeleton ? (
            <WorkspaceSkeleton slowNotice={showSlowNotice} onRetry={fetchAll} />
          ) : (
            <div className="min-h-[60vh] bg-[var(--paper)]" aria-busy="true" />
          )
        ) : error || !dashboard || !settings ? (
          <div className="poster-band bg-[var(--yellow)] text-[var(--ink)]">
            <h1 className="poster-section-title">CONNECTION ERROR</h1>
            <p className="mt-2 font-mono text-sm">
              {error || 'Unable to connect to the portfolio server.'}
            </p>
            <button
              type="button"
              onClick={fetchAll}
              className="mt-4 poster-btn-primary inline-flex items-center gap-2 px-6 text-sm uppercase"
            >
              <RefreshCw className="w-4 h-4" />
              RETRY
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <DashboardView
                dashboard={dashboard}
                goals={goals}
                investments={investments}
                snapshots={snapshots}
                currencyFormat={currencyFormat}
                onSelectGoal={handleOpenGoal}
                onOpenNewGoal={() => setWizardOpen(true)}
                onAddLumpSum={(gid) => setLumpSumGoalId(gid)}
                onNavigateCams={() => navigateTab('cams')}
                onNavigateReview={() => navigateTab('review')}
                onNavigateSips={() => navigateTab('sips')}
                onRefresh={fetchAll}
              />
            )}

            {activeTab === 'goals' && (
              <GoalPlannerView
                goals={goals}
                dashboard={dashboard}
                investments={investments}
                sipSchedules={sipSchedules}
                selectedGoalId={selectedGoalId}
                currencyFormat={currencyFormat}
                onSelectGoal={(id) => setSelectedGoalId(id)}
                onBackToOverview={() => navigateTab('overview')}
                onOpenNewGoal={() => setWizardOpen(true)}
                onAddLumpSum={(gid) => setLumpSumGoalId(gid)}
                onNavigateSips={() => navigateTab('sips')}
                onNavigateGoalCheck={() => {
                  setReviewSubTab('check');
                  navigateTab('review');
                }}
                onRefresh={fetchAll}
              />
            )}

            {activeTab === 'sips' && (
              <SipManagementView
                goals={goals}
                dashboard={dashboard}
                investments={investments}
                sipSchedules={sipSchedules}
                currencyFormat={currencyFormat}
                onOpenNewGoal={() => setWizardOpen(true)}
                onRefresh={fetchAll}
              />
            )}

            {activeTab === 'advisor' && (
              <AdvisorView
                dashboard={dashboard}
                goals={goals}
                preferredModel={settings.preferredModel}
                geminiConfigured={settings.geminiConfigured}
                currencyFormat={currencyFormat}
                selectedGoalId={selectedGoalId}
                onRefresh={fetchAll}
                onSelectGoal={handleOpenGoal}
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
                sipSchedules={sipSchedules}
                existingInvestments={investments}
                currencyFormat={currencyFormat}
                preferredModel={settings.preferredModel}
                onImportComplete={fetchAll}
              />
            )}

            {activeTab === 'review' && (
              <div className="w-full">
                <div className="bg-[var(--ink)] text-[var(--paper)] border-b-[3px] border-[var(--ink)] px-3 sm:px-8 py-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewSubTab('check')}
                    className={`min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 font-mono text-[11px] sm:text-xs font-extrabold uppercase border-2 transition-colors ${
                      reviewSubTab === 'check'
                        ? 'bg-[var(--lime)] text-[var(--ink)] border-[var(--lime)]'
                        : 'border-[var(--paper)]/50 text-[var(--paper)] hover:border-[var(--lime)]'
                    }`}
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5" />
                    GOAL CHECK
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewSubTab('annual')}
                    className={`min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 font-mono text-[11px] sm:text-xs font-extrabold uppercase border-2 transition-colors ${
                      reviewSubTab === 'annual'
                        ? 'bg-[var(--lime)] text-[var(--ink)] border-[var(--lime)]'
                        : 'border-[var(--paper)]/50 text-[var(--paper)] hover:border-[var(--lime)]'
                    }`}
                  >
                    <CalendarCheck className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5" />
                    ANNUAL REVIEW
                  </button>
                </div>
                {reviewSubTab === 'check' ? (
                  <GoalCheckView
                    goals={goals}
                    dashboard={dashboard}
                    investments={investments}
                    redemptions={redemptions}
                    snapshots={snapshots}
                    sipSchedules={sipSchedules}
                    selectedGoalId={selectedGoalId}
                    currencyFormat={currencyFormat}
                    onSelectGoal={(id) => setSelectedGoalId(id)}
                    onOpenGoalPlan={handleOpenGoal}
                    onNavigateSips={() => navigateTab('sips')}
                    onOpenNewGoal={() => setWizardOpen(true)}
                    onRefresh={fetchAll}
                  />
                ) : (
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
              </div>
            )}

            {activeTab === 'mf-lab' && (
              <MfAnalyticsLabView
                currencyFormat={currencyFormat}
                userId={currentUser?.id}
              />
            )}

            {activeTab === 'thanks' && (
              <ThanksView
                onNavigateOverview={() => navigateTab('overview')}
                onNavigateGoals={() => navigateTab('goals')}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                settings={settings}
                goals={goals}
                folioMappings={folioMappings}
                currentUser={currentUser}
                onUpdateSettings={handleUpdateSettings}
                onRefresh={fetchAll}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile "More" Drawer (Thumb-friendly access to remaining pages) */}
      {mobileMoreOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-[var(--ink)]/70">
          <div
            className="flex-1"
            onClick={() => setMobileMoreOpen(false)}
            aria-hidden="true"
          />
          <div className="on-ink bg-[var(--ink)] text-[var(--paper)] border-t-[3px] border-[var(--lime)] p-4 pb-safe space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--paper)]/25">
              <span className="font-mono text-xs uppercase tracking-wider text-[var(--lime)]">
                ALL SECTIONS &amp; TOOLS
              </span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {MOBILE_MORE_TABS.map((tabId) => {
                const item = NAV_ITEMS.find((n) => n.id === tabId)!;
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`min-h-[52px] px-3.5 flex items-center gap-2.5 border-2 font-mono text-xs font-extrabold uppercase text-left transition-colors ${
                      active
                        ? 'bg-[var(--lime)] text-[var(--ink)] border-[var(--lime)]'
                        : 'border-[var(--paper)]/40 text-[var(--paper)] hover:border-[var(--lime)]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="pt-2 border-t border-[var(--paper)]/25 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-xs font-bold text-[var(--paper)] truncate">
                  {currentUser?.name || 'Signed In'}
                </p>
                {currentUser?.email && (
                  <p className="font-mono text-[10px] text-[var(--paper)]/70 truncate">
                    {currentUser.email}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="min-h-[44px] px-3.5 inline-flex items-center gap-2 border-2 border-[var(--vermilion)] text-[var(--vermilion)] hover:bg-[var(--vermilion)] hover:text-[var(--paper)] font-mono text-xs font-bold uppercase whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                {loggingOut ? 'Signing Out' : 'Sign Out'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar on Ink (5 compact thumb tabs) */}
      <nav
        aria-label="Mobile navigation"
        className="on-ink md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--ink)] text-[var(--paper)] border-t-[3px] border-[var(--ink)] pb-safe"
      >
        <div className="grid grid-cols-5 h-13 items-stretch">
          {MOBILE_PRIMARY_TABS.map((tabId) => {
            const item = NAV_ITEMS.find((n) => n.id === tabId)!;
            const Icon = item.icon;
            const active = activeTab === item.id && !mobileMoreOpen;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[40px] flex flex-col items-center justify-center gap-0.5 border-t-[3px] transition-colors ${
                  active
                    ? 'text-[var(--lime)] border-[var(--lime)]'
                    : 'text-[var(--paper)] border-transparent'
                }`}
              >
                <Icon className="w-[17px] h-[17px]" />
                <span className="font-mono text-[9.5px] uppercase tracking-wide leading-none">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            aria-expanded={mobileMoreOpen}
            className={`min-h-[40px] flex flex-col items-center justify-center gap-0.5 border-t-[3px] transition-colors ${
              mobileMoreOpen || MOBILE_MORE_TABS.includes(activeTab)
                ? 'text-[var(--lime)] border-[var(--lime)]'
                : 'text-[var(--paper)] border-transparent'
            }`}
          >
            <Menu className="w-[17px] h-[17px]" />
            <span className="font-mono text-[9.5px] uppercase tracking-wide leading-none">
              More
            </span>
          </button>
        </div>
      </nav>

      {/* Guided 7-Step Add Goal Wizard Modal */}
      <AddGoalWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={handleGoalCreated}
        currencyFormat={currencyFormat}
      />

      {/* Goal-Level Lump Sum Investment Modal (Stored identically to CAMS Import) */}
      <AddLumpSumModal
        open={Boolean(lumpSumGoalId)}
        initialGoalId={lumpSumGoalId}
        goals={goals}
        goalSummaries={dashboard?.goalSummaries ?? []}
        investments={investments}
        existingHoldings={dashboard?.holdings ?? []}
        currencyFormat={currencyFormat}
        onClose={() => setLumpSumGoalId(null)}
        onImported={fetchAll}
      />
    </div>
  );
}
