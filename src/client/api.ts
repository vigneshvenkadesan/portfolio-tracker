import {
  CAMS_PDF_TIMEOUT_MS,
  CAMS_TEXT_TIMEOUT_MS,
  combineAbortSignals,
  DEFAULT_REQUEST_TIMEOUT_MS,
} from '../shared/loadingHelpers.ts';
import type {
  AuthUser,
  CamsExtractionResponse,
  CamsImportResult,
  CamsReconciliationStatus,
  DashboardSummary,
  FolioGoalMappingDoc,
  GoalDoc,
  GoalProjectionResult,
  HoldingDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipModificationImpact,
  SipModificationSimulationInput,
  SipRunResult,
  SipScheduleDoc,
  TransactionExecutionStatus,
  UserSettingsDoc,
} from '../shared/types.ts';

interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

async function request<T>(url: string, options?: ApiRequestOptions): Promise<T> {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal: callerSignal, ...fetchOpts } =
    options ?? {};
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  const { signal, cleanup } = combineAbortSignals(callerSignal, timeoutSignal);

  try {
    const res = await fetch(url, {
      cache: 'no-store',
      ...fetchOpts,
      signal,
      headers: {
        ...(fetchOpts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(fetchOpts.headers ?? {}),
      },
    });
    if (!res.ok) {
      if (
        res.status === 401 &&
        typeof window !== 'undefined' &&
        !url.startsWith('/api/auth/') &&
        !['/login', '/register', '/forgot-password', '/reset-password'].includes(
          window.location.pathname
        )
      ) {
        const next = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.replace(`/login?next=${next}`);
      }
      let message = `Request failed (${res.status})`;
      try {
        const errBody = await res.json();
        if (errBody?.error) message = String(errBody.error);
      } catch {
        // ignore json parse failure
      }
      throw new Error(message);
    }
    return (await res.json()) as T;
  } finally {
    cleanup();
  }
}

export interface SettingsResponse extends UserSettingsDoc {
  storageMode: 'mongodb' | 'local';
  geminiConfigured: boolean;
}

export const api = {
  getMe: () => request<{ user: AuthUser }>('/api/auth/me'),
  getAuthProviders: () => request<{ google: boolean; password: boolean }>('/api/auth/providers'),
  register: (payload: { name: string; email: string; password: string }) =>
    request<{ user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    request<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ loggedOut: boolean }>('/api/auth/logout', { method: 'POST' }),
  deleteAccount: () => request<{ deleted: boolean }>('/api/auth/delete-account', { method: 'DELETE' }),
  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string; devResetUrl?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (payload: { token: string; newPassword: string }) =>
    request<{ ok: boolean; message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDashboard: (signal?: AbortSignal) => request<DashboardSummary>('/api/dashboard', { signal }),

  listGoals: () => request<GoalDoc[]>('/api/goals'),
  createGoal: (payload: Partial<GoalDoc>) =>
    request<GoalDoc>('/api/goals', { method: 'POST', body: JSON.stringify(payload) }),
  updateGoal: (id: string, payload: Partial<GoalDoc>) =>
    request<GoalDoc>(`/api/goals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteGoal: (id: string) =>
    request<{ deleted: boolean }>(`/api/goals/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getGoalProjection: (id: string) =>
    request<GoalProjectionResult>(`/api/goals/${encodeURIComponent(id)}/projection`),
  modifyGoalSip: (id: string, payload: SipModificationSimulationInput) =>
    request<{ goal: GoalDoc; impact: SipModificationImpact }>(
      `/api/goals/${encodeURIComponent(id)}/sip-modify`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  listInvestments: (goalId?: string) =>
    request<InvestmentDoc[]>(
      goalId ? `/api/investments?goalId=${encodeURIComponent(goalId)}` : '/api/investments'
    ),
  createInvestment: (payload: Omit<InvestmentDoc, '_id'>) =>
    request<InvestmentDoc>('/api/investments', { method: 'POST', body: JSON.stringify(payload) }),
  updateInvestment: (id: string, payload: Partial<InvestmentDoc>) =>
    request<InvestmentDoc>(`/api/investments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateInvestmentStatus: (
    id: string,
    payload: {
      status: TransactionExecutionStatus;
      amount?: number;
      nav?: number;
      units?: number;
      date?: string;
      note?: string;
    }
  ) =>
    request<InvestmentDoc>(`/api/investments/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteInvestment: (id: string) =>
    request<{ deleted: boolean }>(`/api/investments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listSipSchedules: () => request<SipScheduleDoc[]>('/api/sip-schedules'),
  createSipSchedule: (payload: Partial<SipScheduleDoc>) =>
    request<SipScheduleDoc>('/api/sip-schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSipSchedule: (id: string, payload: Partial<SipScheduleDoc>) =>
    request<SipScheduleDoc>(`/api/sip-schedules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  skipNextSipInstallment: (id: string) =>
    request<{ schedule: SipScheduleDoc; skippedDate: string }>(
      `/api/sip-schedules/${encodeURIComponent(id)}/skip-next`,
      { method: 'POST' }
    ),
  deleteSipSchedule: (id: string) =>
    request<{ deleted: boolean }>(`/api/sip-schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  runDueSipSchedules: (asOfDate?: string) =>
    request<SipRunResult>('/api/sip-schedules/run', {
      method: 'POST',
      body: JSON.stringify(asOfDate ? { asOfDate } : {}),
    }),

  listRedemptions: (goalId?: string) =>
    request<RedemptionDoc[]>(
      goalId ? `/api/redemptions?goalId=${encodeURIComponent(goalId)}` : '/api/redemptions'
    ),
  createRedemption: (payload: Omit<RedemptionDoc, '_id'>) =>
    request<RedemptionDoc>('/api/redemptions', { method: 'POST', body: JSON.stringify(payload) }),
  updateRedemption: (id: string, payload: Partial<RedemptionDoc>) =>
    request<RedemptionDoc>(`/api/redemptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRedemption: (id: string) =>
    request<{ deleted: boolean }>(`/api/redemptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  upsertHolding: (payload: Partial<HoldingDoc>) =>
    request<HoldingDoc>('/api/holdings', { method: 'PUT', body: JSON.stringify(payload) }),
  deleteHolding: (payload: { goalId: string; schemeName: string; folioNumber: string }) =>
    request<{ deletedInvestments: number; deletedRedemptions: number; deletedHoldings: number }>(
      '/api/holdings',
      { method: 'DELETE', body: JSON.stringify(payload) }
    ),

  listFolioMappings: () => request<FolioGoalMappingDoc[]>('/api/folio-mappings'),
  upsertFolioMapping: (payload: Omit<FolioGoalMappingDoc, '_id'>) =>
    request<FolioGoalMappingDoc>('/api/folio-mappings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteFolioMapping: (id: string) =>
    request<{ deleted: boolean }>(`/api/folio-mappings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listSnapshots: () => request<PortfolioSnapshotDoc[]>('/api/snapshots'),
  createSnapshot: (payload: {
    year: number;
    label: string;
    benchmarkReturnPercent: number;
    notes: string;
  }) =>
    request<PortfolioSnapshotDoc>('/api/snapshots', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteSnapshot: (id: string) =>
    request<{ deleted: boolean }>(`/api/snapshots/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getSettings: () => request<SettingsResponse>('/api/settings'),
  updateSettings: (payload: Partial<UserSettingsDoc>) =>
    request<SettingsResponse>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getCamsSample: () => request<{ sampleText: string }>('/api/cams/sample'),
  extractCamsPdf: (formData: FormData, signal?: AbortSignal) =>
    request<CamsExtractionResponse>('/api/cams/extract', {
      method: 'POST',
      body: formData,
      timeoutMs: CAMS_PDF_TIMEOUT_MS,
      signal,
    }),
  extractCamsText: (statementText: string, model: string, signal?: AbortSignal) =>
    request<CamsExtractionResponse>('/api/cams/extract', {
      method: 'POST',
      body: JSON.stringify({ statementText, model }),
      timeoutMs: CAMS_TEXT_TIMEOUT_MS,
      signal,
    }),
  importCamsRows: (payload: {
    rows: Array<{
      date: string;
      goalId: string;
      fundHouse: string;
      fundType: string;
      category: string;
      schemeName: string;
      folioNumber: string;
      isin: string;
      transactionType: string;
      targetCollection: 'investments' | 'redemptions';
      amount: number;
      units: number;
      nav: number;
      description: string;
      externalRef?: string;
      reconciliationStatus?: CamsReconciliationStatus;
      matchedSipScheduleId?: string;
      reconciledMonth?: string;
      rawDescription?: string;
    }>;
    portfolios?: Array<{
      goalId: string;
      fundHouse: string;
      fundType: string;
      category: string;
      schemeName: string;
      folioNumber: string;
      isin: string;
      latestNav: number;
      closingUnits: number;
      marketValue: number;
    }>;
    rememberMappings: boolean;
  }) =>
    request<CamsImportResult>('/api/cams/import', { method: 'POST', body: JSON.stringify(payload) }),

  resetSeedData: () => request<{ reset: boolean }>('/api/admin/reset-seed', { method: 'POST' }),
};
