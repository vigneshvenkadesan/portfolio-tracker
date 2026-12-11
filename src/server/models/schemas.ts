import mongoose, { Schema, type Model } from 'mongoose';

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
    actualMonthlySipOverride: { type: Number, default: null },
    actualInvestedEquity: { type: Number, default: null },
    actualInvestedDebt: { type: Number, default: null },
  },
  { _id: false }
);

// 1) goals Collection
const GoalSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ['RETIREMENT', 'EDUCATION', 'HOME', 'EMERGENCY', 'INSURANCE', 'CUSTOM'],
      required: true,
    },
    startYear: { type: Number, required: true },
    targetYear: { type: Number, required: true },
    currentAge: { type: Number },
    retirementAge: { type: Number },
    lifeExpectancy: { type: Number },
    startingCorpus: { type: Number, default: 0 },
    initialMonthlySip: { type: Number, default: 0 },
    baseTargetNeed: { type: Number, required: true },
    inflationRate: { type: Number, default: 6 },
    postRetirementInflationRate: { type: Number },
    payoutDurationYears: { type: Number, default: 1, min: 1 },
    stepUpSchedule: { type: [StepUpTierSchema], default: [] },
    equityReturnAssumption: { type: Number, default: 12 },
    debtReturnAssumption: { type: Number, default: 6.5 },
    rebalanceDriftThreshold: { type: Number, default: 5 },
    glidePath: { type: [GlidePathEntrySchema], default: [] },
  },
  { timestamps: true, collection: 'goals' }
);

// 2) investments Collection
const InvestmentSchema = new Schema(
  {
    date: { type: Date, required: true, index: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    fundHouse: { type: String, required: true, trim: true },
    fundType: {
      type: String,
      enum: ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'EPF', 'PPF'],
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
    source: { type: String, enum: ['MANUAL', 'CAMS_AI'], default: 'MANUAL' },
    importBatchId: { type: String, default: '' },
  },
  { timestamps: true, collection: 'investments' }
);

// Compound index for fast CAMS deduplication
InvestmentSchema.index({ date: 1, folioNumber: 1, schemeName: 1, amount: 1, units: 1 });

// 3) redemptions Collection
const RedemptionSchema = new Schema(
  {
    date: { type: Date, required: true, index: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    fundHouse: { type: String, required: true, trim: true },
    fundType: {
      type: String,
      enum: ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'EPF', 'PPF'],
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
    goalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true, index: true },
    fundHouse: { type: String, required: true, trim: true },
    fundType: {
      type: String,
      enum: ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'EPF', 'PPF'],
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

HoldingSchema.index({ goalId: 1, schemeName: 1, folioNumber: 1 }, { unique: true });

// 5) folioGoalMappings Collection
const FolioGoalMappingSchema = new Schema(
  {
    folioNumber: { type: String, required: true, trim: true },
    isin: { type: String, default: '', trim: true },
    schemeName: { type: String, required: true, trim: true },
    defaultGoalId: { type: Schema.Types.ObjectId, ref: 'Goal', required: true },
    accountHolder: { type: String, default: 'Primary', trim: true },
  },
  { timestamps: true, collection: 'folioGoalMappings' }
);

FolioGoalMappingSchema.index({ folioNumber: 1, schemeName: 1 }, { unique: true });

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

// 7) userSettings Collection
const UserSettingsSchema = new Schema(
  {
    currencyFormat: { type: String, enum: ['COMPACT', 'FULL'], default: 'COMPACT' },
    defaultDriftThreshold: { type: Number, default: 5 },
    preferredModel: { type: String, default: 'gemini-4-hydrogen' },
    theme: { type: String, enum: ['light', 'dark'], default: 'light' },
  },
  { timestamps: true, collection: 'userSettings' }
);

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
export const UserSettingsModel = getOrCreateModel('UserSettings', UserSettingsSchema);
