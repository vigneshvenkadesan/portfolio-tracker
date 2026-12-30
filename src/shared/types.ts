export type GoalType =
  | 'RETIREMENT'
  | 'EDUCATION'
  | 'HOME'
  | 'EMERGENCY'
  | 'INSURANCE'
  | 'CUSTOM';

export type FundingStrategy =
  | 'FULL_FUNDING'
  | 'DOWN_PAYMENT'
  | 'PARTIAL_FUNDING'
  | 'ALREADY_FUNDED'
  | 'HYBRID_FUNDING';

export type GoalLifecycleStatus = 'ACTIVE' | 'PAUSED' | 'COMPLETED';

export type EmergencyTopUpMode = 'STANDARD_SIP' | 'AUTO_INFLATION_SIP' | 'ANNUAL_LUMP_SUM';

export type FundType = 'EQUITY' | 'DEBT' | 'LIQUID' | 'FD' | 'RD' | 'EPF' | 'PPF';

export const ALL_FUND_TYPES: FundType[] = ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'];

export type InvestmentTransactionType =
  | 'SIP'
  | 'PURCHASE'
  | 'SWITCH_IN'
  | 'OPENING_BALANCE';

export type RedemptionTransactionType = 'REDEMPTION' | 'SWITCH_OUT';

export type CamsTransactionType =
  | 'SIP'
  | 'PURCHASE'
  | 'SWITCH_IN'
  | 'SWITCH_OUT'
  | 'REDEMPTION'
  | 'DIVIDEND'
  | 'STAMP_DUTY';

export type DataSource = 'MANUAL' | 'CAMS_AI' | 'SIP_SCHEDULER';

export type TransactionExecutionStatus = 'EXECUTED' | 'PENDING' | 'SKIPPED' | 'MISSED';

export type HoldingStatus = 'ACTIVE' | 'REDEEMED';

export type CurrencyFormat = 'COMPACT' | 'FULL';
export type AuthProviderType = 'credentials' | 'google';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  providers: AuthProviderType[];
  image: string | null;
  role: 'admin' | 'user';
  createdAt: string;
  updatedAt: string;
}

export type SipFrequency = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export type SipScheduleStatus = 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';

export type SipStrategyChoice = 'MAINTAIN_DATE' | 'EXTEND_DATE' | 'ADJUST_TARGET' | 'CUSTOM';

export type PlanVersionStatus =
  | 'ORIGINAL'
  | 'REVISED'
  | 'PAUSED'
  | 'RESUMED'
  | 'SKIPPED_MONTH';

export interface StepUpTier {
  fromYear: number;
  toYear: number;
  stepUpPercent: number;
}

export interface GlidePathEntry {
  year: number;
  age?: number;
  equityPercent: number;
  debtPercent: number;
  equityReturnPercent: number;
  debtReturnPercent: number;
  plannedMonthlySipOverride?: number | null;
  actualMonthlySipOverride?: number | null;
  actualInvestedEquity?: number | null;
  actualInvestedDebt?: number | null;
  actualEquityBenchmarkPercent?: number | null;
  actualDebtBenchmarkPercent?: number | null;
  fundReturnOverrides?: Record<string, number> | null;
}

export interface AllocationBlock {
  fromYear: number;
  toYear: number;
  equityPercent: number;
  equityReturnPercent: number;
  debtReturnPercent: number;
}

export interface OriginalGoalPlanSnapshot {
  initialMonthlySip: number;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  durationMonths?: number;
  targetYear: number;
  baseTargetNeed: number;
  stepUpSchedule: StepUpTier[];
  glidePath: GlidePathEntry[];
  projectedCorpusAtTarget: number;
  requiredCorpusAtTarget: number;
  capturedAt: string;
}

export interface GoalSipControl {
  status: 'ACTIVE' | 'PAUSED';
  currentMonthlySip: number;
  sipDayOfMonth: number; // 1..28
  effectiveFromDate?: string; // YYYY-MM-DD
  pausedFrom?: string | null; // YYYY-MM-DD
  pausedUntil?: string | null; // YYYY-MM-DD
  skippedMonths: string[]; // YYYY-MM[]
}

export interface PlanVersionEntry {
  versionId: string;
  financialYear: string; // e.g. FY 2026-27
  status: PlanVersionStatus;
  previousMonthlySip: number;
  newMonthlySip: number;
  modificationDate: string; // ISO
  effectiveDate: string; // YYYY-MM-DD
  reason?: string;
  strategyChosen?: SipStrategyChoice;
  previousProjectedCorpus: number;
  revisedProjectedCorpus: number;
  previousTargetYear: number;
  revisedTargetYear: number;
  previousTargetCorpus: number;
  revisedTargetCorpus: number;
}

export interface GoalDoc {
  _id: string;
  ownerId?: string;
  name: string;
  type: GoalType;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  durationMonths?: number;
  durationYears?: number;
  startYear: number;
  targetYear: number;
  currentAge?: number;
  retirementAge?: number;
  lifeExpectancy?: number;
  startingCorpus: number;
  startingEquityCorpus?: number;
  startingDebtCorpus?: number;
  initialMonthlySip: number;
  baseTargetNeed: number;
  inflationRate: number;
  postRetirementInflationRate?: number;
  payoutDurationYears?: number; // 1 = one-time spend, 2-4+ = multi-year spend (e.g., 4-yr college)
  emergencyTopUpMode?: EmergencyTopUpMode;
  isCompletedSavings?: boolean;
  fundingStrategy?: FundingStrategy;
  totalEstimatedCost?: number;
  requiredFundingPercent?: number;
  externalFundingAmount?: number;
  fundingSources?: string[];
  lifecycleStatus?: GoalLifecycleStatus;
  stepUpSchedule: StepUpTier[];
  equityReturnAssumption: number;
  debtReturnAssumption: number;
  rebalanceDriftThreshold: number;
  glidePath: GlidePathEntry[];
  originalPlan?: OriginalGoalPlanSnapshot | null;
  sipControl?: GoalSipControl | null;
  planVersions?: PlanVersionEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface TransactionAuditEntry {
  timestamp: string;
  action: string;
  note?: string;
}

export interface InvestmentDoc {
  _id: string;
  ownerId?: string;
  date: string; // YYYY-MM-DD
  goalId: string;
  fundHouse: string;
  fundType: FundType;
  category: string;
  schemeName: string;
  folioNumber: string;
  isin: string;
  transactionType: InvestmentTransactionType;
  amount: number;
  units: number;
  nav: number;
  accountHolder: string;
  notes: string;
  source: DataSource;
  executionStatus?: TransactionExecutionStatus; // defaults to 'EXECUTED' for backward compatibility
  sipScheduleId?: string;
  scheduledDate?: string; // YYYY-MM-DD (idempotency key component with sipScheduleId)
  portfolioName?: string;
  auditTrail?: TransactionAuditEntry[];
  importBatchId?: string;
  externalRef?: string;
  reconciliationStatus?: CamsReconciliationStatus;
  reconciledMonth?: string; // YYYY-MM
  rawDescription?: string;
}

export interface RedemptionDoc {
  _id: string;
  ownerId?: string;
  date: string; // YYYY-MM-DD
  goalId: string;
  fundHouse: string;
  fundType: FundType;
  category: string;
  schemeName: string;
  folioNumber: string;
  isin: string;
  transactionType: RedemptionTransactionType;
  amount: number;
  units: number;
  nav: number;
  realizedGains: number;
  reason: string;
  source: DataSource;
  importBatchId?: string;
}

export interface HoldingDoc {
  _id: string;
  ownerId?: string;
  goalId: string;
  fundHouse: string;
  fundType: FundType;
  category: string;
  schemeName: string;
  folioNumber: string;
  isin: string;
  currentNav: number;
  currentValueOverride?: number | null;
  status: HoldingStatus;
  notes: string;
  updatedAt: string;
}

export interface FolioGoalMappingDoc {
  _id: string;
  ownerId?: string;
  folioNumber: string;
  isin: string;
  schemeName: string;
  defaultGoalId: string;
  accountHolder: string;
}

export interface SipScheduleDoc {
  _id: string;
  ownerId: string;
  goalId: string;
  portfolioName: string;
  fundHouse: string;
  schemeName: string;
  folioNumber: string;
  assetAllocation: 'EQUITY' | 'DEBT';
  fundType: FundType;
  amount: number;
  dayOfMonth: number; // 1..28
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD optional
  frequency: SipFrequency;
  status: SipScheduleStatus;
  skippedDates: string[]; // YYYY-MM-DD[]
  pausedAt?: string | null;
  lastGeneratedDate?: string | null;
  isGoalTimelineLinked?: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpcomingSipOccurrence {
  scheduleId: string;
  goalId: string;
  goalName: string;
  portfolioName: string;
  schemeName: string;
  assetAllocation: 'EQUITY' | 'DEBT';
  amount: number;
  date: string; // YYYY-MM-DD
  frequency: SipFrequency;
  status: 'UPCOMING' | 'PENDING' | 'EXECUTED' | 'SKIPPED' | 'MISSED';
  investmentId?: string;
}

export interface SipRunResult {
  asOfDate: string;
  generatedCount: number;
  completedSchedulesCount: number;
  generatedEntries: InvestmentDoc[];
}

export interface SipModificationSimulationInput {
  newMonthlySip: number;
  effectiveDate: string; // YYYY-MM-DD
  action: 'MODIFY' | 'PAUSE' | 'RESUME' | 'SKIP_MONTHS';
  applyForwardYears?: boolean; // default true
  sipDayOfMonth?: number;
  pausedUntil?: string | null;
  skippedMonths?: string[];
  reason?: string;
  strategyChosen?: SipStrategyChoice;
  customTargetYear?: number;
  customBaseTargetNeed?: number;
}

export interface SipModificationImpact {
  effectiveYear: number;
  financialYear: string;
  previousMonthlySip: number;
  proposedMonthlySip: number;
  remainingInvestmentRequired: number;
  revisedMonthlySipRequired: number;
  projectedCorpusAtMaturity: number;
  originalProjectedCorpusAtMaturity: number;
  requiredTargetCorpus: number;
  expectedShortfallOrSurplus: number; // negative = shortfall, positive = surplus
  hasShortfall: boolean;
  requiredStepUpPercent: number;
  currentGlideEquityPercent: number;
  currentGlideDebtPercent: number;
  revisedEquityMonthlySip: number;
  revisedDebtMonthlySip: number;
  estimatedGoalAchievementYear: number;
  timelineDelayYears: number;
  outcomes: {
    maintainGoalDate: {
      requiredFutureMonthlySip: number;
      additionalMonthlySip: number;
      requiredStepUpPercent: number;
      projectedCorpus: number;
      targetYear: number;
    };
    extendGoalDate: {
      newTargetYear: number;
      extensionYears: number;
      monthlySip: number;
      projectedCorpusAtNewDate: number;
      requiredCorpusAtNewDate: number;
    };
    adjustGoalTarget: {
      revisedBaseTargetNeed: number;
      revisedInflatedTarget: number;
      targetReductionPercent: number;
      monthlySip: number;
      targetYear: number;
    };
  };
  comparisonSeries: Array<{
    year: number;
    originalCorpus: number;
    revisedCorpus: number;
    originalMonthlySip: number;
    revisedMonthlySip: number;
    targetEquityPercent: number;
  }>;
  revisedProjection: GoalProjectionResult;
  originalProjection: GoalProjectionResult;
}

export interface SnapshotHoldingEntry {
  goalId: string;
  goalName: string;
  schemeName: string;
  fundType: FundType;
  existingInvested: number;
  currentYearInvested: number;
  currentValue: number;
  gains: number;
  benchmarkReturnPercent: number;
}

export interface PortfolioSnapshotDoc {
  _id: string;
  ownerId?: string;
  year: number;
  label: string;
  snapshotDate: string;
  existingCorpus: number;
  currentYearInvestment: number;
  currentValue: number;
  gains: number;
  gainPercent: number;
  benchmarkReturnPercent: number;
  targetCorpus: number;
  goalFundingRatio: number;
  notes: string;
  holdings: SnapshotHoldingEntry[];
}

export interface UserSettingsDoc {
  _id: string;
  ownerId?: string;
  currencyFormat: CurrencyFormat;
  defaultDriftThreshold: number;
  preferredModel: string;
  theme: 'light' | 'dark';
  updatedAt: string;
}

// Computed domain types

export interface ComputedHolding {
  key: string;
  holdingId?: string;
  goalId: string;
  goalName: string;
  goalType: GoalType;
  fundHouse: string;
  fundType: FundType;
  assetClass: 'EQUITY' | 'DEBT';
  category: string;
  schemeName: string;
  folioNumber: string;
  isin: string;
  status: HoldingStatus;
  totalInvestedRaw: number;
  netInvested: number; // Remaining FIFO principal (>= 0)
  totalRedeemedAmount: number;
  remainingUnits: number;
  averageCostNav: number;
  currentNav: number;
  currentValue: number;
  realizedGains: number;
  unrealizedGains: number;
  totalGains: number;
  returnPercent: number;
  notes: string;
}

export interface GoalHealthSummary {
  goalId: string;
  goalName: string;
  goalType: GoalType;
  startDate?: string;
  endDate?: string;
  durationMonths?: number;
  investmentMonths?: number;
  targetYear: number;
  netInvested: number;
  currentValue: number;
  equityValue: number;
  debtValue: number;
  actualEquityPercent: number;
  targetEquityPercent: number;
  driftPercent: number;
  driftAlert: boolean;
  realizedGains: number;
  unrealizedGains: number;
  returnPercent: number;
  minimumCorpusRequiredToday: number;
  fundingRatio: number;
  plannedMonthlySip: number;
  actualMonthlySip: number;
}

export interface DashboardSummary {
  storageMode: 'mongodb' | 'local';
  totalNetInvested: number;
  totalCurrentValue: number;
  totalRealizedGains: number;
  totalUnrealizedGains: number;
  totalGains: number;
  overallReturnPercent: number;
  overallFundingRatio: number;
  equityValue: number;
  debtValue: number;
  equityPercent: number;
  debtPercent: number;
  goalsCount: number;
  driftAlertCount: number;
  pendingScheduledSipCount?: number;
  activeMonthlySipCommitments?: number;
  goalSummaries: GoalHealthSummary[];
  fundHouseExposure: Array<{
    fundHouse: string;
    currentValue: number;
    netInvested: number;
    sharePercent: number;
  }>;
  holdings: ComputedHolding[];
}

export interface GoalTimelinePeriod {
  yearIndex: number;
  year: number;
  periodLabel: string;
  periodStartDate: string; // YYYY-MM-DD
  periodEndDate: string; // YYYY-MM-DD
  monthsCount: number;
  rebalanceDate: string | null;
  phase: 'ACCUMULATION' | 'DRAWDOWN';
}

export interface GoalTimelineSummary {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  durationMonths: number;
  durationYears: number;
  durationLabel: string;
  investmentMonths: number;
  firstSipDate: string; // YYYY-MM-DD
  sipEndDate?: string; // Last date of SIP inflow (extends through spend window for Education)
  totalSipMonths?: number; // Total active SIP months (accumulation + continuing spend-phase SIPs)
  rebalanceDates: string[]; // YYYY-MM-DD[]
  periods: GoalTimelinePeriod[];
  drawdownPeriods: GoalTimelinePeriod[];
  isTimelineAnchored: boolean;
}

export interface GoalMonthlyScheduleEntry {
  monthIndex: number; // 1..N
  date: string; // YYYY-MM-DD
  goalYearIndex: number; // 1..Y
  year: number;
  plannedMonthlySip: number;
  targetEquityPercent: number;
  targetDebtPercent: number;
  equitySipAmount: number;
  debtSipAmount: number;
  isRebalanceBoundary: boolean;
  isSkipped: boolean;
  isPaused: boolean;
}

export interface GoalProjectionRow {
  year: number;
  yearIndex: number;
  periodStartDate?: string;
  periodEndDate?: string;
  periodLabel?: string;
  monthsInPeriod?: number;
  rebalanceDate?: string | null;
  age?: number;
  phase: 'ACCUMULATION' | 'DRAWDOWN';
  stepUpPercent: number;
  minMonthlySipRequired: number;
  minYearlySipRequired: number;
  plannedMonthlySip: number;
  plannedYearlySip: number;
  actualMonthlySip: number;
  actualYearlySip: number;
  lumpSumAdded?: number;
  preStartLumpSumAdded?: number;
  inflationTopUpNeeded?: number;
  monthlyInflationTopUpSip?: number;
  inflatedTargetNeed: number;
  targetEquityPercent: number;
  targetDebtPercent: number;
  equityReturnPercent: number;
  debtReturnPercent: number;
  blendedReturnPercent: number;
  openingCorpus: number;
  expectedTotalCorpus: number;
  projectedCorpus: number;
  actualOrAnchoredCorpus: number;
  minimumCorpusRequired: number;
  goalFundingRatio: number;
  expectedEquityCorpus: number;
  expectedDebtCorpus: number;
  investedTotalCorpus: number | null;
  investedEquityCorpus: number | null;
  investedDebtCorpus: number | null;
  investedEquityPercent: number | null;
  investedDebtPercent: number | null;
  totalCorpusDiff: number | null;
  equityCorpusDiff: number | null;
  debtCorpusDiff: number | null;
  targetEquityMonthlySip: number;
  targetDebtMonthlySip: number;
  skippedMonthsCount?: number;
  isPausedYear?: boolean;
  hasPlannedSipOverride?: boolean;
  isDepleted: boolean;
  isCurrentYear: boolean;
}

export interface CurrentRebalancingStatus {
  year: number;
  actualCorpus: number;
  actualEquityValue: number;
  actualDebtValue: number;
  actualEquityPercent: number;
  actualDebtPercent: number;
  targetEquityPercent: number;
  targetDebtPercent: number;
  targetEquityValue: number;
  targetDebtValue: number;
  equityDiffValue: number; // actual - target (+ means overweight equity)
  debtDiffValue: number;
  driftPercent: number; // abs(actualEquity% - targetEquity%)
  driftThreshold: number;
  driftAlert: boolean;
  actionSummary: string;
  plannedMonthlySip: number;
  standardEquityMonthlySip: number;
  standardDebtMonthlySip: number;
  rebalancingEquityMonthlySip: number;
  rebalancingDebtMonthlySip: number;
  inflowAdvice: string;
}

export interface GoalProjectionResult {
  goal: GoalDoc;
  timeline?: GoalTimelineSummary;
  rows: GoalProjectionRow[];
  minStartingMonthlySipRequired: number;
  requiredRetirementCorpus: number;
  projectedCorpusAtTarget: number;
  inflatedTargetAtGoalYear: number;
  firstYearRetirementExpense: number;
  postRetirementRealReturn: number;
  existingCorpusFutureValue: number;
  netCorpusGap: number;
  payoutDurationYears: number;
  sipContinuesDuringDrawdown?: boolean;
  plannedDrawdownSipTotal?: number;
  drawdownSipPresentValueAtTarget?: number;
  requiredCorpusAtAccumEnd?: number;
  currentFundingRatio: number;
  depletionYear: number | null;
  rebalancing: CurrentRebalancingStatus;
  emergencyStatus?: {
    isGoalAmountReached: boolean;
    mode: EmergencyTopUpMode;
    currentOrStartingCorpus: number;
    targetToday: number;
    inflationRatePercent: number;
    expectedReturnPercent: number;
    returnCoversInflation: boolean;
    annualInflationTopUp: number;
    monthlyInflationTopUpSip: number;
  };
}

export interface ExtractedCamsPortfolio {
  portfolioKey: string;
  fundHouse: string;
  schemeName: string;
  folioNumber: string;
  isin: string;
  fundType: FundType;
  category: string;
  closingUnits: number;
  latestNav: number;
  valuationDate: string | null;
  costValue: number;
  marketValue: number;
  hasAmount: boolean;
  inflowsCount: number;
  inflowsAmount: number;
  outflowsCount: number;
  outflowsAmount: number;
  newTransactionsCount: number;
  duplicatesCount: number;
  assignedGoalId: string;
  mappingSource: 'FOLIO_MAP' | 'UNASSIGNED';
  selected: boolean;
}

export interface CamsImportPortfolioValuation {
  goalId: string;
  fundHouse: string;
  fundType: FundType;
  category: string;
  schemeName: string;
  folioNumber: string;
  isin: string;
  latestNav: number;
  closingUnits: number;
  marketValue: number;
}

export interface ExtractedCamsRow {
  tempId: string;
  portfolioKey: string;
  date: string;
  folioNumber: string;
  isin: string;
  fundHouse: string;
  schemeName: string;
  fundType: FundType;
  category: string;
  transactionType: CamsTransactionType;
  targetCollection: 'investments' | 'redemptions' | 'ignore';
  amount: number;
  units: number;
  nav: number;
  description: string;
  suggestedGoalId: string;
  goalMappingSource: 'FOLIO_MAP' | 'SCHEME_MATCH' | 'UNASSIGNED' | 'DEFAULT';
  isDuplicate: boolean;
  duplicateReason?: string;
  selected: boolean;
  externalRef?: string;
  reconciliationStatus?: CamsReconciliationStatus;
  matchedSipScheduleId?: string;
  matchedSipScheduleName?: string;
  reconciledMonth?: string;
}

export type CamsReconciliationStatus =
  | 'FULL_SIP'
  | 'PARTIAL_SIP'
  | 'OVER_FULFILLED'
  | 'ADDITIONAL_INVESTMENT'
  | 'UNMATCHED_SIP'
  | 'DUPLICATE'
  | 'OUTFLOW'
  | 'IGNORED';

export interface CamsScheduleMonthReconciliation {
  key: string; // `${sipScheduleId}::${month}`
  sipScheduleId: string;
  goalId: string;
  goalName: string;
  schemeName: string;
  folioNumber: string;
  month: string; // YYYY-MM
  plannedAmount: number;
  alreadyExecutedAmount: number;
  incomingSipAmount: number;
  totalActualAmount: number;
  remainingAmount: number;
  status: 'FULFILLED' | 'PARTIAL' | 'MISSED' | 'OVER_FULFILLED';
  matchedRowCount: number;
  pendingInvestmentIds: string[];
}

export interface CamsRowReconciliationMatch {
  tempId: string;
  isSip: boolean;
  reconciliationStatus: CamsReconciliationStatus;
  matchedSipScheduleId: string | null;
  matchedSipScheduleName: string | null;
  matchedGoalId: string | null;
  plannedAmountForMonth: number | null;
  remainingAmountForMonth: number | null;
  matchReason: string;
  reconciledMonth: string | null;
}

export interface CamsReconciliationSummary {
  totalDetected: number;
  totalSipInvestments: number;
  totalSipAmount: number;
  totalAdditionalInvestments: number;
  totalAdditionalAmount: number;
  matchedCount: number;
  unmatchedCount: number;
  duplicateCount: number;
  needsManualMappingCount: number;
  totalPlannedSipForMonths: number;
  totalFulfilledSipAmount: number;
  totalRemainingOutstandingSip: number;
  rowMatches: Record<string, CamsRowReconciliationMatch>;
  scheduleSummaries: CamsScheduleMonthReconciliation[];
}

export interface CamsImportResult {
  importBatchId: string;
  investmentsInserted: number;
  redemptionsInserted: number;
  mappingsUpdated: number;
  skippedDuplicatesCount: number;
  reconciledPendingCount: number;
  insertedSipCount: number;
  insertedAdditionalCount: number;
  totalInvestedAmount: number;
  totalFulfilledSipAmount: number;
  totalRemainingOutstandingSip: number;
  scheduleSummaries: CamsScheduleMonthReconciliation[];
}

export interface GoalSipScheduleBreakdownRow {
  scheduleId: string;
  displayFundName: string;
  portfolioName: string;
  schemeName: string;
  folioNumber: string;
  assetAllocation: 'EQUITY' | 'DEBT';
  fundType: FundType;
  frequency: SipScheduleDoc['frequency'];
  rawAmount: number;
  monthlyEquivalentAmount: number;
  shareOfTotalSipPercent: number;
  suggestedMonthlyAmount: number;
  deltaMonthlyAmount: number;
  status: SipScheduleDoc['status'];
  dayOfMonth: number;
  startDate: string;
  endDate: string | null;
}

export interface GoalFundHoldingBreakdownRow {
  key: string;
  schemeName: string;
  fundHouse: string;
  folioNumber: string;
  category: string;
  assetClass: 'EQUITY' | 'DEBT';
  currentValue: number;
  netInvested: number;
  unrealizedGains: number;
  holdingSharePercent: number;
  monthlySipAmount: number;
  sipSharePercent: number;
}

export interface GoalSipAlignmentAnalysis {
  analysisYear: number;
  rebalanceHorizonMonths: number;
  horizonLabel: string;
  activeScheduleCount: number;
  pausedScheduleCount: number;
  goalPlannedMonthlySip: number;
  scheduledMonthlyTotal: number;
  scheduledEquityMonthly: number;
  scheduledDebtMonthly: number;
  scheduledEquityPercent: number;
  scheduledDebtPercent: number;
  sipVsPlannedGapMonthly: number;
  actualCorpusHeld: number;
  actualEquityHeld: number;
  actualDebtHeld: number;
  actualEquityPercent: number;
  actualDebtPercent: number;
  targetEquityPercent: number;
  targetDebtPercent: number;
  recommendedEquityMonthly: number;
  recommendedDebtMonthly: number;
  recommendedEquityPercent: number;
  recommendedDebtPercent: number;
  equityDeltaMonthly: number;
  debtDeltaMonthly: number;
  projectedYearEndWithCurrentSip: {
    equityPercent: number;
    debtPercent: number;
    driftPercent: number;
  };
  projectedYearEndWithAdjustedSip: {
    equityPercent: number;
    debtPercent: number;
    driftPercent: number;
  };
  alignmentStatus: 'NO_SCHEDULES' | 'ALIGNED' | 'NEEDS_ADJUSTMENT';
  alignmentHeadline: string;
  adjustmentActionSummary: string;
  missingAssetLeg: 'EQUITY' | 'DEBT' | null;
  scheduleRows: GoalSipScheduleBreakdownRow[];
  fundHoldings: GoalFundHoldingBreakdownRow[];
}

export interface GoalPeriodLumpSumDetail {
  date: string;
  schemeName: string;
  fundType: FundType;
  amount: number;
  isPreStart: boolean;
}

export interface GoalPeriodBreakdown {
  totalInflowsByYear: Record<number, number>;
  sipOnlyInflowsByYear: Record<number, number>;
  sipMonthsCountByYear: Record<number, number>;
  lumpSumAddedByYear: Record<number, number>;
  preStartLumpSumByYear: Record<number, number>;
  lumpSumDetailsByYear: Record<number, GoalPeriodLumpSumDetail[]>;
  totalLumpSumAdded: number;
}

export interface CurrentYearActualSipResolution {
  currentYearRowYear: number | null;
  fetchedCurrentYearMonthlySip: number;
  scheduledCurrentYearMonthlySip: number;
  executedSipMonthly: number;
}

export type FundReturnMethod = '1Y_DIETZ' | 'ANNUALIZED_XIRR' | 'FIFO_GAIN' | 'USER_INPUT';
export type FundBenchmarkVerdict = 'BEAT' | 'INLINE' | 'LAGGED' | 'NO_DATA';

export interface GoalCheckFundEvaluation {
  holdingKey: string;
  schemeName: string;
  fundHouse: string;
  folioNumber: string;
  assetClass: 'EQUITY' | 'DEBT';
  fundType: FundType;
  category: string;
  netInvested: number;
  currentValue: number;
  totalGains: number;
  fifoReturnPercent: number;
  computedReturnPercent: number;
  effectiveReturnPercent: number;
  returnMethod: FundReturnMethod;
  benchmarkPercent: number;
  alphaPercent: number;
  verdict: FundBenchmarkVerdict;
  activeSipScheduleId: string | null;
  automatedMonthlySip: number;
  recommendation: string;
}

export interface GoalYearlyCheckResult {
  goalId: string;
  checkYear: number;
  nextYear: number;
  hasNextYearInPlan: boolean;
  nextYearStartDate: string;
  expectedCorpus: number;
  actualCorpus: number;
  corpusDiff: number;
  corpusStatus: 'AHEAD' | 'ON_TRACK' | 'BEHIND';
  plannedMonthlySip: number;
  actualMonthlySip: number;
  sipGapMonthly: number;
  lumpSumAdded: number;
  targetEquityPercent: number;
  targetDebtPercent: number;
  actualEquityValue: number;
  actualDebtValue: number;
  actualEquityPercent: number;
  actualDebtPercent: number;
  driftPercent: number;
  needsRebalance: boolean;
  rebalanceShiftText: string;
  equityBenchmarkPercent: number;
  debtBenchmarkPercent: number;
  fundEvaluations: GoalCheckFundEvaluation[];
  beatCount: number;
  inlineCount: number;
  laggedCount: number;
  nextYearCurrentSip: number;
  nextYearRecommendedSip: number;
  nextYearSipDelta: number;
  nextYearTargetEquityPercent: number;
  nextYearTargetDebtPercent: number;
  nextYearRebalanceEqSip: number;
  nextYearRebalanceDebtSip: number;
  projectedCoverageCurrentPct: number;
  projectedCoverageWithFixPct: number;
  projectedAtTargetWithFix: number;
  targetCorpusAtGoalYear: number;
  overallStatus: 'ON_TRACK' | 'NEEDS_FIX';
  issues: string[];
}

export interface CamsExtractionResponse {
  portfolios: ExtractedCamsPortfolio[];
  rows: ExtractedCamsRow[];
  chunksProcessed: number;
  pagesExtracted: number;
  extractionMethod: 'TEXT' | 'MULTIMODAL_PDF';
  modelUsed: string;
  statementPeriod: string | null;
  summary: {
    totalPortfolios: number;
    portfoliosNeedingGoal: number;
    totalMarketValue: number;
    totalCostValue: number;
    totalRows: number;
    inflowsCount: number;
    inflowsAmount: number;
    outflowsCount: number;
    outflowsAmount: number;
    ignoredCount: number;
    duplicatesCount: number;
    dateFrom: string | null;
    dateTo: string | null;
  };
}
