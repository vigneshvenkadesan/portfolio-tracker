import mongoose, { Schema, type Model } from 'mongoose';
import { ALL_FUND_TYPES } from '../../shared/types.ts';

const StepUpTierSchema = new Schema(
  {
    fromYear: { type: Number, required: true },
    toYear: { type: Number, required: true },
    stepUpPercent: { type: Number, required: true, default: 0 },
  },
  { _id: false }
);

const GlidePathEntrySchema = new Schema(
  {
    year: { type: Number, required: true },
    age: { type: Number },
    equityPercent: { type: Number, required: true, min: 0, max: 100 },
    debtPercent: { type: Number, required: true, min: 0, max: 100 },
    equityReturnPercent: { type: Number, required: true },
    debtReturnPercent: { type: Number, required: true },
    plannedMonthlySipOverride: { type: Number, default: null },
    actualMonthlySipOverride: { type: Number, default: null },
    actualInvestedEquity: { type: Number, default: null },
    actualInvestedDebt: { type: Number, default: null },
    actualEquityBenchmarkPercent: { type: Number, default: null },
    actualDebtBenchmarkPercent: { type: Number, default: null },
    fundReturnOverrides: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false }
);

const OriginalGoalPlanSchema = new Schema(
  {
    initialMonthlySip: { type: Number, required: true },
    targetYear: { type: Number, required: true },
    startDate: { type: String, required: false },
    endDate: { type: String, required: false },
    durationMonths: { type: Number, required: false },
    durationYears: { type: Number, required: false },
    baseTargetNeed: { type: Number, required: true },
    stepUpSchedule: { type: [StepUpTierSchema], default: [] },
    glidePath: { type: [GlidePathEntrySchema], default: [] },
    projectedCorpusAtTarget: { type: Number, default: 0 },
    requiredCorpusAtTarget: { type: Number, default: 0 },
    capturedAt: { type: String, required: true },
  },
  { _id: false }
);

const GoalSipControlSchema = new Schema(
  {
    status: { type: String, enum: ['ACTIVE', 'PAUSED'], default: 'ACTIVE' },
    currentMonthlySip: { type: Number, default: 0 },
    sipDayOfMonth: { type: Number, default: 5, min: 1, max: 28 },
    effectiveFromDate: { type: String },
    pausedFrom: { type: String, default: null },
    pausedUntil: { type: String, default: null },
    skippedMonths: { type: [String], default: [] },
  },
  { _id: false }
);

const PlanVersionEntrySchema = new Schema(
  {
    versionId: { type: String, required: true },
    financialYear: { type: String, required: true },
    status: {
      type: String,
      enum: ['ORIGINAL', 'REVISED', 'PAUSED', 'RESUMED', 'SKIPPED_MONTH'],
      required: true,
    },
    previousMonthlySip: { type: Number, required: true },
    newMonthlySip: { type: Number, required: true },
    modificationDate: { type: String, required: true },
    effectiveDate: { type: String, required: true },
    reason: { type: String, default: '' },
    strategyChosen: {
      type: String,
      enum: ['MAINTAIN_DATE', 'EXTEND_DATE', 'ADJUST_TARGET', 'CUSTOM'],
      default: 'CUSTOM',
    },
    previousProjectedCorpus: { type: Number, default: 0 },
    revisedProjectedCorpus: { type: Number, default: 0 },
    previousTargetYear: { type: Number, default: 0 },
    revisedTargetYear: { type: Number, default: 0 },
    previousTargetCorpus: { type: Number, default: 0 },
    revisedTargetCorpus: { type: Number, default: 0 },
  },
  { _id: false }
);

// 1) goals Collection
const GoalSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ['RETIREMENT', 'EDUCATION', 'HOME', 'EMERGENCY', 'INSURANCE', 'CUSTOM'],
      required: true,
    },
    startYear: { type: Number, required: true },
    targetYear: { type: Number, required: true },
    startDate: { type: String, required: false },
    endDate: { type: String, required: false },
    durationMonths: { type: Number, required: false },
    durationYears: { type: Number, required: false },
    currentAge: { type: Number },
    retirementAge: { type: Number },
    lifeExpectancy: { type: Number },
    startingCorpus: { type: Number, default: 0 },
    startingEquityCorpus: { type: Number, default: 0 },
    startingDebtCorpus: { type: Number, default: 0 },
    initialMonthlySip: { type: Number, default: 0 },
    baseTargetNeed: { type: Number, required: true },
    inflationRate: { type: Number, default: 6 },
    postRetirementInflationRate: { type: Number },
    payoutDurationYears: { type: Number, default: 1, min: 1 },
    emergencyTopUpMode: {
      type: String,
      enum: ['STANDARD_SIP', 'AUTO_INFLATION_SIP', 'ANNUAL_LUMP_SUM'],
      default: 'STANDARD_SIP',
    },
    isCompletedSavings: { type: Boolean, default: false },
    fundingStrategy: {
      type: String,
      enum: ['FULL_FUNDING', 'DOWN_PAYMENT', 'PARTIAL_FUNDING', 'ALREADY_FUNDED', 'HYBRID_FUNDING'],
      default: 'FULL_FUNDING',
    },
    totalEstimatedCost: { type: Number, default: 0 },
    requiredFundingPercent: { type: Number, default: 100 },
    externalFundingAmount: { type: Number, default: 0 },
    fundingSources: { type: [String], default: [] },
    lifecycleStatus: {
      type: String,
      enum: ['ACTIVE', 'PAUSED', 'COMPLETED'],
      default: 'ACTIVE',
    },
    stepUpSchedule: { type: [StepUpTierSchema], default: [] },
    equityReturnAssumption: { type: Number, default: 12 },
    debtReturnAssumption: { type: Number, default: 6.5 },
    rebalanceDriftThreshold: { type: Number, default: 5 },
    glidePath: { type: [GlidePathEntrySchema], default: [] },
    originalPlan: { type: OriginalGoalPlanSchema, default: null },
    sipControl: { type: GoalSipControlSchema, default: null },
    planVersions: { type: [PlanVersionEntrySchema], default: [] },
  },
  { timestamps: true, collection: 'goals' }
);

const TransactionAuditSchema = new Schema(
  {
    timestamp: { type: String, required: true },
    action: { type: String, required: true },
    note: { type: String, default: '' },
  },
  { _id: false }
);

// 2) investments Collection (extended with executionStatus + SIP scheduler idempotency)
const InvestmentSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    date: { type: Date, required: true, index: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    fundHouse: { type: String, required: true, trim: true },
    fundType: {
      type: String,
      enum: ALL_FUND_TYPES,
      required: true,
    },
    category: { type: String, default: 'General', trim: true },
    schemeName: { type: String, required: true, trim: true },
    folioNumber: { type: String, required: true, trim: true },
    isin: { type: String, default: '', trim: true },
    transactionType: {
      type: String,
      enum: ['SIP', 'PURCHASE', 'SWITCH_IN', 'OPENING_BALANCE'],
      default: 'SIP',
    },
    amount: { type: Number, required: true },
    units: { type: Number, default: 0 },
    nav: { type: Number, default: 0 },
    accountHolder: { type: String, default: 'Primary', trim: true },
    notes: { type: String, default: '', trim: true },
    source: {
      type: String,
      enum: ['MANUAL', 'CAMS_AI', 'SIP_SCHEDULER'],
      default: 'MANUAL',
    },
    executionStatus: {
      type: String,
      enum: ['EXECUTED', 'PENDING', 'SKIPPED', 'MISSED'],
      default: 'EXECUTED',
      index: true,
    },
    sipScheduleId: { type: String, default: undefined },
    scheduledDate: { type: String, default: undefined },
    portfolioName: { type: String, default: '' },
    auditTrail: { type: [TransactionAuditSchema], default: [] },
    importBatchId: { type: String, default: '' },
    externalRef: { type: String, default: undefined },
    reconciliationStatus: {
      type: String,
      enum: [
        'FULL_SIP',
        'PARTIAL_SIP',
        'OVER_FULFILLED',
        'ADDITIONAL_INVESTMENT',
        'UNMATCHED_SIP',
        'DUPLICATE',
        'OUTFLOW',
        'IGNORED',
      ],
      default: undefined,
    },
    reconciledMonth: { type: String, default: undefined, index: true },
    rawDescription: { type: String, default: '' },
  },
  { timestamps: true, collection: 'investments' }
);

// Compound index for fast CAMS deduplication
InvestmentSchema.index({ date: 1, folioNumber: 1, schemeName: 1, amount: 1, units: 1 });
// Unique sparse compound index guarantees idempotent scheduled SIP generation (zero duplicates)
InvestmentSchema.index(
  { sipScheduleId: 1, scheduledDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sipScheduleId: { $type: 'string' },
      scheduledDate: { $type: 'string' },
    },
  }
);
// Unique sparse compound index on (ownerId, externalRef) for per-user duplicate-proof CAMS imports
InvestmentSchema.index(
  { ownerId: 1, externalRef: 1 },
  {
    unique: true,
    partialFilterExpression: {
      externalRef: { $type: 'string' },
    },
  }
);

// 3) redemptions Collection
const RedemptionSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    date: { type: Date, required: true, index: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    fundHouse: { type: String, required: true, trim: true },
    fundType: {
      type: String,
      enum: ALL_FUND_TYPES,
      required: true,
    },
    category: { type: String, default: 'General', trim: true },
    schemeName: { type: String, required: true, trim: true },
    folioNumber: { type: String, required: true, trim: true },
    isin: { type: String, default: '', trim: true },
    transactionType: {
      type: String,
      enum: ['REDEMPTION', 'SWITCH_OUT'],
      default: 'REDEMPTION',
    },
    amount: { type: Number, required: true },
    units: { type: Number, default: 0 },
    nav: { type: Number, default: 0 },
    realizedGains: { type: Number, default: 0 },
    reason: { type: String, default: '', trim: true },
    source: { type: String, enum: ['MANUAL', 'CAMS_AI'], default: 'MANUAL' },
    importBatchId: { type: String, default: '' },
  },
  { timestamps: true, collection: 'redemptions' }
);

// Compound index for fast CAMS deduplication
RedemptionSchema.index({ date: 1, folioNumber: 1, schemeName: 1, amount: 1, units: 1 });

// 4) holdings Collection
const HoldingSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    fundHouse: { type: String, required: true, trim: true },
    fundType: {
      type: String,
      enum: ALL_FUND_TYPES,
      required: true,
    },
    category: { type: String, default: 'General', trim: true },
    schemeName: { type: String, required: true, trim: true },
    folioNumber: { type: String, required: true, trim: true },
    isin: { type: String, default: '', trim: true },
    currentNav: { type: Number, default: 0 },
    currentValueOverride: { type: Number, default: null },
    status: { type: String, enum: ['ACTIVE', 'REDEEMED'], default: 'ACTIVE' },
    notes: { type: String, default: '', trim: true },
  },
  { timestamps: true, collection: 'holdings' }
);

HoldingSchema.index({ ownerId: 1, goalId: 1, schemeName: 1, folioNumber: 1 }, { unique: true });

// 5) folioGoalMappings Collection
const FolioGoalMappingSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    folioNumber: { type: String, required: true, trim: true },
    isin: { type: String, default: '', trim: true },
    schemeName: { type: String, required: true, trim: true },
    defaultGoalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true },
    accountHolder: { type: String, default: 'Primary', trim: true },
  },
  { timestamps: true, collection: 'folioGoalMappings' }
);

FolioGoalMappingSchema.index({ ownerId: 1, folioNumber: 1, schemeName: 1 }, { unique: true });

// 6) portfolioSnapshots Collection
const SnapshotHoldingSchema = new Schema(
  {
    goalId: { type: String, required: true },
    goalName: { type: String, required: true },
    schemeName: { type: String, required: true },
    fundType: { type: String, required: true },
    existingInvested: { type: Number, default: 0 },
    currentYearInvested: { type: Number, default: 0 },
    currentValue: { type: Number, default: 0 },
    gains: { type: Number, default: 0 },
    benchmarkReturnPercent: { type: Number, default: 10 },
  },
  { _id: false }
);

const PortfolioSnapshotSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    year: { type: Number, required: true, index: true },
    label: { type: String, required: true },
    snapshotDate: { type: String, required: true },
    existingCorpus: { type: Number, default: 0 },
    currentYearInvestment: { type: Number, default: 0 },
    currentValue: { type: Number, default: 0 },
    gains: { type: Number, default: 0 },
    gainPercent: { type: Number, default: 0 },
    benchmarkReturnPercent: { type: Number, default: 11 },
    targetCorpus: { type: Number, default: 0 },
    goalFundingRatio: { type: Number, default: 0 },
    notes: { type: String, default: '' },
    holdings: { type: [SnapshotHoldingSchema], default: [] },
  },
  { timestamps: true, collection: 'portfolioSnapshots' }
);

// 7) sipSchedules Collection
const SipScheduleSchema = new Schema(
  {
    ownerId: { type: String, required: true, default: 'primary-owner', index: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    portfolioName: { type: String, required: true, trim: true },
    fundHouse: { type: String, default: 'Scheduled Portfolio', trim: true },
    schemeName: { type: String, required: true, trim: true },
    folioNumber: { type: String, default: 'AUTO-SIP', trim: true },
    assetAllocation: { type: String, enum: ['EQUITY', 'DEBT'], default: 'EQUITY' },
    fundType: {
      type: String,
      enum: ALL_FUND_TYPES,
      default: 'EQUITY',
    },
    amount: { type: Number, required: true, min: 0 },
    dayOfMonth: { type: Number, required: true, min: 1, max: 28, default: 5 },
    startDate: { type: String, required: true }, // YYYY-MM-DD
    endDate: { type: String, default: null }, // YYYY-MM-DD optional
    frequency: {
      type: String,
      enum: ['MONTHLY', 'QUARTERLY', 'YEARLY'],
      default: 'MONTHLY',
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'],
      default: 'ACTIVE',
      index: true,
    },
    skippedDates: { type: [String], default: [] },
    pausedAt: { type: String, default: null },
    lastGeneratedDate: { type: String, default: null },
    isGoalTimelineLinked: { type: Boolean, default: false },
    notes: { type: String, default: '', trim: true },
  },
  { timestamps: true, collection: 'sipSchedules' }
);

SipScheduleSchema.index({ ownerId: 1, status: 1 });
SipScheduleSchema.index({ ownerId: 1, goalId: 1 });

// 8) userSettings Collection
const UserSettingsSchema = new Schema(
  {
    ownerId: { type: String, default: 'primary-owner', index: true },
    currencyFormat: { type: String, enum: ['COMPACT', 'FULL'], default: 'COMPACT' },
    defaultDriftThreshold: { type: Number, default: 5 },
    preferredModel: { type: String, default: 'gemini-4-hydrogen' },
    theme: { type: String, enum: ['light', 'dark'], default: 'light' },
  },
  { timestamps: true, collection: 'userSettings' }
);

// 9) users Collection
const UserSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, default: null },
    providers: {
      type: [String],
      enum: ['credentials', 'google'],
      default: ['credentials'],
    },
    googleSub: { type: String, default: undefined },
    image: { type: String, default: null },
    role: { type: String, enum: ['admin', 'user'], default: 'user' },
  },
  { timestamps: true, collection: 'users' }
);

UserSchema.index(
  { googleSub: 1 },
  { unique: true, partialFilterExpression: { googleSub: { $type: 'string' } } }
);

// 10) sessions Collection (HTTP-only opaque token hashes with TTL expiry)
const SessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userAgent: { type: String, default: '' },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: 'sessions' }
);

SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// 11) passwordResetTokens Collection (single-use SHA-256 hashed tokens with TTL)
const PasswordResetTokenSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'passwordResetTokens' }
);

PasswordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// 12) authRateLimits Collection (login / reset throttling with TTL)
const AuthRateLimitSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    count: { type: Number, required: true, default: 0 },
    resetAt: { type: Date, required: true },
  },
  { timestamps: false, collection: 'authRateLimits' }
);

AuthRateLimitSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getOrCreateModel(name: string, schema: Schema): Model<any> {
  return (mongoose.models[name] as Model<unknown>) ?? mongoose.model(name, schema);
}

export const GoalModel = getOrCreateModel('Goal', GoalSchema);
export const InvestmentModel = getOrCreateModel('Investment', InvestmentSchema);
export const RedemptionModel = getOrCreateModel('Redemption', RedemptionSchema);
export const HoldingModel = getOrCreateModel('Holding', HoldingSchema);
export const FolioGoalMappingModel = getOrCreateModel('FolioGoalMapping', FolioGoalMappingSchema);
export const PortfolioSnapshotModel = getOrCreateModel('PortfolioSnapshot', PortfolioSnapshotSchema);
export const SipScheduleModel = getOrCreateModel('SipSchedule', SipScheduleSchema);
export const UserSettingsModel = getOrCreateModel('UserSettings', UserSettingsSchema);
export const UserModel = getOrCreateModel('User', UserSchema);
export const SessionModel = getOrCreateModel('Session', SessionSchema);
export const PasswordResetTokenModel = getOrCreateModel('PasswordResetToken', PasswordResetTokenSchema);
export const AuthRateLimitModel = getOrCreateModel('AuthRateLimit', AuthRateLimitSchema);
