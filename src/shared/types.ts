export type GoalType =
  | 'RETIREMENT'
  | 'EDUCATION'
  | 'HOME'
  | 'EMERGENCY'
  | 'INSURANCE'
  | 'CUSTOM';

export type FundType = 'EQUITY' | 'DEBT' | 'LIQUID' | 'FD' | 'EPF' | 'PPF';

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

export type DataSource = 'MANUAL' | 'CAMS_AI';

export type HoldingStatus = 'ACTIVE' | 'REDEEMED';

export type CurrencyFormat = 'COMPACT' | 'FULL';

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
  actualMonthlySipOverride?: number | null;
  actualInvestedEquity?: number | null;
  actualInvestedDebt?: number | null;
}

export interface AllocationBlock {
  fromYear: number;
  toYear: number;
  equityPercent: number;
  equityReturnPercent: number;
  debtReturnPercent: number;
}

export interface GoalDoc {
  _id: string;
  name: string;
  type: GoalType;
  startYear: number;
  targetYear: number;
  currentAge?: number;
  retirementAge?: number;
  lifeExpectancy?: number;
  startingCorpus: number;
  initialMonthlySip: number;
  baseTargetNeed: number;
  inflationRate: number;
  postRetirementInflationRate?: number;
  payoutDurationYears?: number; // 1 = one-time spend, 2-4+ = multi-year spend (e.g., 4-yr college)
  stepUpSchedule: StepUpTier[];
  equityReturnAssumption: number;
  debtReturnAssumption: number;
  rebalanceDriftThreshold: number;
  glidePath: GlidePathEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface InvestmentDoc {
  _id: string;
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
  importBatchId?: string;
}

export interface RedemptionDoc {
  _id: string;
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
  folioNumber: string;
  isin: string;
  schemeName: string;
  defaultGoalId: string;
  accountHolder: string;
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
  goalSummaries: GoalHealthSummary[];
  fundHouseExposure: Array<{
    fundHouse: string;
    currentValue: number;
    netInvested: number;
    sharePercent: number;
  }>;
  holdings: ComputedHolding[];
}

export interface GoalProjectionRow {
  year: number;
  yearIndex: number;
  age?: number;
  phase: 'ACCUMULATION' | 'DRAWDOWN';
  stepUpPercent: number;
  minMonthlySipRequired: number;
  minYearlySipRequired: number;
  plannedMonthlySip: number;
  plannedYearlySip: number;
  actualMonthlySip: number;
  actualYearlySip: number;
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
  currentFundingRatio: number;
  depletionYear: number | null;
  rebalancing: CurrentRebalancingStatus;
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
