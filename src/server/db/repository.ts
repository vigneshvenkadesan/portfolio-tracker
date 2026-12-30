import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  aggregateGoalAnnualInflows,
  applySipModificationToGoal,
  buildDefaultGlidePath,
  buildDefaultStepUpSchedule,
  buildOriginalPlanSnapshot,
  calculateFifoHoldings,
  calculateGoalEndDate,
  calculateGoalProjection,
  computeScheduleDatesInRange,
  doesSipContinueDuringDrawdown,
  getFinancialYearLabel,
  getMonthlyEquivalentSipAmount,
  getNextScheduledSipDate,
  isEquityFundType,
  isExecutedInvestment,
  makeHoldingKey,
  resolveGoalTimeline,
  simulateSipModification,
} from '../../shared/financeEngine.ts';
import {
  buildCamsDedupKey,
  extractReferenceIdFromDescription,
  isCamsRowSip,
  reconcileCamsRowsWithSchedules,
} from '../../shared/camsReconciliation.ts';
import type {
  CamsImportResult,
  CamsReconciliationStatus,
  DashboardSummary,
  ExtractedCamsRow,
  FolioGoalMappingDoc,
  FundType,
  GoalDoc,
  GoalHealthSummary,
  GoalProjectionResult,
  HoldingDoc,
  InvestmentDoc,
  PlanVersionEntry,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipModificationImpact,
  SipModificationSimulationInput,
  SipRunResult,
  SipScheduleDoc,
  TransactionExecutionStatus,
  UserSettingsDoc,
} from '../../shared/types.ts';
import { connectMongoDB, isMongoConnected } from '../lib/mongodb.ts';
import {
  FolioGoalMappingModel,
  GoalModel,
  HoldingModel,
  InvestmentModel,
  PortfolioSnapshotModel,
  RedemptionModel,
  SipScheduleModel,
  UserSettingsModel,
} from '../models/schemas.ts';
import { createEmptyState, type FullStoreState } from './seedData.ts';

export const DEFAULT_OWNER_ID = 'primary-owner';

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'glidepath-data')
  : path.resolve(process.cwd(), '.data');
const STORE_PATH = path.resolve(DATA_DIR, 'glidepath-db.json');

function ensureSafeStorePath(): string {
  if (!STORE_PATH.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid store path boundary');
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  return STORE_PATH;
}

function readLocalStore(): FullStoreState {
  const filePath = ensureSafeStorePath();
  if (!fs.existsSync(filePath)) {
    const empty = createEmptyState();
    fs.writeFileSync(filePath, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FullStoreState>;
    const empty = createEmptyState();
    return {
      ...empty,
      ...parsed,
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      investments: Array.isArray(parsed.investments) ? parsed.investments : [],
      redemptions: Array.isArray(parsed.redemptions) ? parsed.redemptions : [],
      holdings: Array.isArray(parsed.holdings) ? parsed.holdings : [],
      folioGoalMappings: Array.isArray(parsed.folioGoalMappings) ? parsed.folioGoalMappings : [],
      portfolioSnapshots: Array.isArray(parsed.portfolioSnapshots) ? parsed.portfolioSnapshots : [],
      sipSchedules: Array.isArray(parsed.sipSchedules) ? parsed.sipSchedules : [],
      userSettings: parsed.userSettings ?? empty.userSettings,
    };
  } catch {
    const empty = createEmptyState();
    fs.writeFileSync(filePath, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
}

function writeLocalStore(state: FullStoreState): void {
  const filePath = ensureSafeStorePath();
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempPath, filePath);
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

function newId(): string {
  return new mongoose.Types.ObjectId().toHexString();
}

function toIsoDate(d: unknown): string {
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  if (typeof d === 'string') return d.slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeGoal(doc: any): GoalDoc {
  return {
    _id: String(doc._id),
    ownerId: String(doc.ownerId ?? DEFAULT_OWNER_ID),
    name: String(doc.name),
    type: doc.type,
    startYear: Number(doc.startYear),
    targetYear: Number(doc.targetYear),
    startDate: doc.startDate ? toIsoDate(doc.startDate) : undefined,
    endDate: doc.endDate ? toIsoDate(doc.endDate) : undefined,
    durationMonths: doc.durationMonths != null ? Number(doc.durationMonths) : undefined,
    durationYears: doc.durationYears != null ? Number(doc.durationYears) : undefined,
    currentAge: doc.currentAge != null ? Number(doc.currentAge) : undefined,
    retirementAge: doc.retirementAge != null ? Number(doc.retirementAge) : undefined,
    lifeExpectancy: doc.lifeExpectancy != null ? Number(doc.lifeExpectancy) : undefined,
    startingCorpus: Number(doc.startingCorpus ?? 0),
    startingEquityCorpus: Number(doc.startingEquityCorpus ?? 0),
    startingDebtCorpus: Number(doc.startingDebtCorpus ?? 0),
    initialMonthlySip: Number(doc.initialMonthlySip ?? 0),
    baseTargetNeed: Number(doc.baseTargetNeed ?? 0),
    inflationRate: Number(doc.inflationRate ?? 6),
    postRetirementInflationRate:
      doc.postRetirementInflationRate != null
        ? Number(doc.postRetirementInflationRate)
        : undefined,
    payoutDurationYears:
      doc.payoutDurationYears != null ? Math.max(1, Number(doc.payoutDurationYears)) : 1,
    emergencyTopUpMode: doc.emergencyTopUpMode ?? undefined,
    isCompletedSavings: Boolean(doc.isCompletedSavings ?? false),
    fundingStrategy:
      doc.fundingStrategy ??
      (doc.isCompletedSavings ? 'ALREADY_FUNDED' : 'FULL_FUNDING'),
    totalEstimatedCost:
      doc.totalEstimatedCost != null ? Number(doc.totalEstimatedCost) : undefined,
    requiredFundingPercent:
      doc.requiredFundingPercent != null ? Number(doc.requiredFundingPercent) : undefined,
    externalFundingAmount:
      doc.externalFundingAmount != null ? Number(doc.externalFundingAmount) : undefined,
    fundingSources: Array.isArray(doc.fundingSources) ? doc.fundingSources.map(String) : undefined,
    lifecycleStatus:
      doc.lifecycleStatus === 'PAUSED' || doc.lifecycleStatus === 'COMPLETED'
        ? doc.lifecycleStatus
        : 'ACTIVE',
    stepUpSchedule: Array.isArray(doc.stepUpSchedule) ? doc.stepUpSchedule : [],
    equityReturnAssumption: Number(doc.equityReturnAssumption ?? 12),
    debtReturnAssumption: Number(doc.debtReturnAssumption ?? 6.5),
    rebalanceDriftThreshold: Number(doc.rebalanceDriftThreshold ?? 5),
    glidePath: Array.isArray(doc.glidePath) ? doc.glidePath : [],
    originalPlan: doc.originalPlan ?? null,
    sipControl: doc.sipControl ?? null,
    planVersions: Array.isArray(doc.planVersions) ? doc.planVersions : [],
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeInvestment(doc: any): InvestmentDoc {
  return {
    _id: String(doc._id),
    ownerId: String(doc.ownerId ?? DEFAULT_OWNER_ID),
    date: toIsoDate(doc.date),
    goalId: String(doc.goalId),
    fundHouse: String(doc.fundHouse ?? ''),
    fundType: doc.fundType as FundType,
    category: String(doc.category ?? 'General'),
    schemeName: String(doc.schemeName ?? ''),
    folioNumber: String(doc.folioNumber ?? ''),
    isin: String(doc.isin ?? ''),
    transactionType: doc.transactionType ?? 'SIP',
    amount: Number(doc.amount ?? 0),
    units: Number(doc.units ?? 0),
    nav: Number(doc.nav ?? 0),
    accountHolder: String(doc.accountHolder ?? 'Primary'),
    notes: String(doc.notes ?? ''),
    source: doc.source ?? 'MANUAL',
    executionStatus: (doc.executionStatus as TransactionExecutionStatus) ?? 'EXECUTED',
    sipScheduleId: doc.sipScheduleId ? String(doc.sipScheduleId) : undefined,
    scheduledDate: doc.scheduledDate ? toIsoDate(doc.scheduledDate) : undefined,
    portfolioName: doc.portfolioName ? String(doc.portfolioName) : undefined,
    auditTrail: Array.isArray(doc.auditTrail) ? doc.auditTrail : [],
    importBatchId: doc.importBatchId ? String(doc.importBatchId) : undefined,
    externalRef: doc.externalRef ? String(doc.externalRef) : undefined,
    reconciliationStatus: (doc.reconciliationStatus as CamsReconciliationStatus | undefined) ?? undefined,
    reconciledMonth: doc.reconciledMonth ? String(doc.reconciledMonth) : undefined,
    rawDescription: doc.rawDescription ? String(doc.rawDescription) : undefined,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeSipSchedule(doc: any): SipScheduleDoc {
  return {
    _id: String(doc._id),
    ownerId: String(doc.ownerId ?? DEFAULT_OWNER_ID),
    goalId: String(doc.goalId),
    portfolioName: String(doc.portfolioName ?? ''),
    fundHouse: String(doc.fundHouse ?? 'Scheduled Portfolio'),
    schemeName: String(doc.schemeName ?? ''),
    folioNumber: String(doc.folioNumber ?? 'AUTO-SIP'),
    assetAllocation: doc.assetAllocation === 'DEBT' ? 'DEBT' : 'EQUITY',
    fundType: (doc.fundType as FundType) ?? (doc.assetAllocation === 'DEBT' ? 'DEBT' : 'EQUITY'),
    amount: Math.max(0, Number(doc.amount ?? 0)),
    dayOfMonth: Math.max(1, Math.min(28, Number(doc.dayOfMonth ?? 5))),
    startDate: toIsoDate(doc.startDate),
    endDate: doc.endDate ? toIsoDate(doc.endDate) : null,
    frequency:
      doc.frequency === 'QUARTERLY' || doc.frequency === 'YEARLY' ? doc.frequency : 'MONTHLY',
    status:
      doc.status === 'PAUSED' || doc.status === 'COMPLETED' || doc.status === 'CANCELLED'
        ? doc.status
        : 'ACTIVE',
    skippedDates: Array.isArray(doc.skippedDates) ? doc.skippedDates.map(toIsoDate) : [],
    pausedAt: doc.pausedAt ? String(doc.pausedAt) : null,
    lastGeneratedDate: doc.lastGeneratedDate ? toIsoDate(doc.lastGeneratedDate) : null,
    isGoalTimelineLinked: Boolean(doc.isGoalTimelineLinked ?? false),
    notes: String(doc.notes ?? ''),
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeRedemption(doc: any): RedemptionDoc {
  return {
    _id: String(doc._id),
    date: toIsoDate(doc.date),
    goalId: String(doc.goalId),
    fundHouse: String(doc.fundHouse ?? ''),
    fundType: doc.fundType as FundType,
    category: String(doc.category ?? 'General'),
    schemeName: String(doc.schemeName ?? ''),
    folioNumber: String(doc.folioNumber ?? ''),
    isin: String(doc.isin ?? ''),
    transactionType: doc.transactionType ?? 'REDEMPTION',
    amount: Number(doc.amount ?? 0),
    units: Number(doc.units ?? 0),
    nav: Number(doc.nav ?? 0),
    realizedGains: Number(doc.realizedGains ?? 0),
    reason: String(doc.reason ?? ''),
    source: doc.source ?? 'MANUAL',
    importBatchId: doc.importBatchId ? String(doc.importBatchId) : undefined,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeHolding(doc: any): HoldingDoc {
  return {
    _id: String(doc._id),
    goalId: String(doc.goalId),
    fundHouse: String(doc.fundHouse ?? ''),
    fundType: doc.fundType as FundType,
    category: String(doc.category ?? 'General'),
    schemeName: String(doc.schemeName ?? ''),
    folioNumber: String(doc.folioNumber ?? ''),
    isin: String(doc.isin ?? ''),
    currentNav: Number(doc.currentNav ?? 0),
    currentValueOverride:
      doc.currentValueOverride !== undefined && doc.currentValueOverride !== null
        ? Number(doc.currentValueOverride)
        : null,
    status: doc.status === 'REDEEMED' ? 'REDEEMED' : 'ACTIVE',
    notes: String(doc.notes ?? ''),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

export function buildDedupFingerprint(item: {
  date: string;
  folioNumber: string;
  schemeName: string;
  amount: number;
  units: number;
}): string {
  return [
    toIsoDate(item.date),
    String(item.folioNumber ?? '').trim().toLowerCase(),
    String(item.schemeName ?? '').trim().toLowerCase(),
    Math.round(Number(item.amount) || 0),
    Number(item.units || 0).toFixed(2),
  ].join('|');
}

let mongoSettingsEnsured = false;

async function ensureDefaultSettingsMongo(): Promise<void> {
  if (mongoSettingsEnsured) return;
  const existing = await UserSettingsModel.findOne().lean();
  if (existing) {
    mongoSettingsEnsured = true;
    return;
  }

  const { userSettings } = createEmptyState();
  await UserSettingsModel.create({
    currencyFormat: userSettings.currencyFormat,
    defaultDriftThreshold: userSettings.defaultDriftThreshold,
    preferredModel: userSettings.preferredModel,
    theme: userSettings.theme,
  });
  mongoSettingsEnsured = true;
}

export const repository = {
  async init(): Promise<'mongodb' | 'local'> {
    if (isMongoConnected() && mongoSettingsEnsured) {
      return 'mongodb';
    }
    const conn = await connectMongoDB();
    if (conn && isMongoConnected()) {
      await ensureDefaultSettingsMongo();
      return 'mongodb';
    }
    if (process.env.VERCEL && process.env.MONGODB_URI?.trim()) {
      throw new Error('Database connection unavailable on Vercel. Please retry in a moment.');
    }
    readLocalStore();
    return 'local';
  },

  storageMode(): 'mongodb' | 'local' {
    return isMongoConnected() ? 'mongodb' : 'local';
  },

  // --- GOALS ---
  async listGoals(ownerId: string = DEFAULT_OWNER_ID): Promise<GoalDoc[]> {
    if (isMongoConnected()) {
      const docs = await GoalModel.find({ ownerId }).sort({ targetYear: 1 }).lean();
      return docs.map(serializeGoal);
    }
    return [...readLocalStore().goals]
      .filter((g) => (g.ownerId ?? DEFAULT_OWNER_ID) === ownerId)
      .sort((a, b) => a.targetYear - b.targetYear);
  },

  async getGoal(id: string, ownerId?: string): Promise<GoalDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const filter: Record<string, unknown> = { _id: id };
      if (ownerId) filter.ownerId = ownerId;
      const doc = await GoalModel.findOne(filter).lean();
      return doc ? serializeGoal(doc) : null;
    }
    const found = readLocalStore().goals.find((g) => g._id === id) ?? null;
    if (!found) return null;
    if (ownerId && (found.ownerId ?? DEFAULT_OWNER_ID) !== ownerId) return null;
    return found;
  },

  async createGoal(input: Partial<GoalDoc>): Promise<GoalDoc> {
    const type = input.type ?? 'CUSTOM';
    const eqRet = Number(input.equityReturnAssumption ?? 11.5);
    const dtRet = Number(input.debtReturnAssumption ?? 6.5);
    const payoutDurationYears =
      type === 'RETIREMENT' ? 1 : Math.max(1, Math.min(10, Math.round(Number(input.payoutDurationYears ?? 1))));

    const hasExplicitTimeline = Boolean(
      input.startDate || input.endDate || input.durationMonths != null || input.durationYears != null
    );
    const inputStartYear =
      input.startYear != null
        ? Number(input.startYear)
        : input.startDate
          ? Number(toIsoDate(input.startDate).slice(0, 4))
          : new Date().getFullYear();
    const inputTargetYear =
      input.targetYear != null ? Number(input.targetYear) : inputStartYear + 1;

    const timeline = hasExplicitTimeline
      ? resolveGoalTimeline({
          type,
          startDate: input.startDate ? toIsoDate(input.startDate) : new Date().toISOString().slice(0, 10),
          endDate: input.endDate ? toIsoDate(input.endDate) : undefined,
          durationMonths: input.durationMonths != null ? Number(input.durationMonths) : undefined,
          durationYears: input.durationYears != null ? Number(input.durationYears) : undefined,
          startYear: inputStartYear,
          targetYear: inputTargetYear,
          currentAge: input.currentAge,
          lifeExpectancy: input.lifeExpectancy,
          payoutDurationYears,
          sipControl: input.sipControl,
        })
      : null;

    const startYear = timeline
      ? Number(timeline.startDate.slice(0, 4))
      : inputStartYear;
    const targetYear = timeline
      ? Number(timeline.endDate.slice(0, 4))
      : Math.max(startYear + 1, Number(input.targetYear) || startYear + 10);

    const glidePath =
      Array.isArray(input.glidePath) && input.glidePath.length > 0
        ? input.glidePath
        : buildDefaultGlidePath({
            type,
            startYear,
            targetYear,
            startDate: timeline?.startDate,
            endDate: timeline?.endDate,
            durationMonths: timeline?.durationMonths,
            durationYears: timeline?.durationYears,
            currentAge: input.currentAge,
            retirementAge: input.retirementAge,
            lifeExpectancy: input.lifeExpectancy,
            payoutDurationYears,
            equityReturnAssumption: eqRet,
            debtReturnAssumption: dtRet,
          });

    const now = new Date().toISOString();
    const initialMonthlySip = Math.max(0, Number(input.initialMonthlySip ?? 10000));
    const startingEquityCorpus = Math.max(0, Number(input.startingEquityCorpus ?? 0));
    const startingDebtCorpus = Math.max(0, Number(input.startingDebtCorpus ?? 0));
    const hasStartingAllocation =
      input.startingEquityCorpus != null || input.startingDebtCorpus != null;
    const startingCorpus = hasStartingAllocation
      ? startingEquityCorpus + startingDebtCorpus
      : Math.max(0, Number(input.startingCorpus ?? 0));
    const sipEndYear =
      timeline &&
      doesSipContinueDuringDrawdown(type, payoutDurationYears) &&
      timeline.drawdownPeriods.length > 0
        ? timeline.drawdownPeriods[timeline.drawdownPeriods.length - 1].year
        : targetYear;
    const stepUpSchedule =
      Array.isArray(input.stepUpSchedule) && input.stepUpSchedule.length > 0
        ? input.stepUpSchedule
        : buildDefaultStepUpSchedule(type, startYear, sipEndYear);

    const effectiveStartDate = timeline?.startDate ?? `${startYear}-04-01`;
    const sipDayOfMonth = timeline
      ? Math.max(1, Math.min(28, Number(input.sipControl?.sipDayOfMonth ?? Number(timeline.startDate.slice(8, 10))) || 5))
      : Math.max(1, Math.min(28, Number(input.sipControl?.sipDayOfMonth ?? 5) || 5));

    const baseDraft: GoalDoc = {
      _id: 'temp',
      ownerId: String(input.ownerId ?? DEFAULT_OWNER_ID),
      name: String(input.name ?? 'New Financial Goal').trim(),
      type,
      startYear,
      targetYear,
      startDate: timeline?.startDate,
      endDate: timeline?.endDate,
      durationMonths: timeline?.durationMonths,
      durationYears: timeline?.durationYears,
      currentAge: input.currentAge,
      retirementAge: input.retirementAge,
      lifeExpectancy: input.lifeExpectancy,
      startingCorpus,
      startingEquityCorpus,
      startingDebtCorpus,
      initialMonthlySip,
      baseTargetNeed: Math.max(1000, Number(input.baseTargetNeed ?? 1000000)),
      inflationRate: Number(input.inflationRate ?? 6),
      postRetirementInflationRate:
        input.postRetirementInflationRate !== undefined
          ? Number(input.postRetirementInflationRate)
          : undefined,
      payoutDurationYears,
      ...(input.emergencyTopUpMode ? { emergencyTopUpMode: input.emergencyTopUpMode } : {}),
      isCompletedSavings: Boolean(
        input.isCompletedSavings || input.fundingStrategy === 'ALREADY_FUNDED'
      ),
      fundingStrategy:
        input.fundingStrategy ??
        (input.isCompletedSavings ? 'ALREADY_FUNDED' : 'FULL_FUNDING'),
      ...(input.totalEstimatedCost != null
        ? { totalEstimatedCost: Math.max(0, Number(input.totalEstimatedCost)) }
        : {}),
      ...(input.requiredFundingPercent != null
        ? { requiredFundingPercent: Math.max(0, Math.min(100, Number(input.requiredFundingPercent))) }
        : {}),
      ...(input.externalFundingAmount != null
        ? { externalFundingAmount: Math.max(0, Number(input.externalFundingAmount)) }
        : {}),
      ...(Array.isArray(input.fundingSources)
        ? { fundingSources: input.fundingSources.map(String).filter(Boolean) }
        : {}),
      lifecycleStatus: input.lifecycleStatus ?? 'ACTIVE',
      stepUpSchedule,
      equityReturnAssumption: eqRet,
      debtReturnAssumption: dtRet,
      rebalanceDriftThreshold: Number(input.rebalanceDriftThreshold ?? 5),
      glidePath,
      createdAt: now,
      updatedAt: now,
    };

    const originalPlan = buildOriginalPlanSnapshot(baseDraft);
    const initialVersion: PlanVersionEntry = {
      versionId: crypto.randomUUID(),
      financialYear: timeline
        ? getFinancialYearLabel(timeline.startDate)
        : getFinancialYearLabel(startYear),
      status: 'ORIGINAL',
      previousMonthlySip: initialMonthlySip,
      newMonthlySip: initialMonthlySip,
      modificationDate: now,
      effectiveDate: effectiveStartDate,
      reason: 'Initial goal investment plan',
      strategyChosen: 'CUSTOM',
      previousProjectedCorpus: originalPlan.projectedCorpusAtTarget,
      revisedProjectedCorpus: originalPlan.projectedCorpusAtTarget,
      previousTargetYear: targetYear,
      revisedTargetYear: targetYear,
      previousTargetCorpus: originalPlan.requiredCorpusAtTarget,
      revisedTargetCorpus: originalPlan.requiredCorpusAtTarget,
    };

    const payload = {
      ownerId: baseDraft.ownerId,
      name: baseDraft.name,
      type: baseDraft.type,
      startYear: baseDraft.startYear,
      targetYear: baseDraft.targetYear,
      ...(baseDraft.startDate ? { startDate: baseDraft.startDate } : {}),
      ...(baseDraft.endDate ? { endDate: baseDraft.endDate } : {}),
      ...(baseDraft.durationMonths != null ? { durationMonths: baseDraft.durationMonths } : {}),
      ...(baseDraft.durationYears != null ? { durationYears: baseDraft.durationYears } : {}),
      currentAge: baseDraft.currentAge,
      retirementAge: baseDraft.retirementAge,
      lifeExpectancy: baseDraft.lifeExpectancy,
      startingCorpus: baseDraft.startingCorpus,
      startingEquityCorpus: baseDraft.startingEquityCorpus,
      startingDebtCorpus: baseDraft.startingDebtCorpus,
      initialMonthlySip: baseDraft.initialMonthlySip,
      baseTargetNeed: baseDraft.baseTargetNeed,
      inflationRate: baseDraft.inflationRate,
      postRetirementInflationRate: baseDraft.postRetirementInflationRate,
      payoutDurationYears: baseDraft.payoutDurationYears,
      ...(baseDraft.emergencyTopUpMode ? { emergencyTopUpMode: baseDraft.emergencyTopUpMode } : {}),
      isCompletedSavings: Boolean(baseDraft.isCompletedSavings),
      fundingStrategy: baseDraft.fundingStrategy,
      ...(baseDraft.totalEstimatedCost != null
        ? { totalEstimatedCost: baseDraft.totalEstimatedCost }
        : {}),
      ...(baseDraft.requiredFundingPercent != null
        ? { requiredFundingPercent: baseDraft.requiredFundingPercent }
        : {}),
      ...(baseDraft.externalFundingAmount != null
        ? { externalFundingAmount: baseDraft.externalFundingAmount }
        : {}),
      ...(baseDraft.fundingSources ? { fundingSources: baseDraft.fundingSources } : {}),
      lifecycleStatus: baseDraft.lifecycleStatus ?? 'ACTIVE',
      stepUpSchedule: baseDraft.stepUpSchedule,
      equityReturnAssumption: baseDraft.equityReturnAssumption,
      debtReturnAssumption: baseDraft.debtReturnAssumption,
      rebalanceDriftThreshold: baseDraft.rebalanceDriftThreshold,
      glidePath: baseDraft.glidePath,
      originalPlan,
      sipControl: {
        status: 'ACTIVE' as const,
        currentMonthlySip: initialMonthlySip,
        sipDayOfMonth,
        effectiveFromDate: effectiveStartDate,
        pausedFrom: null,
        pausedUntil: null,
        skippedMonths: [],
      },
      planVersions: [initialVersion],
    };

    let createdGoal: GoalDoc;
    if (isMongoConnected()) {
      const created = await GoalModel.create(payload);
      createdGoal = serializeGoal(created.toObject());
    } else {
      const store = readLocalStore();
      const doc: GoalDoc = { _id: newId(), ...payload, createdAt: now, updatedAt: now };
      store.goals.push(doc);
      writeLocalStore(store);
      createdGoal = doc;
    }

    if (timeline && initialMonthlySip > 0) {
      await this.syncTimelineSipSchedulesForGoal(createdGoal, true);
    }

    return createdGoal;
  },

  async syncLinkedSipScheduleAmounts(
    goal: GoalDoc,
    ownerId: string,
    effectiveDateIso?: string,
    action: 'MODIFY' | 'PAUSE' | 'RESUME' = 'MODIFY'
  ): Promise<void> {
    const linkedSchedules = (await this.listSipSchedules(ownerId)).filter(
      (s) => s.goalId === goal._id && s.isGoalTimelineLinked && s.status !== 'CANCELLED'
    );
    if (linkedSchedules.length === 0) return;

    const refDate = effectiveDateIso ?? new Date().toISOString().slice(0, 10);
    const targetYearNow = Number(refDate.slice(0, 4)) || new Date().getFullYear();
    const glideForMix =
      goal.glidePath?.find((g) => g.year === targetYearNow) ??
      goal.glidePath?.find((g) => g.year >= targetYearNow) ??
      goal.glidePath?.[0];
    const eqPct = Math.max(0, Math.min(100, Number(glideForMix?.equityPercent ?? 60)));
    const nextSipTotal = Math.max(
      0,
      Math.round(goal.sipControl?.currentMonthlySip ?? goal.initialMonthlySip ?? 0)
    );
    const eqSip = Math.round((nextSipTotal * eqPct) / 100);
    const dtSip = Math.max(0, nextSipTotal - eqSip);

    for (const sched of linkedSchedules) {
      if (action === 'PAUSE' || goal.sipControl?.status === 'PAUSED') {
        await this.updateSipSchedule(sched._id, ownerId, { status: 'PAUSED' });
        continue;
      }
      const nextMonthly =
        linkedSchedules.length === 1
          ? nextSipTotal
          : sched.assetAllocation === 'EQUITY'
            ? eqSip
            : dtSip;
      const freqMult =
        sched.frequency === 'YEARLY' ? 12 : sched.frequency === 'QUARTERLY' ? 3 : 1;
      const nextAmount = Math.round(nextMonthly * freqMult);
      await this.updateSipSchedule(sched._id, ownerId, {
        status: nextAmount > 0 ? 'ACTIVE' : 'PAUSED',
        amount: nextAmount > 0 ? nextAmount : sched.amount,
      });
    }
  },

  async syncTimelineSipSchedulesForGoal(goal: GoalDoc, createIfMissing = false): Promise<void> {
    if (!goal.startDate || !goal.endDate) return;
    const ownerId = goal.ownerId ?? DEFAULT_OWNER_ID;
    const todayIso = new Date().toISOString().slice(0, 10);
    const goalStart = toIsoDate(goal.startDate);
    const timeline = resolveGoalTimeline({
      type: goal.type,
      startDate: goal.startDate,
      endDate: goal.endDate,
      durationMonths: goal.durationMonths,
      durationYears: goal.durationYears,
      startYear: goal.startYear,
      targetYear: goal.targetYear,
      currentAge: goal.currentAge,
      lifeExpectancy: goal.lifeExpectancy,
      payoutDurationYears: goal.payoutDurationYears ?? 1,
      sipControl: goal.sipControl,
    });
    const goalEnd = toIsoDate(timeline.sipEndDate ?? goal.endDate);
    const sipDay = Math.max(
      1,
      Math.min(28, Number(goal.sipControl?.sipDayOfMonth ?? Number(goalStart.slice(8, 10))) || 5)
    );

    const existingSchedules = (await this.listSipSchedules(ownerId)).filter(
      (s) => s.goalId === goal._id && s.status !== 'CANCELLED'
    );
    const linked = existingSchedules.filter((s) => s.isGoalTimelineLinked);

    if (linked.length === 0) {
      if (!createIfMissing) return;
      const monthlySip = Math.max(
        0,
        Math.round(goal.sipControl?.currentMonthlySip ?? goal.initialMonthlySip ?? 0)
      );
      if (monthlySip <= 0) return;
      const year1Glide = goal.glidePath?.[0];
      const eqPct = Math.max(0, Math.min(100, Number(year1Glide?.equityPercent ?? 70)));
      const eqAmount = Math.round((monthlySip * eqPct) / 100);
      const dtAmount = Math.max(0, monthlySip - eqAmount);

      if (eqAmount > 0) {
        await this.createSipSchedule(ownerId, {
          goalId: goal._id,
          assetAllocation: 'EQUITY',
          fundType: 'EQUITY',
          portfolioName: `${goal.name} Equity Portfolio`,
          schemeName: `${goal.name} Equity SIP`,
          fundHouse: 'Goal Auto-Schedule',
          amount: eqAmount,
          dayOfMonth: sipDay,
          startDate: goalStart,
          endDate: goalEnd,
          frequency: 'MONTHLY',
          isGoalTimelineLinked: true,
          notes: `Timeline-linked SIP (${goalStart} to ${goalEnd})`,
        });
      }
      if (dtAmount > 0) {
        await this.createSipSchedule(ownerId, {
          goalId: goal._id,
          assetAllocation: 'DEBT',
          fundType: 'DEBT',
          portfolioName: `${goal.name} Debt Portfolio`,
          schemeName: `${goal.name} Debt SIP`,
          fundHouse: 'Goal Auto-Schedule',
          amount: dtAmount,
          dayOfMonth: sipDay,
          startDate: goalStart,
          endDate: goalEnd,
          frequency: 'MONTHLY',
          isGoalTimelineLinked: true,
          notes: `Timeline-linked SIP (${goalStart} to ${goalEnd})`,
        });
      }
      return;
    }

    const allGoalInvestments = await this.listInvestments(goal._id, ownerId);
    const executedByScheduleId = new Set<string>();
    for (const inv of allGoalInvestments) {
      if (inv.sipScheduleId && isExecutedInvestment(inv)) {
        executedByScheduleId.add(inv.sipScheduleId);
      }
    }

    // Remove only unconfirmed PENDING SIP placeholders outside the new [goalStart, goalEnd] range
    if (isMongoConnected()) {
      await InvestmentModel.deleteMany({
        ownerId,
        goalId: new mongoose.Types.ObjectId(goal._id),
        executionStatus: 'PENDING',
        source: 'SIP_SCHEDULER',
        $or: [{ scheduledDate: { $lt: goalStart } }, { scheduledDate: { $gt: goalEnd } }],
      });
    } else {
      const store = readLocalStore();
      const filtered = store.investments.filter((inv) => {
        if (
          (inv.ownerId ?? DEFAULT_OWNER_ID) === ownerId &&
          inv.goalId === goal._id &&
          inv.executionStatus === 'PENDING' &&
          inv.source === 'SIP_SCHEDULER' &&
          inv.scheduledDate
        ) {
          return inv.scheduledDate >= goalStart && inv.scheduledDate <= goalEnd;
        }
        return true;
      });
      if (filtered.length !== store.investments.length) {
        store.investments = filtered;
        writeLocalStore(store);
      }
    }

    for (const sched of linked) {
      const hasExecutedHistory = executedByScheduleId.has(sched._id);
      const nextPatch: Partial<SipScheduleDoc> = {
        endDate: goalEnd,
        dayOfMonth: sipDay,
        notes: `Timeline-linked SIP (${goalStart} to ${goalEnd})`,
      };
      if (!hasExecutedHistory || goalStart > todayIso) {
        nextPatch.startDate = goalStart;
      }
      if (sched.status === 'COMPLETED' && goalEnd >= todayIso) {
        nextPatch.status = 'ACTIVE';
      }
      await this.updateSipSchedule(sched._id, ownerId, nextPatch);
    }

    await this.runDueSipSchedules(todayIso, ownerId);
  },

  async updateGoal(
    id: string,
    patch: Partial<GoalDoc>,
    ownerId?: string
  ): Promise<GoalDoc | null> {
    const existing = await this.getGoal(id, ownerId);
    if (!existing) return null;
    const effectiveOwnerId = ownerId ?? existing.ownerId ?? DEFAULT_OWNER_ID;

    const safePatch: Partial<GoalDoc> = {};
    if (patch.name !== undefined) safePatch.name = String(patch.name).trim();
    if (patch.type !== undefined) safePatch.type = patch.type;
    if (patch.startYear !== undefined) safePatch.startYear = Number(patch.startYear);
    if (patch.targetYear !== undefined) safePatch.targetYear = Number(patch.targetYear);

    const touchesTimeline =
      patch.startDate !== undefined ||
      patch.endDate !== undefined ||
      patch.durationMonths !== undefined ||
      patch.durationYears !== undefined ||
      patch.startYear !== undefined ||
      patch.targetYear !== undefined;

    let timelineChanged = false;
    if (touchesTimeline && (patch.startDate !== undefined || existing.startDate !== undefined || patch.durationMonths !== undefined || patch.durationYears !== undefined || patch.endDate !== undefined)) {
      const nextStartDate = patch.startDate !== undefined
        ? toIsoDate(patch.startDate)
        : existing.startDate ?? `${patch.startYear ?? existing.startYear}-01-01`;
      const deltaMonthsFromTargetYear =
        patch.targetYear !== undefined &&
        patch.endDate === undefined &&
        patch.durationMonths === undefined &&
        patch.durationYears === undefined &&
        existing.durationMonths != null
          ? Math.max(1, existing.durationMonths + (Number(patch.targetYear) - existing.targetYear) * 12)
          : undefined;
      const explicitDuration =
        patch.durationMonths !== undefined
          ? Math.max(1, Math.round(Number(patch.durationMonths)))
          : patch.durationYears !== undefined
            ? Math.max(1, Math.round(Number(patch.durationYears) * 12))
            : deltaMonthsFromTargetYear;
      const resolvedEndDate =
        explicitDuration != null
          ? calculateGoalEndDate(nextStartDate, explicitDuration)
          : patch.endDate !== undefined
            ? toIsoDate(patch.endDate)
            : existing.durationMonths != null
              ? calculateGoalEndDate(nextStartDate, existing.durationMonths)
              : existing.endDate;

      const fallbackStartYear = patch.startYear ?? Number(nextStartDate.slice(0, 4));
      const fallbackTargetYear =
        patch.targetYear ?? (resolvedEndDate ? Number(resolvedEndDate.slice(0, 4)) : existing.targetYear);

      const resolved = resolveGoalTimeline({
        type: patch.type ?? existing.type,
        startDate: nextStartDate,
        endDate: resolvedEndDate,
        durationMonths:
          patch.endDate !== undefined && explicitDuration == null
            ? undefined
            : explicitDuration ?? existing.durationMonths,
        durationYears:
          patch.endDate !== undefined && patch.durationMonths === undefined && patch.durationYears === undefined
            ? undefined
            : patch.durationYears,
        startYear: fallbackStartYear,
        targetYear: fallbackTargetYear,
        currentAge: patch.currentAge ?? existing.currentAge,
        lifeExpectancy: patch.lifeExpectancy ?? existing.lifeExpectancy,
        payoutDurationYears: patch.payoutDurationYears ?? existing.payoutDurationYears,
        sipControl: patch.sipControl ?? existing.sipControl,
      });

      const resolvedStartYear = Number(resolved.startDate.slice(0, 4));
      const resolvedTargetYear = Number(resolved.endDate.slice(0, 4));

      safePatch.startDate = resolved.startDate;
      safePatch.endDate = resolved.endDate;
      safePatch.durationMonths = resolved.durationMonths;
      safePatch.durationYears = resolved.durationYears;
      safePatch.startYear = resolvedStartYear;
      safePatch.targetYear = resolvedTargetYear;
      timelineChanged =
        resolved.startDate !== existing.startDate ||
        resolved.endDate !== existing.endDate ||
        resolved.durationMonths !== existing.durationMonths ||
        resolvedTargetYear !== existing.targetYear;
    }

    if (patch.currentAge !== undefined) safePatch.currentAge = Number(patch.currentAge);
    if (patch.retirementAge !== undefined) safePatch.retirementAge = Number(patch.retirementAge);
    if (patch.lifeExpectancy !== undefined) safePatch.lifeExpectancy = Number(patch.lifeExpectancy);
    if (patch.startingEquityCorpus !== undefined) {
      safePatch.startingEquityCorpus = Math.max(0, Number(patch.startingEquityCorpus));
    }
    if (patch.startingDebtCorpus !== undefined) {
      safePatch.startingDebtCorpus = Math.max(0, Number(patch.startingDebtCorpus));
    }
    if (patch.startingCorpus !== undefined) {
      safePatch.startingCorpus = Math.max(0, Number(patch.startingCorpus));
    } else if (
      patch.startingEquityCorpus !== undefined ||
      patch.startingDebtCorpus !== undefined
    ) {
      safePatch.startingCorpus =
        (safePatch.startingEquityCorpus ?? existing.startingEquityCorpus ?? 0) +
        (safePatch.startingDebtCorpus ?? existing.startingDebtCorpus ?? 0);
    }
    if (patch.initialMonthlySip !== undefined)
      safePatch.initialMonthlySip = Number(patch.initialMonthlySip);
    if (patch.baseTargetNeed !== undefined) safePatch.baseTargetNeed = Number(patch.baseTargetNeed);
    if (patch.inflationRate !== undefined) safePatch.inflationRate = Number(patch.inflationRate);
    if (patch.postRetirementInflationRate !== undefined)
      safePatch.postRetirementInflationRate = Number(patch.postRetirementInflationRate);
    if (patch.payoutDurationYears !== undefined)
      safePatch.payoutDurationYears = Math.max(1, Math.min(10, Math.round(Number(patch.payoutDurationYears))));
    if (patch.emergencyTopUpMode !== undefined)
      safePatch.emergencyTopUpMode = patch.emergencyTopUpMode;
    if (patch.isCompletedSavings !== undefined)
      safePatch.isCompletedSavings = Boolean(patch.isCompletedSavings);
    if (
      patch.fundingStrategy === 'FULL_FUNDING' ||
      patch.fundingStrategy === 'DOWN_PAYMENT' ||
      patch.fundingStrategy === 'PARTIAL_FUNDING' ||
      patch.fundingStrategy === 'ALREADY_FUNDED' ||
      patch.fundingStrategy === 'HYBRID_FUNDING'
    ) {
      safePatch.fundingStrategy = patch.fundingStrategy;
      if (patch.fundingStrategy === 'ALREADY_FUNDED') {
        safePatch.isCompletedSavings = true;
      } else if (patch.isCompletedSavings === undefined) {
        safePatch.isCompletedSavings = false;
      }
    }
    if (patch.totalEstimatedCost !== undefined) {
      safePatch.totalEstimatedCost = Math.max(0, Number(patch.totalEstimatedCost));
    }
    if (patch.requiredFundingPercent !== undefined) {
      safePatch.requiredFundingPercent = Math.max(
        0,
        Math.min(100, Number(patch.requiredFundingPercent))
      );
    }
    if (patch.externalFundingAmount !== undefined) {
      safePatch.externalFundingAmount = Math.max(0, Number(patch.externalFundingAmount));
    }
    if (Array.isArray(patch.fundingSources)) {
      safePatch.fundingSources = patch.fundingSources.map(String).filter(Boolean);
    }
    if (
      patch.lifecycleStatus === 'ACTIVE' ||
      patch.lifecycleStatus === 'PAUSED' ||
      patch.lifecycleStatus === 'COMPLETED'
    ) {
      safePatch.lifecycleStatus = patch.lifecycleStatus;
    }
    if (patch.stepUpSchedule !== undefined) safePatch.stepUpSchedule = patch.stepUpSchedule;
    if (patch.equityReturnAssumption !== undefined)
      safePatch.equityReturnAssumption = Number(patch.equityReturnAssumption);
    if (patch.debtReturnAssumption !== undefined)
      safePatch.debtReturnAssumption = Number(patch.debtReturnAssumption);
    if (patch.rebalanceDriftThreshold !== undefined)
      safePatch.rebalanceDriftThreshold = Number(patch.rebalanceDriftThreshold);
    if (patch.glidePath !== undefined) safePatch.glidePath = patch.glidePath;
    if (patch.originalPlan !== undefined) safePatch.originalPlan = patch.originalPlan;
    if (patch.sipControl !== undefined) safePatch.sipControl = patch.sipControl;
    else if (timelineChanged && existing.sipControl && safePatch.startDate) {
      safePatch.sipControl = {
        ...existing.sipControl,
        effectiveFromDate: safePatch.startDate,
        sipDayOfMonth: Math.max(
          1,
          Math.min(
            28,
            Number(existing.sipControl.sipDayOfMonth || Number(safePatch.startDate.slice(8, 10)) || 5)
          )
        ),
      };
    }
    if (patch.planVersions !== undefined) safePatch.planVersions = patch.planVersions;

    let savedGoal: GoalDoc | null = null;
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await GoalModel.findOneAndUpdate(
        { _id: id, ownerId: effectiveOwnerId },
        { $set: safePatch },
        { new: true }
      ).lean();
      savedGoal = updated ? serializeGoal(updated) : null;
    } else {
      const store = readLocalStore();
      const idx = store.goals.findIndex(
        (g) => g._id === id && (g.ownerId ?? DEFAULT_OWNER_ID) === effectiveOwnerId
      );
      if (idx === -1) return null;
      store.goals[idx] = {
        ...store.goals[idx],
        ...safePatch,
        updatedAt: new Date().toISOString(),
      };
      writeLocalStore(store);
      savedGoal = store.goals[idx];
    }

    if (
      savedGoal &&
      (patch.lifecycleStatus === 'PAUSED' || patch.lifecycleStatus === 'COMPLETED')
    ) {
      await this.syncLinkedSipScheduleAmounts(
        savedGoal,
        savedGoal.ownerId ?? DEFAULT_OWNER_ID,
        savedGoal.sipControl?.effectiveFromDate,
        'PAUSE'
      );
    } else if (
      savedGoal &&
      (timelineChanged ||
        patch.sipControl !== undefined ||
        patch.payoutDurationYears !== undefined ||
        patch.initialMonthlySip !== undefined ||
        patch.glidePath !== undefined) &&
      savedGoal.startDate &&
      savedGoal.endDate
    ) {
      await this.syncTimelineSipSchedulesForGoal(savedGoal, false);
      if (
        patch.sipControl !== undefined ||
        patch.initialMonthlySip !== undefined ||
        patch.glidePath !== undefined
      ) {
        await this.syncLinkedSipScheduleAmounts(
          savedGoal,
          savedGoal.ownerId ?? DEFAULT_OWNER_ID,
          savedGoal.sipControl?.effectiveFromDate
        );
      }
    }

    return savedGoal;
  },

  async deleteGoal(id: string, ownerId: string = DEFAULT_OWNER_ID): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await GoalModel.findOneAndDelete({ _id: id, ownerId });
      if (!res) return false;
      // Preserve historical EXECUTED investments/redemptions; clean up only unexecuted PENDING placeholders & cancel active schedules
      await Promise.all([
        SipScheduleModel.updateMany(
          { ownerId, goalId: new mongoose.Types.ObjectId(id), status: { $in: ['ACTIVE', 'PAUSED'] } },
          { $set: { status: 'CANCELLED' } }
        ),
        InvestmentModel.deleteMany({
          ownerId,
          goalId: new mongoose.Types.ObjectId(id),
          executionStatus: 'PENDING',
          source: 'SIP_SCHEDULER',
        }),
      ]);
      return true;
    }
    const store = readLocalStore();
    const before = store.goals.length;
    store.goals = store.goals.filter(
      (g) => !(g._id === id && (g.ownerId ?? DEFAULT_OWNER_ID) === ownerId)
    );
    if (store.goals.length !== before) {
      // Preserve historical EXECUTED investments/redemptions; clean up only unexecuted PENDING placeholders & cancel active schedules
      store.sipSchedules = store.sipSchedules.map((s) =>
        (s.ownerId ?? DEFAULT_OWNER_ID) === ownerId &&
        s.goalId === id &&
        (s.status === 'ACTIVE' || s.status === 'PAUSED')
          ? { ...s, status: 'CANCELLED' as const, updatedAt: new Date().toISOString() }
          : s
      );
      store.investments = store.investments.filter(
        (inv) =>
          !(
            (inv.ownerId ?? DEFAULT_OWNER_ID) === ownerId &&
            inv.goalId === id &&
            inv.executionStatus === 'PENDING' &&
            inv.source === 'SIP_SCHEDULER'
          )
      );
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- INVESTMENTS ---
  async listInvestments(goalId?: string, ownerId: string = DEFAULT_OWNER_ID): Promise<InvestmentDoc[]> {
    if (isMongoConnected()) {
      const filter: Record<string, unknown> = { ownerId };
      if (goalId && mongoose.Types.ObjectId.isValid(goalId)) {
        filter.goalId = new mongoose.Types.ObjectId(goalId);
      }
      const docs = await InvestmentModel.find(filter).sort({ date: -1 }).lean();
      return docs.map(serializeInvestment);
    }
    const items = readLocalStore().investments.filter(
      (i) => (i.ownerId ?? DEFAULT_OWNER_ID) === ownerId
    );
    const filtered = goalId ? items.filter((i) => i.goalId === goalId) : items;
    return [...filtered].sort((a, b) => b.date.localeCompare(a.date));
  },

  async createInvestment(input: Omit<InvestmentDoc, '_id'>): Promise<InvestmentDoc> {
    const ownerId = input.ownerId ?? DEFAULT_OWNER_ID;
    const amount = Math.max(0, Number(input.amount) || 0);
    const nav = Math.max(0, Number(input.nav) || 0);
    const units =
      Number(input.units) > 0 ? Number(input.units) : nav > 0 ? Number((amount / nav).toFixed(4)) : 0;
    const executionStatus: TransactionExecutionStatus = input.executionStatus ?? 'EXECUTED';
    const isExecuted = executionStatus === 'EXECUTED';

    if (isMongoConnected()) {
      const created = await InvestmentModel.create({
        ...input,
        ownerId,
        date: new Date(input.date),
        goalId: new mongoose.Types.ObjectId(input.goalId),
        amount,
        units,
        nav,
        executionStatus,
        auditTrail: Array.isArray(input.auditTrail) ? input.auditTrail : [],
      });
      if (isExecuted) {
        await this.upsertHoldingFromTx({
          ownerId,
          goalId: input.goalId,
          fundHouse: input.fundHouse,
          fundType: input.fundType,
          category: input.category,
          schemeName: input.schemeName,
          folioNumber: input.folioNumber,
          isin: input.isin,
          nav,
        });
      }
      return serializeInvestment(created.toObject());
    }

    const store = readLocalStore();
    const doc: InvestmentDoc = {
      ...input,
      _id: newId(),
      ownerId,
      date: toIsoDate(input.date),
      amount,
      units,
      nav,
      executionStatus,
      auditTrail: Array.isArray(input.auditTrail) ? input.auditTrail : [],
    };
    store.investments.push(doc);
    if (isExecuted) {
      this.upsertHoldingInStore(store, {
        ownerId,
        goalId: doc.goalId,
        fundHouse: doc.fundHouse,
        fundType: doc.fundType,
        category: doc.category,
        schemeName: doc.schemeName,
        folioNumber: doc.folioNumber,
        isin: doc.isin,
        nav: doc.nav,
      });
    }
    writeLocalStore(store);
    return doc;
  },

  async updateInvestment(
    id: string,
    patch: Partial<InvestmentDoc>,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<InvestmentDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const update: Record<string, any> = { ...patch };
      delete update._id;
      delete update.ownerId;
      if (patch.date) update.date = new Date(patch.date);
      if (patch.goalId && mongoose.Types.ObjectId.isValid(patch.goalId)) {
        update.goalId = new mongoose.Types.ObjectId(patch.goalId);
      }
      const updated = await InvestmentModel.findOneAndUpdate(
        { _id: id, ownerId },
        { $set: update },
        { new: true }
      ).lean();
      return updated ? serializeInvestment(updated) : null;
    }

    const store = readLocalStore();
    const idx = store.investments.findIndex(
      (i) => i._id === id && (i.ownerId ?? DEFAULT_OWNER_ID) === ownerId
    );
    if (idx === -1) return null;
    store.investments[idx] = { ...store.investments[idx], ...patch, _id: id, ownerId };
    writeLocalStore(store);
    return store.investments[idx];
  },

  async deleteInvestment(id: string, ownerId: string = DEFAULT_OWNER_ID): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await InvestmentModel.findOneAndDelete({ _id: id, ownerId }).lean();
      if (!res) return false;
      if (res.goalId) {
        await this.alignGoalsAfterImport([String(res.goalId)], ownerId);
      }
      return true;
    }
    const store = readLocalStore();
    const target = store.investments.find(
      (i) => i._id === id && (i.ownerId ?? DEFAULT_OWNER_ID) === ownerId
    );
    if (!target) return false;
    store.investments = store.investments.filter((i) => i !== target);
    writeLocalStore(store);
    await this.alignGoalsAfterImport([target.goalId], ownerId);
    return true;
  },

  // --- REDEMPTIONS ---
  async listRedemptions(goalId?: string, ownerId: string = DEFAULT_OWNER_ID): Promise<RedemptionDoc[]> {
    if (isMongoConnected()) {
      const filter: Record<string, unknown> = { ownerId };
      if (goalId && mongoose.Types.ObjectId.isValid(goalId)) {
        filter.goalId = new mongoose.Types.ObjectId(goalId);
      }
      const docs = await RedemptionModel.find(filter).sort({ date: -1 }).lean();
      return docs.map(serializeRedemption);
    }
    const items = readLocalStore().redemptions.filter(
      (r) => (((r as RedemptionDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId
    );
    const filtered = goalId ? items.filter((r) => r.goalId === goalId) : items;
    return [...filtered].sort((a, b) => b.date.localeCompare(a.date));
  },

  async createRedemption(
    input: Omit<RedemptionDoc, '_id'>,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<RedemptionDoc> {
    const amount = Math.max(0, Number(input.amount) || 0);
    const nav = Math.max(0, Number(input.nav) || 0);
    const units =
      Number(input.units) > 0 ? Number(input.units) : nav > 0 ? Number((amount / nav).toFixed(4)) : 0;

    if (isMongoConnected()) {
      const created = await RedemptionModel.create({
        ...input,
        ownerId,
        date: new Date(input.date),
        goalId: new mongoose.Types.ObjectId(input.goalId),
        amount,
        units,
        nav,
      });
      return serializeRedemption(created.toObject());
    }

    const store = readLocalStore();
    const doc = {
      ...input,
      _id: newId(),
      ownerId,
      date: toIsoDate(input.date),
      amount,
      units,
      nav,
    } as RedemptionDoc;
    store.redemptions.push(doc);
    writeLocalStore(store);
    return doc;
  },

  async updateRedemption(
    id: string,
    patch: Partial<RedemptionDoc>,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<RedemptionDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const update: Record<string, any> = { ...patch };
      delete update._id;
      delete update.ownerId;
      if (patch.date) update.date = new Date(patch.date);
      if (patch.goalId && mongoose.Types.ObjectId.isValid(patch.goalId)) {
        update.goalId = new mongoose.Types.ObjectId(patch.goalId);
      }
      const updated = await RedemptionModel.findOneAndUpdate(
        { _id: id, ownerId },
        { $set: update },
        { new: true }
      ).lean();
      return updated ? serializeRedemption(updated) : null;
    }

    const store = readLocalStore();
    const idx = store.redemptions.findIndex(
      (r) =>
        r._id === id &&
        (((r as RedemptionDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId
    );
    if (idx === -1) return null;
    store.redemptions[idx] = { ...store.redemptions[idx], ...patch, _id: id } as RedemptionDoc;
    writeLocalStore(store);
    return store.redemptions[idx];
  },

  async deleteRedemption(id: string, ownerId: string = DEFAULT_OWNER_ID): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await RedemptionModel.findOneAndDelete({ _id: id, ownerId }).lean();
      if (!res) return false;
      if (res.goalId) {
        await this.alignGoalsAfterImport([String(res.goalId)], ownerId);
      }
      return true;
    }
    const store = readLocalStore();
    const target = store.redemptions.find(
      (r) =>
        r._id === id &&
        (((r as RedemptionDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId
    );
    if (!target) return false;
    store.redemptions = store.redemptions.filter((r) => r !== target);
    writeLocalStore(store);
    await this.alignGoalsAfterImport([target.goalId], ownerId);
    return true;
  },

  /**
   * Deletes an entire holding (investments, redemptions, holding valuation, and folio rule)
   * for a specific goal/scheme/folio owned by `ownerId`, and immediately realigns the goal
   * baseline & linked automated SIP schedules so all pages stay in sync.
   */
  async deleteGoalHolding(params: {
    ownerId: string;
    goalId: string;
    schemeName: string;
    folioNumber: string;
  }): Promise<{ deletedInvestments: number; deletedRedemptions: number; deletedHoldings: number }> {
    const { ownerId, goalId, schemeName, folioNumber } = params;
    const cleanScheme = String(schemeName ?? '').trim();
    const cleanFolio = String(folioNumber ?? '').trim();
    if (!goalId || !cleanScheme || !cleanFolio) {
      throw new Error('goalId, schemeName, and folioNumber are required');
    }

    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(goalId)) {
        return { deletedInvestments: 0, deletedRedemptions: 0, deletedHoldings: 0 };
      }
      const oid = new mongoose.Types.ObjectId(goalId);
      const matchFilter = {
        ownerId,
        goalId: oid,
        schemeName: cleanScheme,
        folioNumber: cleanFolio,
      };
      const [invRes, redRes, holdRes] = await Promise.all([
        InvestmentModel.deleteMany(matchFilter),
        RedemptionModel.deleteMany(matchFilter),
        HoldingModel.deleteMany(matchFilter),
        FolioGoalMappingModel.deleteMany({
          ownerId,
          defaultGoalId: oid,
          schemeName: cleanScheme,
          folioNumber: cleanFolio,
        }),
      ]);
      await this.alignGoalsAfterImport([goalId], ownerId);
      return {
        deletedInvestments: invRes.deletedCount ?? 0,
        deletedRedemptions: redRes.deletedCount ?? 0,
        deletedHoldings: holdRes.deletedCount ?? 0,
      };
    }

    const store = readLocalStore();
    const key = makeHoldingKey(goalId, cleanScheme, cleanFolio);
    const invBefore = store.investments.length;
    const redBefore = store.redemptions.length;
    const holdBefore = store.holdings.length;

    store.investments = store.investments.filter(
      (i) =>
        !(
          (i.ownerId ?? DEFAULT_OWNER_ID) === ownerId &&
          makeHoldingKey(i.goalId, i.schemeName, i.folioNumber) === key
        )
    );
    store.redemptions = store.redemptions.filter(
      (r) =>
        !(
          (((r as RedemptionDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId &&
          makeHoldingKey(r.goalId, r.schemeName, r.folioNumber) === key
        )
    );
    store.holdings = store.holdings.filter(
      (h) =>
        !(
          (((h as HoldingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId &&
          makeHoldingKey(h.goalId, h.schemeName, h.folioNumber) === key
        )
    );
    store.folioGoalMappings = store.folioGoalMappings.filter(
      (m) =>
        !(
          (((m as FolioGoalMappingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) ===
            ownerId &&
          m.defaultGoalId === goalId &&
          m.schemeName.trim().toLowerCase() === cleanScheme.toLowerCase() &&
          m.folioNumber.trim().toLowerCase() === cleanFolio.toLowerCase()
        )
    );

    writeLocalStore(store);
    await this.alignGoalsAfterImport([goalId], ownerId);
    return {
      deletedInvestments: invBefore - store.investments.length,
      deletedRedemptions: redBefore - store.redemptions.length,
      deletedHoldings: holdBefore - store.holdings.length,
    };
  },

  // --- HOLDINGS VALUATIONS ---
  async listHoldings(ownerId: string = DEFAULT_OWNER_ID): Promise<HoldingDoc[]> {
    if (isMongoConnected()) {
      const docs = await HoldingModel.find({ ownerId }).lean();
      return docs.map(serializeHolding);
    }
    return readLocalStore().holdings.filter(
      (h) => (((h as HoldingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId
    );
  },

  async upsertHoldingFromTx(params: {
    ownerId?: string;
    goalId: string;
    fundHouse: string;
    fundType: FundType;
    category: string;
    schemeName: string;
    folioNumber: string;
    isin: string;
    nav: number;
  }): Promise<void> {
    if (!isMongoConnected()) return;
    const ownerId = params.ownerId ?? DEFAULT_OWNER_ID;
    await HoldingModel.findOneAndUpdate(
      {
        ownerId,
        goalId: new mongoose.Types.ObjectId(params.goalId),
        schemeName: params.schemeName,
        folioNumber: params.folioNumber,
      },
      {
        $setOnInsert: {
          ownerId,
          fundHouse: params.fundHouse,
          fundType: params.fundType,
          category: params.category,
          isin: params.isin,
          status: 'ACTIVE',
          notes: '',
        },
        ...(params.nav > 0 ? { $set: { currentNav: params.nav } } : {}),
      },
      { upsert: true }
    );
  },

  upsertHoldingInStore(
    store: FullStoreState,
    params: {
      ownerId?: string;
      goalId: string;
      fundHouse: string;
      fundType: FundType;
      category: string;
      schemeName: string;
      folioNumber: string;
      isin: string;
      nav: number;
    }
  ): void {
    const ownerId = params.ownerId ?? DEFAULT_OWNER_ID;
    const targetKey = makeHoldingKey(params.goalId, params.schemeName, params.folioNumber);
    const existing = store.holdings.find(
      (h) =>
        (((h as HoldingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId &&
        makeHoldingKey(h.goalId, h.schemeName, h.folioNumber) === targetKey
    );
    const now = new Date().toISOString();
    if (existing) {
      if (params.nav > 0) existing.currentNav = params.nav;
      existing.updatedAt = now;
    } else {
      store.holdings.push({
        _id: newId(),
        ownerId,
        goalId: params.goalId,
        fundHouse: params.fundHouse,
        fundType: params.fundType,
        category: params.category,
        schemeName: params.schemeName,
        folioNumber: params.folioNumber,
        isin: params.isin,
        currentNav: params.nav > 0 ? params.nav : 1,
        currentValueOverride: null,
        status: 'ACTIVE',
        notes: '',
        updatedAt: now,
      } as HoldingDoc);
    }
  },

  async upsertHoldingValuation(
    input: Partial<HoldingDoc>,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<HoldingDoc> {
    const goalId = String(input.goalId ?? '');
    const schemeName = String(input.schemeName ?? '').trim();
    const folioNumber = String(input.folioNumber ?? '').trim();

    if (isMongoConnected()) {
      const updated = await HoldingModel.findOneAndUpdate(
        {
          ownerId,
          goalId: new mongoose.Types.ObjectId(goalId),
          schemeName,
          folioNumber,
        },
        {
          $set: {
            ownerId,
            fundHouse: input.fundHouse ?? '',
            fundType: input.fundType ?? 'EQUITY',
            category: input.category ?? 'General',
            isin: input.isin ?? '',
            currentNav: Number(input.currentNav ?? 0),
            currentValueOverride:
              input.currentValueOverride !== undefined ? input.currentValueOverride : null,
            status: input.status ?? 'ACTIVE',
            notes: input.notes ?? '',
          },
        },
        { upsert: true, new: true }
      ).lean();
      return serializeHolding(updated);
    }

    const store = readLocalStore();
    const key = makeHoldingKey(goalId, schemeName, folioNumber);
    const idx = store.holdings.findIndex(
      (h) =>
        (((h as HoldingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId &&
        makeHoldingKey(h.goalId, h.schemeName, h.folioNumber) === key
    );
    const now = new Date().toISOString();
    if (idx !== -1) {
      store.holdings[idx] = {
        ...store.holdings[idx],
        ...input,
        currentNav: Number(input.currentNav ?? store.holdings[idx].currentNav),
        updatedAt: now,
      };
      writeLocalStore(store);
      return store.holdings[idx];
    }

    const created = {
      _id: newId(),
      ownerId,
      goalId,
      fundHouse: input.fundHouse ?? '',
      fundType: (input.fundType as FundType) ?? 'EQUITY',
      category: input.category ?? 'General',
      schemeName,
      folioNumber,
      isin: input.isin ?? '',
      currentNav: Number(input.currentNav ?? 1),
      currentValueOverride:
        input.currentValueOverride !== undefined ? input.currentValueOverride : null,
      status: input.status ?? 'ACTIVE',
      notes: input.notes ?? '',
      updatedAt: now,
    } as HoldingDoc;
    store.holdings.push(created);
    writeLocalStore(store);
    return created;
  },

  // --- FOLIO GOAL MAPPINGS ---
  async listFolioMappings(ownerId: string = DEFAULT_OWNER_ID): Promise<FolioGoalMappingDoc[]> {
    if (isMongoConnected()) {
      const docs = await FolioGoalMappingModel.find({ ownerId }).lean();
      return docs.map((d) => ({
        _id: String(d._id),
        folioNumber: String(d.folioNumber),
        isin: String(d.isin ?? ''),
        schemeName: String(d.schemeName),
        defaultGoalId: String(d.defaultGoalId),
        accountHolder: String(d.accountHolder ?? 'Primary'),
      }));
    }
    return readLocalStore().folioGoalMappings.filter(
      (m) =>
        (((m as FolioGoalMappingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) === ownerId
    );
  },

  async upsertFolioMapping(
    input: Omit<FolioGoalMappingDoc, '_id'>,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<FolioGoalMappingDoc> {
    if (isMongoConnected()) {
      const doc = await FolioGoalMappingModel.findOneAndUpdate(
        { ownerId, folioNumber: input.folioNumber, schemeName: input.schemeName },
        {
          $set: {
            ownerId,
            isin: input.isin,
            defaultGoalId: new mongoose.Types.ObjectId(input.defaultGoalId),
            accountHolder: input.accountHolder || 'Primary',
          },
        },
        { upsert: true, new: true }
      ).lean();
      return {
        _id: String(doc._id),
        folioNumber: String(doc.folioNumber),
        isin: String(doc.isin ?? ''),
        schemeName: String(doc.schemeName),
        defaultGoalId: String(doc.defaultGoalId),
        accountHolder: String(doc.accountHolder ?? 'Primary'),
      };
    }

    const store = readLocalStore();
    const idx = store.folioGoalMappings.findIndex(
      (m) =>
        (((m as FolioGoalMappingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) ===
          ownerId &&
        m.folioNumber.toLowerCase() === input.folioNumber.toLowerCase() &&
        m.schemeName.toLowerCase() === input.schemeName.toLowerCase()
    );
    if (idx !== -1) {
      store.folioGoalMappings[idx] = { ...store.folioGoalMappings[idx], ...input };
      writeLocalStore(store);
      return store.folioGoalMappings[idx];
    }
    const created = { _id: newId(), ownerId, ...input } as FolioGoalMappingDoc;
    store.folioGoalMappings.push(created);
    writeLocalStore(store);
    return created;
  },

  async deleteFolioMapping(id: string, ownerId: string = DEFAULT_OWNER_ID): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await FolioGoalMappingModel.findOneAndDelete({ _id: id, ownerId });
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.folioGoalMappings.length;
    store.folioGoalMappings = store.folioGoalMappings.filter(
      (m) =>
        !(
          m._id === id &&
          (((m as FolioGoalMappingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) ===
            ownerId
        )
    );
    if (store.folioGoalMappings.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- SNAPSHOTS ---
  async listSnapshots(ownerId: string = DEFAULT_OWNER_ID): Promise<PortfolioSnapshotDoc[]> {
    if (isMongoConnected()) {
      const docs = await PortfolioSnapshotModel.find({ ownerId }).sort({ year: -1 }).lean();
      return docs.map((d) => ({
        _id: String(d._id),
        year: Number(d.year),
        label: String(d.label),
        snapshotDate: String(d.snapshotDate),
        existingCorpus: Number(d.existingCorpus ?? 0),
        currentYearInvestment: Number(d.currentYearInvestment ?? 0),
        currentValue: Number(d.currentValue ?? 0),
        gains: Number(d.gains ?? 0),
        gainPercent: Number(d.gainPercent ?? 0),
        benchmarkReturnPercent: Number(d.benchmarkReturnPercent ?? 10),
        targetCorpus: Number(d.targetCorpus ?? 0),
        goalFundingRatio: Number(d.goalFundingRatio ?? 0),
        notes: String(d.notes ?? ''),
        holdings: Array.isArray(d.holdings) ? d.holdings : [],
      }));
    }
    return [...readLocalStore().portfolioSnapshots]
      .filter(
        (s) =>
          (((s as PortfolioSnapshotDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) ===
          ownerId
      )
      .sort((a, b) => b.year - a.year);
  },

  async createSnapshotFromCurrentPortfolio(
    params: {
      year: number;
      label: string;
      benchmarkReturnPercent: number;
      notes: string;
    },
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<PortfolioSnapshotDoc> {
    const dashboard = await this.getDashboardSummary(ownerId);
    const investments = await this.listInvestments(undefined, ownerId);
    const yearStr = String(params.year);

    const executedInvestments = investments.filter(isExecutedInvestment);
    const currentYearInvestment = executedInvestments
      .filter((i) => i.date.startsWith(yearStr))
      .reduce((sum, i) => sum + i.amount, 0);

    const existingCorpus = Math.max(0, dashboard.totalNetInvested - currentYearInvestment);
    const currentValue = dashboard.totalCurrentValue;
    const gains = currentValue - (existingCorpus + currentYearInvestment);
    const denom = existingCorpus + currentYearInvestment;
    const gainPercent = denom > 0 ? Number(((gains / denom) * 100).toFixed(2)) : 0;

    const targetCorpus = dashboard.goalSummaries.reduce(
      (sum, g) => sum + g.minimumCorpusRequiredToday,
      0
    );
    const goalFundingRatio =
      targetCorpus > 0 ? Number(((currentValue / targetCorpus) * 100).toFixed(1)) : 100;

    const snapshotHoldings = dashboard.holdings
      .filter((h) => h.status === 'ACTIVE')
      .map((h) => {
        const yearInvested = executedInvestments
          .filter(
            (i) =>
              i.date.startsWith(yearStr) &&
              i.goalId === h.goalId &&
              i.schemeName === h.schemeName &&
              i.folioNumber === h.folioNumber
          )
          .reduce((s, i) => s + i.amount, 0);
        return {
          goalId: h.goalId,
          goalName: h.goalName,
          schemeName: h.schemeName,
          fundType: h.fundType,
          existingInvested: Math.max(0, h.netInvested - yearInvested),
          currentYearInvested: yearInvested,
          currentValue: h.currentValue,
          gains: h.unrealizedGains,
          benchmarkReturnPercent: params.benchmarkReturnPercent,
        };
      });

    const payload = {
      year: params.year,
      label: params.label || `FY ${params.year} Annual Audit`,
      snapshotDate: new Date().toISOString().slice(0, 10),
      existingCorpus: Math.round(existingCorpus),
      currentYearInvestment: Math.round(currentYearInvestment),
      currentValue: Math.round(currentValue),
      gains: Math.round(gains),
      gainPercent,
      benchmarkReturnPercent: params.benchmarkReturnPercent,
      targetCorpus: Math.round(targetCorpus),
      goalFundingRatio,
      notes: params.notes || '',
      holdings: snapshotHoldings,
    };

    if (isMongoConnected()) {
      const created = await PortfolioSnapshotModel.create({ ...payload, ownerId });
      return { _id: String(created._id), ...payload };
    }

    const store = readLocalStore();
    const doc = { _id: newId(), ownerId, ...payload } as PortfolioSnapshotDoc;
    store.portfolioSnapshots.unshift(doc);
    writeLocalStore(store);
    return doc;
  },

  async deleteSnapshot(id: string, ownerId: string = DEFAULT_OWNER_ID): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await PortfolioSnapshotModel.findOneAndDelete({ _id: id, ownerId });
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.portfolioSnapshots.length;
    store.portfolioSnapshots = store.portfolioSnapshots.filter(
      (s) =>
        !(
          s._id === id &&
          (((s as PortfolioSnapshotDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) ===
            ownerId
        )
    );
    if (store.portfolioSnapshots.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- USER SETTINGS ---
  async getSettings(ownerId: string = DEFAULT_OWNER_ID): Promise<UserSettingsDoc> {
    if (isMongoConnected()) {
      let doc = await UserSettingsModel.findOne({ ownerId }).lean();
      if (!doc) {
        const created = await UserSettingsModel.create({ ownerId });
        doc = created.toObject();
      }
      return {
        _id: String(doc._id),
        currencyFormat: doc.currencyFormat ?? 'COMPACT',
        defaultDriftThreshold: Number(doc.defaultDriftThreshold ?? 5),
        preferredModel: String(doc.preferredModel ?? 'gemini-4-hydrogen'),
        theme: doc.theme === 'dark' ? 'dark' : 'light',
        updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
      };
    }
    return readLocalStore().userSettings;
  },

  async updateSettings(
    patch: Partial<UserSettingsDoc>,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<UserSettingsDoc> {
    const safePatch: Partial<UserSettingsDoc> = {};
    if (patch.currencyFormat === 'COMPACT' || patch.currencyFormat === 'FULL') {
      safePatch.currencyFormat = patch.currencyFormat;
    }
    if (patch.defaultDriftThreshold !== undefined) {
      safePatch.defaultDriftThreshold = Math.max(1, Math.min(25, Number(patch.defaultDriftThreshold)));
    }
    if (
      patch.preferredModel === 'gemini-4-hydrogen' ||
      patch.preferredModel === 'gemini-3.5-flash-lite'
    ) {
      safePatch.preferredModel = patch.preferredModel;
    }
    if (patch.theme === 'light' || patch.theme === 'dark') {
      safePatch.theme = patch.theme;
    }

    if (isMongoConnected()) {
      const updated = await UserSettingsModel.findOneAndUpdate(
        { ownerId },
        { $set: { ...safePatch, ownerId } },
        { upsert: true, new: true }
      ).lean();
      return {
        _id: String(updated._id),
        currencyFormat: updated.currencyFormat ?? 'COMPACT',
        defaultDriftThreshold: Number(updated.defaultDriftThreshold ?? 5),
        preferredModel: String(updated.preferredModel ?? 'gemini-4-hydrogen'),
        theme: updated.theme === 'dark' ? 'dark' : 'light',
        updatedAt: new Date().toISOString(),
      };
    }

    const store = readLocalStore();
    store.userSettings = {
      ...store.userSettings,
      ...safePatch,
      updatedAt: new Date().toISOString(),
    };
    writeLocalStore(store);
    return store.userSettings;
  },

  // --- ANNUAL INFLOW AGGREGATION (Executed transactions only; never counts PENDING/MISSED/SKIPPED) ---
  async getActualAnnualInflowsByGoal(
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<Record<string, Record<number, number>>> {
    const map: Record<string, Record<number, number>> = {};

    if (isMongoConnected()) {
      const pipeline = [
        {
          $match: {
            ownerId,
            $or: [
              { executionStatus: { $exists: false } },
              { executionStatus: 'EXECUTED' },
            ],
          },
        },
        {
          $group: {
            _id: {
              goalId: '$goalId',
              year: { $year: '$date' },
            },
            totalAmount: { $sum: '$amount' },
          },
        },
      ];
      const rows = await InvestmentModel.aggregate(pipeline);
      for (const row of rows) {
        const gid = String(row._id.goalId);
        const yr = Number(row._id.year);
        if (!map[gid]) map[gid] = {};
        map[gid][yr] = Number(row.totalAmount || 0);
      }
      return map;
    }

    const investments = readLocalStore().investments.filter(
      (i) => (i.ownerId ?? DEFAULT_OWNER_ID) === ownerId
    );
    for (const inv of investments) {
      if (!isExecutedInvestment(inv)) continue;
      const yr = Number(inv.date.slice(0, 4));
      if (!Number.isFinite(yr)) continue;
      if (!map[inv.goalId]) map[inv.goalId] = {};
      map[inv.goalId][yr] = (map[inv.goalId][yr] ?? 0) + inv.amount;
    }
    return map;
  },

  // --- DASHBOARD AGGREGATION ---
  async getDashboardSummary(ownerId: string = DEFAULT_OWNER_ID): Promise<DashboardSummary> {
    const [goals, investments, redemptions, holdingsValuations, inflowsByGoal, sipSchedules] =
      await Promise.all([
        this.listGoals(ownerId),
        this.listInvestments(undefined, ownerId),
        this.listRedemptions(undefined, ownerId),
        this.listHoldings(ownerId),
        this.getActualAnnualInflowsByGoal(ownerId),
        this.listSipSchedules(ownerId),
      ]);

    const computedHoldings = calculateFifoHoldings({
      goals,
      investments,
      redemptions,
      holdingsValuations,
    });

    const totalNetInvested = computedHoldings.reduce((s, h) => s + h.netInvested, 0);
    const totalCurrentValue = computedHoldings.reduce((s, h) => s + h.currentValue, 0);
    const totalRealizedGains = computedHoldings.reduce((s, h) => s + h.realizedGains, 0);
    const totalUnrealizedGains = computedHoldings.reduce((s, h) => s + h.unrealizedGains, 0);
    const totalGains = totalRealizedGains + totalUnrealizedGains;
    const overallReturnPercent =
      totalNetInvested > 0 ? Number(((totalGains / totalNetInvested) * 100).toFixed(2)) : 0;

    const equityValue = computedHoldings
      .filter((h) => h.status === 'ACTIVE' && isEquityFundType(h.fundType))
      .reduce((s, h) => s + h.currentValue, 0);
    const debtValue = computedHoldings
      .filter((h) => h.status === 'ACTIVE' && !isEquityFundType(h.fundType))
      .reduce((s, h) => s + h.currentValue, 0);

    const activeTotal = equityValue + debtValue;
    const equityPercent = activeTotal > 0 ? Number(((equityValue / activeTotal) * 100).toFixed(1)) : 0;
    const debtPercent = activeTotal > 0 ? Number((100 - equityPercent).toFixed(1)) : 0;

    const currentYear = new Date().getFullYear();
    const todayIso = new Date().toISOString().slice(0, 10);
    const goalSummaries: GoalHealthSummary[] = goals.map((goal) => {
      const gHoldings = computedHoldings.filter((h) => h.goalId === goal._id);
      const gNetInvested = gHoldings.reduce((s, h) => s + h.netInvested, 0);
      const gCurrentValue = gHoldings.reduce((s, h) => s + h.currentValue, 0);
      const gEq = gHoldings
        .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'EQUITY')
        .reduce((s, h) => s + h.currentValue, 0);
      const gDt = gHoldings
        .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'DEBT')
        .reduce((s, h) => s + h.currentValue, 0);
      const gRealized = gHoldings.reduce((s, h) => s + h.realizedGains, 0);
      const gUnrealized = gHoldings.reduce((s, h) => s + h.unrealizedGains, 0);
      const gRetPct =
        gNetInvested > 0
          ? Number((((gRealized + gUnrealized) / gNetInvested) * 100).toFixed(2))
          : 0;

      const actualAnnualInflows = goal.startDate
        ? aggregateGoalAnnualInflows(goal, investments)
        : (inflowsByGoal[goal._id] ?? {});

      const projection = calculateGoalProjection({
        goal,
        actualAnnualInflowsByYear: actualAnnualInflows,
        actualEquityValue: gEq,
        actualDebtValue: gDt,
        currentYear,
      });

      const currentRow =
        projection.rows.find((r) =>
          r.periodStartDate && r.periodEndDate
            ? todayIso >= r.periodStartDate && todayIso <= r.periodEndDate
            : r.year === currentYear
        ) ?? projection.rows[0];

      return {
        goalId: goal._id,
        goalName: goal.name,
        goalType: goal.type,
        targetYear: goal.targetYear,
        startDate: projection.timeline?.startDate ?? goal.startDate,
        endDate: projection.timeline?.endDate ?? goal.endDate,
        durationMonths: projection.timeline?.durationMonths ?? goal.durationMonths,
        investmentMonths: projection.timeline?.investmentMonths ?? goal.durationMonths,
        netInvested: Math.round(gNetInvested),
        currentValue: Math.round(gCurrentValue),
        equityValue: Math.round(gEq),
        debtValue: Math.round(gDt),
        actualEquityPercent: projection.rebalancing.actualEquityPercent,
        targetEquityPercent: projection.rebalancing.targetEquityPercent,
        driftPercent: projection.rebalancing.driftPercent,
        driftAlert: projection.rebalancing.driftAlert,
        realizedGains: Math.round(gRealized),
        unrealizedGains: Math.round(gUnrealized),
        returnPercent: gRetPct,
        minimumCorpusRequiredToday: currentRow?.minimumCorpusRequired ?? 0,
        fundingRatio: projection.currentFundingRatio,
        plannedMonthlySip: currentRow?.plannedMonthlySip ?? 0,
        actualMonthlySip: currentRow?.actualMonthlySip ?? 0,
      };
    });

    const totalRequiredToday = goalSummaries.reduce((s, g) => s + g.minimumCorpusRequiredToday, 0);
    const overallFundingRatio =
      totalRequiredToday > 0
        ? Number(((totalCurrentValue / totalRequiredToday) * 100).toFixed(1))
        : 100;

    // Fund house exposure
    const fhMap = new Map<string, { currentValue: number; netInvested: number }>();
    for (const h of computedHoldings) {
      if (h.status !== 'ACTIVE' || h.currentValue <= 0) continue;
      const cur = fhMap.get(h.fundHouse) ?? { currentValue: 0, netInvested: 0 };
      cur.currentValue += h.currentValue;
      cur.netInvested += h.netInvested;
      fhMap.set(h.fundHouse, cur);
    }
    const fundHouseExposure = Array.from(fhMap.entries())
      .map(([fundHouse, v]) => ({
        fundHouse,
        currentValue: Math.round(v.currentValue),
        netInvested: Math.round(v.netInvested),
        sharePercent:
          totalCurrentValue > 0
            ? Number(((v.currentValue / totalCurrentValue) * 100).toFixed(1))
            : 0,
      }))
      .sort((a, b) => b.currentValue - a.currentValue);

    const pendingScheduledSipCount = investments.filter(
      (inv) => inv.executionStatus === 'PENDING'
    ).length;
    const activeMonthlySipCommitments = sipSchedules
      .filter((s) => s.status === 'ACTIVE')
      .reduce((sum, s) => sum + getMonthlyEquivalentSipAmount(s.amount, s.frequency), 0);

    return {
      storageMode: this.storageMode(),
      totalNetInvested: Math.round(totalNetInvested),
      totalCurrentValue: Math.round(totalCurrentValue),
      totalRealizedGains: Math.round(totalRealizedGains),
      totalUnrealizedGains: Math.round(totalUnrealizedGains),
      totalGains: Math.round(totalGains),
      overallReturnPercent,
      overallFundingRatio,
      equityValue: Math.round(equityValue),
      debtValue: Math.round(debtValue),
      equityPercent,
      debtPercent,
      goalsCount: goals.length,
      driftAlertCount: goalSummaries.filter((g) => g.driftAlert).length,
      pendingScheduledSipCount,
      activeMonthlySipCommitments,
      goalSummaries,
      fundHouseExposure,
      holdings: computedHoldings,
    };
  },

  async getGoalProjection(
    goalId: string,
    ownerId: string = DEFAULT_OWNER_ID
  ): Promise<GoalProjectionResult | null> {
    const goal = await this.getGoal(goalId, ownerId);
    if (!goal) return null;

    const [investments, redemptions, holdingsValuations, inflowsByGoal] = await Promise.all([
      this.listInvestments(goalId, ownerId),
      this.listRedemptions(goalId, ownerId),
      this.listHoldings(ownerId),
      this.getActualAnnualInflowsByGoal(ownerId),
    ]);

    const computedHoldings = calculateFifoHoldings({
      goals: [goal],
      investments,
      redemptions,
      holdingsValuations: holdingsValuations.filter((h) => h.goalId === goalId),
    });

    const actualEquityValue = computedHoldings
      .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'EQUITY')
      .reduce((s, h) => s + h.currentValue, 0);
    const actualDebtValue = computedHoldings
      .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'DEBT')
      .reduce((s, h) => s + h.currentValue, 0);

    const actualAnnualInflows = goal.startDate
      ? aggregateGoalAnnualInflows(goal, investments)
      : (inflowsByGoal[goalId] ?? {});

    return calculateGoalProjection({
      goal,
      actualAnnualInflowsByYear: actualAnnualInflows,
      actualEquityValue,
      actualDebtValue,
      currentYear: new Date().getFullYear(),
    });
  },

  // --- DEDUPLICATION INDEX LOOKUP FOR CAMS IMPORT ---
  async getExistingTransactionFingerprints(ownerId: string = DEFAULT_OWNER_ID): Promise<Set<string>> {
    const [investments, redemptions] = await Promise.all([
      this.listInvestments(undefined, ownerId),
      this.listRedemptions(undefined, ownerId),
    ]);
    const set = new Set<string>();
    for (const inv of investments) set.add(buildDedupFingerprint(inv));
    for (const red of redemptions) set.add(buildDedupFingerprint(red));
    return set;
  },

  // --- TRANSACTIONAL INDIVIDUAL CAMS IMPORT + AUTOMATIC SIP RECONCILIATION ---
  async bulkImportCamsRows(params: {
    rows: Array<{
      date: string;
      goalId: string;
      fundHouse: string;
      fundType: FundType;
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
      fundType: FundType;
      category: string;
      schemeName: string;
      folioNumber: string;
      isin: string;
      latestNav: number;
      closingUnits: number;
      marketValue: number;
    }>;
    rememberMappings: boolean;
  }, ownerId: string = DEFAULT_OWNER_ID): Promise<CamsImportResult> {
    const importBatchId = `cams-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const portfolioValuations = Array.isArray(params.portfolios) ? params.portfolios : [];

    // Load live records scoped to ownerId to enforce server-side idempotency & intelligent SIP reconciliation
    const [existingInvestments, existingRedemptions, existingSchedules, existingGoals] =
      await Promise.all([
        this.listInvestments(undefined, ownerId),
        this.listRedemptions(undefined, ownerId),
        this.listSipSchedules(ownerId),
        this.listGoals(ownerId),
      ]);

    const seenFingerprints = new Set<string>();
    const seenRefs = new Set<string>();
    for (const inv of existingInvestments) {
      seenFingerprints.add(buildCamsDedupKey(inv));
      if (inv.externalRef) seenRefs.add(inv.externalRef.trim().toUpperCase());
    }
    for (const red of existingRedemptions) {
      seenFingerprints.add(buildCamsDedupKey(red));
    }

    let skippedDuplicatesCount = 0;
    const dedupedRows: typeof params.rows = [];
    for (const r of params.rows) {
      const normalizedRef = (
        r.externalRef || extractReferenceIdFromDescription(r.description)
      )
        .trim()
        .toUpperCase();
      const fp = buildCamsDedupKey({
        date: r.date,
        folioNumber: r.folioNumber,
        schemeName: r.schemeName,
        amount: r.amount,
        units: r.units,
        externalRef: normalizedRef || undefined,
      });

      if ((normalizedRef && seenRefs.has(normalizedRef)) || seenFingerprints.has(fp)) {
        skippedDuplicatesCount += 1;
        continue;
      }
      seenFingerprints.add(fp);
      if (normalizedRef) seenRefs.add(normalizedRef);
      dedupedRows.push({
        ...r,
        externalRef: normalizedRef || undefined,
        rawDescription: r.rawDescription || r.description || '',
      });
    }

    const invRows = dedupedRows.filter((r) => r.targetCollection === 'investments');
    const redRows = dedupedRows.filter((r) => r.targetCollection === 'redemptions');

    // Run SIP reconciliation engine on incoming individual investment rows
    const reconInputRows: ExtractedCamsRow[] = invRows.map((r, idx) => ({
      tempId: `imp-${idx}`,
      portfolioKey: `${r.folioNumber.toLowerCase()}::${r.schemeName.toLowerCase()}`,
      date: toIsoDate(r.date),
      folioNumber: r.folioNumber,
      isin: r.isin,
      fundHouse: r.fundHouse,
      schemeName: r.schemeName,
      fundType: r.fundType,
      category: r.category,
      transactionType: (isCamsRowSip(r)
        ? 'SIP'
        : r.transactionType === 'SWITCH_IN'
          ? 'SWITCH_IN'
          : 'PURCHASE') as ExtractedCamsRow['transactionType'],
      targetCollection: 'investments',
      amount: Math.abs(Number(r.amount) || 0),
      units: Math.abs(Number(r.units) || 0),
      nav: Math.abs(Number(r.nav) || 0),
      description: r.description,
      externalRef: r.externalRef,
      suggestedGoalId: r.goalId,
      goalMappingSource: 'FOLIO_MAP',
      isDuplicate: false,
      selected: true,
    }));

    const reconciliation = reconcileCamsRowsWithSchedules({
      rows: reconInputRows,
      sipSchedules: existingSchedules,
      existingInvestments,
      goals: existingGoals,
    });

    // Pool of existing PENDING scheduled SIP IDs per `${sipScheduleId}::${YYYY-MM}` so we consume each at most once
    const availablePendingByKey = new Map<string, string[]>();
    for (const s of reconciliation.scheduleSummaries) {
      availablePendingByKey.set(s.key, [...s.pendingInvestmentIds]);
    }

    // Deduplicate mappings to persist
    const mappingPairs = new Map<
      string,
      { folioNumber: string; isin: string; schemeName: string; defaultGoalId: string }
    >();
    if (params.rememberMappings) {
      for (const r of dedupedRows) {
        if (r.folioNumber && r.schemeName && r.goalId) {
          const mk = `${r.folioNumber.toLowerCase()}::${r.schemeName.toLowerCase()}`;
          mappingPairs.set(mk, {
            folioNumber: r.folioNumber,
            isin: r.isin,
            schemeName: r.schemeName,
            defaultGoalId: r.goalId,
          });
        }
      }
      for (const p of portfolioValuations) {
        if (p.folioNumber && p.schemeName && p.goalId) {
          const mk = `${p.folioNumber.toLowerCase()}::${p.schemeName.toLowerCase()}`;
          mappingPairs.set(mk, {
            folioNumber: p.folioNumber,
            isin: p.isin,
            schemeName: p.schemeName,
            defaultGoalId: p.goalId,
          });
        }
      }
    }

    let investmentsInserted = 0;
    let reconciledPendingCount = 0;
    let insertedSipCount = 0;
    let insertedAdditionalCount = 0;
    let totalInvestedAmount = 0;

    if (isMongoConnected()) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const toInsert: Array<Record<string, unknown>> = [];

          for (let i = 0; i < invRows.length; i++) {
            const r = invRows[i];
            const match = reconciliation.rowMatches[`imp-${i}`];
            const effectiveScheduleId = r.matchedSipScheduleId || match?.matchedSipScheduleId || undefined;
            const effectiveMonth = r.reconciledMonth || match?.reconciledMonth || toIsoDate(r.date).slice(0, 7);
            const effectiveStatus = r.reconciliationStatus || match?.reconciliationStatus || (isCamsRowSip(r) ? 'UNMATCHED_SIP' : 'ADDITIONAL_INVESTMENT');
            const effectiveTxType = ['SIP', 'PURCHASE', 'SWITCH_IN', 'OPENING_BALANCE'].includes(r.transactionType)
              ? r.transactionType
              : match?.isSip
                ? 'SIP'
                : 'PURCHASE';
            const cleanAmt = Math.abs(Number(r.amount) || 0);
            const cleanUnits = Math.abs(Number(r.units) || 0);
            const cleanNav = Math.abs(Number(r.nav) || 0);
            totalInvestedAmount += cleanAmt;

            const isMatchedSip = Boolean(effectiveScheduleId && match?.isSip);
            if (isMatchedSip) insertedSipCount += 1;
            else if (effectiveStatus === 'ADDITIONAL_INVESTMENT') insertedAdditionalCount += 1;
            else insertedSipCount += 1;

            const schedKey = isMatchedSip ? `${effectiveScheduleId}::${effectiveMonth}` : '';
            const pendingPool = schedKey ? availablePendingByKey.get(schedKey) : undefined;
            const pendingIdToReconcile = pendingPool && pendingPool.length > 0 ? pendingPool.shift() : undefined;

            if (pendingIdToReconcile) {
              // Update existing PENDING scheduled installment with actual CAMS execution values
              await InvestmentModel.updateOne(
                { _id: new mongoose.Types.ObjectId(pendingIdToReconcile), ownerId },
                {
                  $set: {
                    date: new Date(r.date),
                    amount: cleanAmt,
                    units: cleanUnits,
                    nav: cleanNav,
                    isin: r.isin,
                    fundHouse: r.fundHouse,
                    fundType: r.fundType,
                    category: r.category,
                    source: 'CAMS_AI',
                    executionStatus: 'EXECUTED',
                    reconciliationStatus: effectiveStatus,
                    reconciledMonth: effectiveMonth,
                    importBatchId,
                    notes: r.description || 'Reconciled from CAMS import',
                    rawDescription: r.rawDescription || r.description || '',
                    ...(r.externalRef ? { externalRef: r.externalRef } : {}),
                  },
                  $push: {
                    auditTrail: {
                      timestamp: nowIso,
                      action: 'RECONCILED_FROM_CAMS',
                      note: `Actual ₹${Math.round(cleanAmt).toLocaleString('en-IN')} (${cleanUnits.toFixed(4)} units @ ₹${cleanNav.toFixed(2)}) · ${effectiveStatus}`,
                    },
                  },
                },
                { session }
              );
              reconciledPendingCount += 1;
            } else {
              // Insert individual transaction document (leave scheduledDate undefined so multi-installment months never collide with unique scheduler index)
              toInsert.push({
                ownerId,
                date: new Date(r.date),
                goalId: new mongoose.Types.ObjectId(r.goalId),
                fundHouse: r.fundHouse,
                fundType: r.fundType,
                category: r.category,
                schemeName: r.schemeName,
                folioNumber: r.folioNumber,
                isin: r.isin,
                transactionType: effectiveTxType,
                amount: cleanAmt,
                units: cleanUnits,
                nav: cleanNav,
                accountHolder: 'Primary',
                notes: r.description || 'Imported via CAMS',
                rawDescription: r.rawDescription || r.description || '',
                source: 'CAMS_AI',
                executionStatus: 'EXECUTED',
                reconciliationStatus: effectiveStatus,
                reconciledMonth: effectiveMonth,
                ...(effectiveScheduleId ? { sipScheduleId: effectiveScheduleId } : {}),
                ...(r.externalRef ? { externalRef: r.externalRef } : {}),
                importBatchId,
                auditTrail: [
                  {
                    timestamp: nowIso,
                    action: isMatchedSip ? 'IMPORTED_SIP_RECONCILED' : 'IMPORTED_INDIVIDUAL_CAMS',
                    note: `${effectiveStatus}${effectiveScheduleId ? ` · Schedule ${effectiveScheduleId}` : ''}${r.externalRef ? ` · Ref ${r.externalRef}` : ''}`,
                  },
                ],
              });
              investmentsInserted += 1;
            }
          }

          if (toInsert.length > 0) {
            await InvestmentModel.insertMany(toInsert, { session });
          }

          if (redRows.length > 0) {
            await RedemptionModel.insertMany(
              redRows.map((r) => ({
                ownerId,
                date: new Date(r.date),
                goalId: new mongoose.Types.ObjectId(r.goalId),
                fundHouse: r.fundHouse,
                fundType: r.fundType,
                category: r.category,
                schemeName: r.schemeName,
                folioNumber: r.folioNumber,
                isin: r.isin,
                transactionType: r.transactionType === 'SWITCH_OUT' ? 'SWITCH_OUT' : 'REDEMPTION',
                amount: Math.abs(Number(r.amount) || 0),
                units: Math.abs(Number(r.units) || 0),
                nav: Math.abs(Number(r.nav) || 0),
                realizedGains: 0,
                reason: r.description || 'Imported via CAMS AI',
                source: 'CAMS_AI',
                importBatchId,
              })),
              { session }
            );
          }

          for (const r of [...invRows, ...redRows]) {
            await HoldingModel.findOneAndUpdate(
              {
                ownerId,
                goalId: new mongoose.Types.ObjectId(r.goalId),
                schemeName: r.schemeName,
                folioNumber: r.folioNumber,
              },
              {
                $setOnInsert: {
                  ownerId,
                  fundHouse: r.fundHouse,
                  fundType: r.fundType,
                  category: r.category,
                  isin: r.isin,
                  status: 'ACTIVE',
                  notes: '',
                },
                ...(r.nav > 0 ? { $set: { currentNav: Math.abs(Number(r.nav)) } } : {}),
              },
              { upsert: true, session }
            );
          }

          // Apply authoritative closing NAV / valuation from CAMS portfolio summary
          for (const p of portfolioValuations) {
            if (!p.goalId || !p.schemeName || !p.folioNumber) continue;
            await HoldingModel.findOneAndUpdate(
              {
                ownerId,
                goalId: new mongoose.Types.ObjectId(p.goalId),
                schemeName: p.schemeName,
                folioNumber: p.folioNumber,
              },
              {
                $set: {
                  ownerId,
                  fundHouse: p.fundHouse,
                  fundType: p.fundType,
                  category: p.category,
                  isin: p.isin,
                  ...(p.latestNav > 0 ? { currentNav: Math.abs(Number(p.latestNav)) } : {}),
                  status: p.closingUnits > 0.0001 || p.marketValue > 0 ? 'ACTIVE' : 'REDEEMED',
                },
              },
              { upsert: true, session }
            );
          }

          for (const m of mappingPairs.values()) {
            await FolioGoalMappingModel.findOneAndUpdate(
              { ownerId, folioNumber: m.folioNumber, schemeName: m.schemeName },
              {
                $set: {
                  ownerId,
                  isin: m.isin,
                  defaultGoalId: new mongoose.Types.ObjectId(m.defaultGoalId),
                  accountHolder: 'Primary',
                },
              },
              { upsert: true, session }
            );
          }
        });
      } finally {
        await session.endSession();
      }

      const affectedGoalIds = Array.from(
        new Set(
          [...invRows, ...redRows, ...portfolioValuations]
            .map((x) => x.goalId)
            .filter((gid): gid is string => Boolean(gid))
        )
      );
      if (affectedGoalIds.length > 0) {
        await this.alignGoalsAfterImport(affectedGoalIds, ownerId);
      }

      return {
        importBatchId,
        investmentsInserted,
        redemptionsInserted: redRows.length,
        mappingsUpdated: mappingPairs.size,
        skippedDuplicatesCount,
        reconciledPendingCount,
        insertedSipCount,
        insertedAdditionalCount,
        totalInvestedAmount: Math.round(totalInvestedAmount),
        totalFulfilledSipAmount: reconciliation.totalFulfilledSipAmount,
        totalRemainingOutstandingSip: reconciliation.totalRemainingOutstandingSip,
        scheduleSummaries: reconciliation.scheduleSummaries,
      };
    }

    // Atomic JSON store transaction
    const store = readLocalStore();
    for (let i = 0; i < invRows.length; i++) {
      const r = invRows[i];
      const match = reconciliation.rowMatches[`imp-${i}`];
      const effectiveScheduleId = r.matchedSipScheduleId || match?.matchedSipScheduleId || undefined;
      const effectiveMonth = r.reconciledMonth || match?.reconciledMonth || toIsoDate(r.date).slice(0, 7);
      const effectiveStatus = r.reconciliationStatus || match?.reconciliationStatus || (isCamsRowSip(r) ? 'UNMATCHED_SIP' : 'ADDITIONAL_INVESTMENT');
      const effectiveTxType = (['SIP', 'PURCHASE', 'SWITCH_IN', 'OPENING_BALANCE'].includes(r.transactionType)
        ? r.transactionType
        : match?.isSip
          ? 'SIP'
          : 'PURCHASE') as InvestmentDoc['transactionType'];
      const cleanAmt = Math.abs(Number(r.amount) || 0);
      const cleanUnits = Math.abs(Number(r.units) || 0);
      const cleanNav = Math.abs(Number(r.nav) || 0);
      totalInvestedAmount += cleanAmt;

      const isMatchedSip = Boolean(effectiveScheduleId && match?.isSip);
      if (isMatchedSip) insertedSipCount += 1;
      else if (effectiveStatus === 'ADDITIONAL_INVESTMENT') insertedAdditionalCount += 1;
      else insertedSipCount += 1;

      const schedKey = isMatchedSip ? `${effectiveScheduleId}::${effectiveMonth}` : '';
      const pendingPool = schedKey ? availablePendingByKey.get(schedKey) : undefined;
      const pendingIdToReconcile = pendingPool && pendingPool.length > 0 ? pendingPool.shift() : undefined;
      const existingPendingIdx = pendingIdToReconcile
        ? store.investments.findIndex((x) => x._id === pendingIdToReconcile)
        : -1;

      if (existingPendingIdx !== -1) {
        const cur = store.investments[existingPendingIdx];
        store.investments[existingPendingIdx] = {
          ...cur,
          date: toIsoDate(r.date),
          amount: cleanAmt,
          units: cleanUnits,
          nav: cleanNav,
          isin: r.isin || cur.isin,
          fundHouse: r.fundHouse,
          fundType: r.fundType,
          category: r.category,
          source: 'CAMS_AI',
          executionStatus: 'EXECUTED',
          reconciliationStatus: effectiveStatus,
          reconciledMonth: effectiveMonth,
          importBatchId,
          notes: r.description || 'Reconciled from CAMS import',
          rawDescription: r.rawDescription || r.description || '',
          externalRef: r.externalRef,
          auditTrail: [
            ...(cur.auditTrail ?? []),
            {
              timestamp: nowIso,
              action: 'RECONCILED_FROM_CAMS',
              note: `Actual ₹${Math.round(cleanAmt).toLocaleString('en-IN')} (${cleanUnits.toFixed(4)} units @ ₹${cleanNav.toFixed(2)}) · ${effectiveStatus}`,
            },
          ],
        };
        reconciledPendingCount += 1;
      } else {
        store.investments.push({
          _id: newId(),
          ownerId,
          date: toIsoDate(r.date),
          goalId: r.goalId,
          fundHouse: r.fundHouse,
          fundType: r.fundType,
          category: r.category,
          schemeName: r.schemeName,
          folioNumber: r.folioNumber,
          isin: r.isin,
          transactionType: effectiveTxType,
          amount: cleanAmt,
          units: cleanUnits,
          nav: cleanNav,
          accountHolder: 'Primary',
          notes: r.description || 'Imported via CAMS',
          rawDescription: r.rawDescription || r.description || '',
          source: 'CAMS_AI',
          executionStatus: 'EXECUTED',
          reconciliationStatus: effectiveStatus,
          reconciledMonth: effectiveMonth,
          sipScheduleId: effectiveScheduleId,
          externalRef: r.externalRef,
          importBatchId,
          auditTrail: [
            {
              timestamp: nowIso,
              action: isMatchedSip ? 'IMPORTED_SIP_RECONCILED' : 'IMPORTED_INDIVIDUAL_CAMS',
              note: `${effectiveStatus}${effectiveScheduleId ? ` · Schedule ${effectiveScheduleId}` : ''}`,
            },
          ],
        });
        investmentsInserted += 1;
      }

      this.upsertHoldingInStore(store, {
        ownerId,
        goalId: r.goalId,
        fundHouse: r.fundHouse,
        fundType: r.fundType,
        category: r.category,
        schemeName: r.schemeName,
        folioNumber: r.folioNumber,
        isin: r.isin,
        nav: cleanNav,
      });
    }

    for (const r of redRows) {
      store.redemptions.push({
        _id: newId(),
        ownerId,
        date: toIsoDate(r.date),
        goalId: r.goalId,
        fundHouse: r.fundHouse,
        fundType: r.fundType,
        category: r.category,
        schemeName: r.schemeName,
        folioNumber: r.folioNumber,
        isin: r.isin,
        transactionType: r.transactionType === 'SWITCH_OUT' ? 'SWITCH_OUT' : 'REDEMPTION',
        amount: Math.abs(Number(r.amount) || 0),
        units: Math.abs(Number(r.units) || 0),
        nav: Math.abs(Number(r.nav) || 0),
        realizedGains: 0,
        reason: r.description || 'Imported via CAMS AI',
        source: 'CAMS_AI',
        importBatchId,
      } as RedemptionDoc);
    }

    // Apply authoritative closing NAV from CAMS portfolio summary so market values match CAS
    for (const p of portfolioValuations) {
      if (!p.goalId || !p.schemeName || !p.folioNumber) continue;
      this.upsertHoldingInStore(store, {
        ownerId,
        goalId: p.goalId,
        fundHouse: p.fundHouse,
        fundType: p.fundType,
        category: p.category,
        schemeName: p.schemeName,
        folioNumber: p.folioNumber,
        isin: p.isin,
        nav: Math.abs(Number(p.latestNav) || 0),
      });
    }

    for (const m of mappingPairs.values()) {
      const idx = store.folioGoalMappings.findIndex(
        (existing) =>
          (((existing as FolioGoalMappingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) ===
            ownerId &&
          existing.folioNumber.toLowerCase() === m.folioNumber.toLowerCase() &&
          existing.schemeName.toLowerCase() === m.schemeName.toLowerCase()
      );
      if (idx !== -1) {
        store.folioGoalMappings[idx].defaultGoalId = m.defaultGoalId;
        store.folioGoalMappings[idx].isin = m.isin || store.folioGoalMappings[idx].isin;
      } else {
        store.folioGoalMappings.push({
          _id: newId(),
          ownerId,
          folioNumber: m.folioNumber,
          isin: m.isin,
          schemeName: m.schemeName,
          defaultGoalId: m.defaultGoalId,
          accountHolder: 'Primary',
        } as FolioGoalMappingDoc);
      }
    }

    writeLocalStore(store);

    const affectedGoalIds = Array.from(
      new Set(
        [...invRows, ...redRows, ...portfolioValuations]
          .map((x) => x.goalId)
          .filter((gid): gid is string => Boolean(gid))
      )
    );
    if (affectedGoalIds.length > 0) {
      await this.alignGoalsAfterImport(affectedGoalIds, ownerId);
    }

    return {
      importBatchId,
      investmentsInserted,
      redemptionsInserted: redRows.length,
      mappingsUpdated: mappingPairs.size,
      skippedDuplicatesCount,
      reconciledPendingCount,
      insertedSipCount,
      insertedAdditionalCount,
      totalInvestedAmount: Math.round(totalInvestedAmount),
      totalFulfilledSipAmount: reconciliation.totalFulfilledSipAmount,
      totalRemainingOutstandingSip: reconciliation.totalRemainingOutstandingSip,
      scheduleSummaries: reconciliation.scheduleSummaries,
    };
  },

  /**
   * Aligns every goal tagged in a statement import (CAMS / EPF / PPF) to its live
   * FIFO Equity/Debt holdings without overwriting the user's chosen SIP target.
   */
  async alignGoalsAfterImport(goalIds: string[], ownerId: string = DEFAULT_OWNER_ID): Promise<void> {
    const uniqueIds = Array.from(new Set(goalIds.filter(Boolean)));
    for (const goalId of uniqueIds) {
      const goal = await this.getGoal(goalId, ownerId);
      if (!goal) continue;
      const [investments, redemptions, holdingsValuations] = await Promise.all([
        this.listInvestments(goalId, ownerId),
        this.listRedemptions(goalId, ownerId),
        this.listHoldings(ownerId),
      ]);
      const computedHoldings = calculateFifoHoldings({
        goals: [goal],
        investments,
        redemptions,
        holdingsValuations: holdingsValuations.filter((h) => h.goalId === goalId),
      });
      const actualEquityValue = Math.round(
        computedHoldings
          .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'EQUITY')
          .reduce((s, h) => s + h.currentValue, 0)
      );
      const actualDebtValue = Math.round(
        computedHoldings
          .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'DEBT')
          .reduce((s, h) => s + h.currentValue, 0)
      );

      // Update goal starting equity/debt baseline directly (never overwrites user's target SIP or historical versions)
      const patch = {
        startingEquityCorpus: actualEquityValue,
        startingDebtCorpus: actualDebtValue,
        startingCorpus: actualEquityValue + actualDebtValue,
      };
      if (isMongoConnected()) {
        if (mongoose.Types.ObjectId.isValid(goalId)) {
          await GoalModel.updateOne({ _id: goalId, ownerId }, { $set: patch });
        }
      } else {
        const store = readLocalStore();
        const idx = store.goals.findIndex(
          (g) => g._id === goalId && (g.ownerId ?? DEFAULT_OWNER_ID) === ownerId
        );
        if (idx !== -1) {
          store.goals[idx] = {
            ...store.goals[idx],
            ...patch,
            updatedAt: new Date().toISOString(),
          };
          writeLocalStore(store);
        }
      }

      const refreshedGoal = await this.getGoal(goalId, ownerId);
      if (refreshedGoal) {
        await this.syncLinkedSipScheduleAmounts(refreshedGoal, ownerId);
      }
    }
  },

  // --- FLEXIBLE SIP MODIFICATION & HISTORICAL PLAN VERSIONING ---
  async modifyGoalSip(
    goalId: string,
    ownerId: string,
    input: SipModificationSimulationInput
  ): Promise<{ goal: GoalDoc; impact: SipModificationImpact } | null> {
    const existing = await this.getGoal(goalId);
    if (!existing) return null;
    if ((existing.ownerId ?? DEFAULT_OWNER_ID) !== ownerId) {
      throw new Error('Forbidden: you do not have access to modify this goal');
    }

    const [investments, redemptions, holdingsValuations, inflowsByGoal] = await Promise.all([
      this.listInvestments(goalId, ownerId),
      this.listRedemptions(goalId, ownerId),
      this.listHoldings(ownerId),
      this.getActualAnnualInflowsByGoal(ownerId),
    ]);

    const computedHoldings = calculateFifoHoldings({
      goals: [existing],
      investments,
      redemptions,
      holdingsValuations: holdingsValuations.filter((h) => h.goalId === goalId),
    });
    const actualEquityValue = computedHoldings
      .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'EQUITY')
      .reduce((s, h) => s + h.currentValue, 0);
    const actualDebtValue = computedHoldings
      .filter((h) => h.status === 'ACTIVE' && h.assetClass === 'DEBT')
      .reduce((s, h) => s + h.currentValue, 0);

    const goalInflows = existing.startDate
      ? aggregateGoalAnnualInflows(existing, investments)
      : (inflowsByGoal[goalId] ?? {});

    // Freeze original plan before first modification so original strategy is never overwritten
    const originalPlan = existing.originalPlan ?? buildOriginalPlanSnapshot(existing);
    const goalWithOriginal: GoalDoc = { ...existing, originalPlan };

    // Calculate live impact first
    const baseImpact = simulateSipModification({
      goal: goalWithOriginal,
      input,
      actualAnnualInflowsByYear: goalInflows,
      actualEquityValue,
      actualDebtValue,
    });

    // Apply chosen strategy (Maintain Date / Extend Date / Adjust Target / Custom)
    const effectiveInput: SipModificationSimulationInput = { ...input };
    if (input.strategyChosen === 'MAINTAIN_DATE') {
      effectiveInput.action = 'MODIFY';
      effectiveInput.newMonthlySip = baseImpact.outcomes.maintainGoalDate.requiredFutureMonthlySip;
      effectiveInput.applyForwardYears = true;
    } else if (input.strategyChosen === 'EXTEND_DATE') {
      effectiveInput.customTargetYear = baseImpact.outcomes.extendGoalDate.newTargetYear;
    } else if (input.strategyChosen === 'ADJUST_TARGET') {
      effectiveInput.customBaseTargetNeed = baseImpact.outcomes.adjustGoalTarget.revisedBaseTargetNeed;
    }

    const finalImpact = simulateSipModification({
      goal: goalWithOriginal,
      input: effectiveInput,
      actualAnnualInflowsByYear: goalInflows,
      actualEquityValue,
      actualDebtValue,
    });

    const modifiedGoal = applySipModificationToGoal(goalWithOriginal, effectiveInput);

    const existingVersions = Array.isArray(existing.planVersions) ? [...existing.planVersions] : [];
    if (existingVersions.length === 0) {
      existingVersions.push({
        versionId: crypto.randomUUID(),
        financialYear: getFinancialYearLabel(existing.startYear),
        status: 'ORIGINAL',
        previousMonthlySip: originalPlan.initialMonthlySip,
        newMonthlySip: originalPlan.initialMonthlySip,
        modificationDate: existing.createdAt,
        effectiveDate: `${existing.startYear}-04-01`,
        reason: 'Original investment plan',
        strategyChosen: 'CUSTOM',
        previousProjectedCorpus: originalPlan.projectedCorpusAtTarget,
        revisedProjectedCorpus: originalPlan.projectedCorpusAtTarget,
        previousTargetYear: originalPlan.targetYear,
        revisedTargetYear: originalPlan.targetYear,
        previousTargetCorpus: originalPlan.requiredCorpusAtTarget,
        revisedTargetCorpus: originalPlan.requiredCorpusAtTarget,
      });
    }

    const versionStatus =
      effectiveInput.action === 'PAUSE'
        ? 'PAUSED'
        : effectiveInput.action === 'RESUME'
          ? 'RESUMED'
          : effectiveInput.action === 'SKIP_MONTHS'
            ? 'SKIPPED_MONTH'
            : 'REVISED';

    const newVersion: PlanVersionEntry = {
      versionId: crypto.randomUUID(),
      financialYear: getFinancialYearLabel(effectiveInput.effectiveDate),
      status: versionStatus,
      previousMonthlySip: finalImpact.previousMonthlySip,
      newMonthlySip:
        effectiveInput.action === 'PAUSE'
          ? 0
          : effectiveInput.action === 'SKIP_MONTHS'
            ? finalImpact.previousMonthlySip
            : finalImpact.proposedMonthlySip,
      modificationDate: new Date().toISOString(),
      effectiveDate: toIsoDate(effectiveInput.effectiveDate),
      reason: String(effectiveInput.reason ?? '').trim(),
      strategyChosen: effectiveInput.strategyChosen ?? 'CUSTOM',
      previousProjectedCorpus: baseImpact.originalProjectedCorpusAtMaturity,
      revisedProjectedCorpus: finalImpact.projectedCorpusAtMaturity,
      previousTargetYear: existing.targetYear,
      revisedTargetYear: modifiedGoal.targetYear,
      previousTargetCorpus: baseImpact.requiredTargetCorpus,
      revisedTargetCorpus: finalImpact.requiredTargetCorpus,
    };

    const updated = await this.updateGoal(
      goalId,
      {
        initialMonthlySip: modifiedGoal.initialMonthlySip,
        targetYear: modifiedGoal.targetYear,
        endDate: modifiedGoal.endDate,
        durationMonths: modifiedGoal.durationMonths,
        durationYears: modifiedGoal.durationYears,
        retirementAge: modifiedGoal.retirementAge,
        baseTargetNeed: modifiedGoal.baseTargetNeed,
        glidePath: modifiedGoal.glidePath,
        originalPlan,
        sipControl: modifiedGoal.sipControl,
        planVersions: [...existingVersions, newVersion],
      },
      ownerId
    );

    if (!updated) return null;

    // Keep timeline-linked automated SIP schedules synchronized when monthly SIP is modified/paused/resumed
    if (effectiveInput.action !== 'SKIP_MONTHS') {
      const actionType =
        effectiveInput.action === 'PAUSE'
          ? 'PAUSE'
          : effectiveInput.action === 'RESUME'
            ? 'RESUME'
            : 'MODIFY';
      await this.syncLinkedSipScheduleAmounts(
        updated,
        ownerId,
        effectiveInput.effectiveDate,
        actionType
      );
    }

    return { goal: updated, impact: finalImpact };
  },

  // --- AUTOMATED SIP SCHEDULES (Owner-Scoped CRUD + Idempotent Runner) ---
  async listSipSchedules(ownerId: string = DEFAULT_OWNER_ID): Promise<SipScheduleDoc[]> {
    if (isMongoConnected()) {
      const docs = await SipScheduleModel.find({ ownerId }).sort({ createdAt: -1 }).lean();
      return docs.map(serializeSipSchedule);
    }
    return readLocalStore()
      .sipSchedules.filter((s) => (s.ownerId ?? DEFAULT_OWNER_ID) === ownerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getSipSchedule(id: string, ownerId: string = DEFAULT_OWNER_ID): Promise<SipScheduleDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await SipScheduleModel.findOne({ _id: id, ownerId }).lean();
      return doc ? serializeSipSchedule(doc) : null;
    }
    const found = readLocalStore().sipSchedules.find((s) => s._id === id);
    if (!found || (found.ownerId ?? DEFAULT_OWNER_ID) !== ownerId) return null;
    return found;
  },

  async createSipSchedule(
    ownerId: string,
    input: Partial<SipScheduleDoc>
  ): Promise<SipScheduleDoc> {
    const goalId = String(input.goalId ?? '');
    const goal = await this.getGoal(goalId);
    if (!goal || (goal.ownerId ?? DEFAULT_OWNER_ID) !== ownerId) {
      throw new Error('Selected goal not found or access denied');
    }

    const assetAllocation = input.assetAllocation === 'DEBT' ? 'DEBT' : 'EQUITY';
    const fundType: FundType =
      input.fundType && ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'].includes(input.fundType)
        ? input.fundType
        : assetAllocation === 'DEBT'
          ? 'DEBT'
          : 'EQUITY';
    const frequency =
      input.frequency === 'QUARTERLY' || input.frequency === 'YEARLY' ? input.frequency : 'MONTHLY';
    const amount = Math.max(0, Math.round(Number(input.amount) || 0));
    if (amount <= 0) {
      throw new Error('SIP installment amount must be greater than zero');
    }
    const dayOfMonth = Math.max(1, Math.min(28, Math.round(Number(input.dayOfMonth) || 5)));
    const startDate = toIsoDate(input.startDate || new Date().toISOString().slice(0, 10));
    const endDate = input.endDate ? toIsoDate(input.endDate) : null;
    if (endDate && endDate < startDate) {
      throw new Error('End date cannot be earlier than start date');
    }

    const fallbackLabel = `${goal.name} ${assetAllocation === 'EQUITY' ? 'Equity' : 'Debt'} SIP`;
    const schemeName =
      String(input.schemeName ?? '').trim() ||
      String(input.portfolioName ?? '').trim() ||
      fallbackLabel;
    const portfolioName = String(input.portfolioName ?? '').trim() || schemeName;
    const fundHouse = String(input.fundHouse ?? '').trim() || 'Goal Portfolio';
    const folioNumber = String(input.folioNumber ?? '').trim() || 'AUTO-SIP';

    const payload = {
      ownerId,
      goalId,
      portfolioName,
      fundHouse,
      schemeName,
      folioNumber,
      assetAllocation: (assetAllocation === 'DEBT' ? 'DEBT' : 'EQUITY') as 'EQUITY' | 'DEBT',
      fundType,
      amount,
      dayOfMonth,
      startDate,
      endDate,
      frequency: (['MONTHLY', 'QUARTERLY', 'YEARLY'].includes(frequency)
        ? frequency
        : 'MONTHLY') as SipScheduleDoc['frequency'],
      status: 'ACTIVE' as const,
      skippedDates: [],
      pausedAt: null,
      lastGeneratedDate: null,
      isGoalTimelineLinked: Boolean(input.isGoalTimelineLinked ?? false),
      notes: String(input.notes ?? '').trim(),
    };

    let createdDoc: SipScheduleDoc;
    if (isMongoConnected()) {
      const created = await SipScheduleModel.create({
        ...payload,
        goalId: new mongoose.Types.ObjectId(goalId),
      });
      createdDoc = serializeSipSchedule(created.toObject());
    } else {
      const store = readLocalStore();
      const now = new Date().toISOString();
      createdDoc = { _id: newId(), ...payload, createdAt: now, updatedAt: now };
      store.sipSchedules.unshift(createdDoc);
      writeLocalStore(store);
    }

    // Immediately run idempotent catch-up for any due dates <= today
    await this.runDueSipSchedules(new Date().toISOString().slice(0, 10), ownerId);
    return (await this.getSipSchedule(createdDoc._id, ownerId)) ?? createdDoc;
  },

  async updateSipSchedule(
    id: string,
    ownerId: string,
    patch: Partial<SipScheduleDoc>
  ): Promise<SipScheduleDoc | null> {
    const existing = await this.getSipSchedule(id, ownerId);
    if (!existing) return null;

    const safePatch: Partial<SipScheduleDoc> = {};
    if (patch.portfolioName !== undefined) safePatch.portfolioName = String(patch.portfolioName).trim();
    if (patch.fundHouse !== undefined) safePatch.fundHouse = String(patch.fundHouse).trim();
    if (patch.schemeName !== undefined) safePatch.schemeName = String(patch.schemeName).trim();
    if (patch.folioNumber !== undefined) safePatch.folioNumber = String(patch.folioNumber).trim();
    if (patch.assetAllocation === 'EQUITY' || patch.assetAllocation === 'DEBT') {
      safePatch.assetAllocation = patch.assetAllocation;
      if (!patch.fundType) {
        safePatch.fundType = patch.assetAllocation === 'DEBT' ? 'DEBT' : 'EQUITY';
      }
    }
    if (patch.fundType && ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'].includes(patch.fundType)) {
      safePatch.fundType = patch.fundType;
    }
    if (patch.amount !== undefined) {
      const amt = Math.round(Number(patch.amount));
      if (!Number.isFinite(amt) || amt <= 0) throw new Error('SIP amount must be positive');
      safePatch.amount = amt;
    }
    if (patch.dayOfMonth !== undefined) {
      safePatch.dayOfMonth = Math.max(1, Math.min(28, Math.round(Number(patch.dayOfMonth) || 5)));
    }
    if (patch.startDate !== undefined) safePatch.startDate = toIsoDate(patch.startDate);
    if (patch.endDate !== undefined) safePatch.endDate = patch.endDate ? toIsoDate(patch.endDate) : null;
    if (patch.frequency === 'MONTHLY' || patch.frequency === 'QUARTERLY' || patch.frequency === 'YEARLY') {
      safePatch.frequency = patch.frequency;
    }
    if (
      patch.status === 'ACTIVE' ||
      patch.status === 'PAUSED' ||
      patch.status === 'COMPLETED' ||
      patch.status === 'CANCELLED'
    ) {
      safePatch.status = patch.status;
      safePatch.pausedAt = patch.status === 'PAUSED' ? new Date().toISOString() : null;
    }
    if (Array.isArray(patch.skippedDates)) {
      safePatch.skippedDates = Array.from(new Set(patch.skippedDates.map(toIsoDate))).sort();
    }
    if (patch.isGoalTimelineLinked !== undefined) {
      safePatch.isGoalTimelineLinked = Boolean(patch.isGoalTimelineLinked);
    }
    if (patch.notes !== undefined) safePatch.notes = String(patch.notes).trim();

    if (isMongoConnected()) {
      const updated = await SipScheduleModel.findOneAndUpdate(
        { _id: id, ownerId },
        { $set: safePatch },
        { new: true }
      ).lean();
      return updated ? serializeSipSchedule(updated) : null;
    }

    const store = readLocalStore();
    const idx = store.sipSchedules.findIndex((s) => s._id === id && (s.ownerId ?? DEFAULT_OWNER_ID) === ownerId);
    if (idx === -1) return null;
    store.sipSchedules[idx] = {
      ...store.sipSchedules[idx],
      ...safePatch,
      updatedAt: new Date().toISOString(),
    };
    writeLocalStore(store);
    return store.sipSchedules[idx];
  },

  async skipNextSipInstallment(id: string, ownerId: string): Promise<{ schedule: SipScheduleDoc; skippedDate: string } | null> {
    const existing = await this.getSipSchedule(id, ownerId);
    if (!existing || existing.status !== 'ACTIVE') return null;

    const today = new Date().toISOString().slice(0, 10);
    const nextDate = getNextScheduledSipDate(existing, today);
    if (!nextDate) return null;

    const nextSkipped = Array.from(new Set([...(existing.skippedDates ?? []), nextDate])).sort();
    const updated = await this.updateSipSchedule(id, ownerId, { skippedDates: nextSkipped });
    if (!updated) return null;

    // If a PENDING entry was already generated for that exact date, mark it SKIPPED cleanly
    const allInv = await this.listInvestments(existing.goalId, ownerId);
    const matchingPending = allInv.find(
      (i) => i.sipScheduleId === id && i.scheduledDate === nextDate && i.executionStatus === 'PENDING'
    );
    if (matchingPending) {
      await this.updateScheduledInvestmentStatus(matchingPending._id, ownerId, 'SKIPPED', {
        note: 'Installment skipped by user',
      });
    }

    return { schedule: updated, skippedDate: nextDate };
  },

  async deleteSipSchedule(id: string, ownerId: string): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await SipScheduleModel.findOneAndDelete({ _id: id, ownerId });
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.sipSchedules.length;
    store.sipSchedules = store.sipSchedules.filter(
      (s) => !(s._id === id && (s.ownerId ?? DEFAULT_OWNER_ID) === ownerId)
    );
    if (store.sipSchedules.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  /**
   * Idempotent Automated SIP Scheduler Runner (Requirement 4 & 8).
   * - Safely handles missed execution dates & application downtime catch-up.
   * - Generates strictly PENDING scheduled entries (never falsely marks money as invested).
   * - Deduplicates via unique (sipScheduleId, scheduledDate) key so retries never create duplicates.
   * - Automatically transitions schedules past endDate to COMPLETED.
   */
  async runDueSipSchedules(asOfDateInput?: string, ownerId?: string): Promise<SipRunResult> {
    const asOfDate = toIsoDate(asOfDateInput || new Date().toISOString().slice(0, 10));
    const nowIso = new Date().toISOString();
    const generatedEntries: InvestmentDoc[] = [];
    let completedSchedulesCount = 0;

    if (isMongoConnected()) {
      const filter: Record<string, unknown> = { status: 'ACTIVE' };
      if (ownerId) filter.ownerId = ownerId;
      const schedules = (await SipScheduleModel.find(filter).lean()).map(serializeSipSchedule);

      for (const sched of schedules) {
        if (sched.startDate > asOfDate) continue;
        const dueDates = computeScheduleDatesInRange(sched, sched.startDate, asOfDate, false);
        let latestGenerated = sched.lastGeneratedDate ?? null;

        for (const dueDate of dueDates) {
          const exists = await InvestmentModel.findOne({
            sipScheduleId: sched._id,
            scheduledDate: dueDate,
          }).lean();
          if (exists) {
            if (!latestGenerated || dueDate > latestGenerated) latestGenerated = dueDate;
            continue;
          }

          try {
            const created = await InvestmentModel.create({
              ownerId: sched.ownerId,
              date: new Date(dueDate),
              goalId: new mongoose.Types.ObjectId(sched.goalId),
              fundHouse: sched.fundHouse,
              fundType: sched.fundType,
              category: sched.assetAllocation === 'EQUITY' ? 'Scheduled Equity SIP' : 'Scheduled Debt SIP',
              schemeName: sched.schemeName,
              folioNumber: sched.folioNumber,
              isin: '',
              transactionType: 'SIP',
              amount: sched.amount,
              units: 0,
              nav: 0,
              accountHolder: 'Primary',
              notes: `Auto-scheduled ${sched.frequency.toLowerCase()} SIP (${sched.schemeName || sched.portfolioName}) — pending execution confirmation`,
              source: 'SIP_SCHEDULER',
              executionStatus: 'PENDING',
              sipScheduleId: sched._id,
              scheduledDate: dueDate,
              portfolioName: sched.portfolioName,
              auditTrail: [
                {
                  timestamp: nowIso,
                  action: 'AUTO_GENERATED_PENDING',
                  note: `Generated by SIP Scheduler for ${dueDate} (as of ${asOfDate})`,
                },
              ],
            });
            generatedEntries.push(serializeInvestment(created.toObject()));
            if (!latestGenerated || dueDate > latestGenerated) latestGenerated = dueDate;
          } catch (err: unknown) {
            // Ignore duplicate-key race conditions (E11000) for strict idempotency
            if (typeof err === 'object' && err && 'code' in err && (err as { code?: number }).code === 11000) {
              continue;
            }
            throw err;
          }
        }

        const shouldComplete = Boolean(sched.endDate && sched.endDate <= asOfDate);
        if (shouldComplete || latestGenerated !== sched.lastGeneratedDate) {
          await SipScheduleModel.updateOne(
            { _id: sched._id },
            {
              $set: {
                lastGeneratedDate: latestGenerated,
                ...(shouldComplete ? { status: 'COMPLETED' } : {}),
              },
            }
          );
          if (shouldComplete) completedSchedulesCount += 1;
        }
      }

      return {
        asOfDate,
        generatedCount: generatedEntries.length,
        completedSchedulesCount,
        generatedEntries,
      };
    }

    // Atomic local JSON store runner
    const store = readLocalStore();
    const existingKeys = new Set(
      store.investments
        .filter((i) => i.sipScheduleId && i.scheduledDate)
        .map((i) => `${i.sipScheduleId}::${i.scheduledDate}`)
    );

    let storeDirty = false;

    for (const sched of store.sipSchedules) {
      if (sched.status !== 'ACTIVE') continue;
      if (ownerId && (sched.ownerId ?? DEFAULT_OWNER_ID) !== ownerId) continue;
      if (sched.startDate > asOfDate) continue;

      const dueDates = computeScheduleDatesInRange(sched, sched.startDate, asOfDate, false);
      let latestGenerated = sched.lastGeneratedDate ?? null;

      for (const dueDate of dueDates) {
        const key = `${sched._id}::${dueDate}`;
        if (existingKeys.has(key)) {
          if (!latestGenerated || dueDate > latestGenerated) latestGenerated = dueDate;
          continue;
        }

        const entry: InvestmentDoc = {
          _id: newId(),
          ownerId: sched.ownerId ?? DEFAULT_OWNER_ID,
          date: dueDate,
          goalId: sched.goalId,
          fundHouse: sched.fundHouse,
          fundType: sched.fundType,
          category: sched.assetAllocation === 'EQUITY' ? 'Scheduled Equity SIP' : 'Scheduled Debt SIP',
          schemeName: sched.schemeName,
          folioNumber: sched.folioNumber,
          isin: '',
          transactionType: 'SIP',
          amount: sched.amount,
          units: 0,
          nav: 0,
          accountHolder: 'Primary',
          notes: `Auto-scheduled ${sched.frequency.toLowerCase()} SIP (${sched.schemeName || sched.portfolioName}) — pending execution confirmation`,
          source: 'SIP_SCHEDULER',
          executionStatus: 'PENDING',
          sipScheduleId: sched._id,
          scheduledDate: dueDate,
          portfolioName: sched.portfolioName,
          auditTrail: [
            {
              timestamp: nowIso,
              action: 'AUTO_GENERATED_PENDING',
              note: `Generated by SIP Scheduler for ${dueDate} (as of ${asOfDate})`,
            },
          ],
        };
        store.investments.push(entry);
        existingKeys.add(key);
        generatedEntries.push(entry);
        storeDirty = true;
        if (!latestGenerated || dueDate > latestGenerated) latestGenerated = dueDate;
      }

      const shouldComplete = Boolean(sched.endDate && sched.endDate <= asOfDate);
      if (shouldComplete || latestGenerated !== sched.lastGeneratedDate) {
        sched.lastGeneratedDate = latestGenerated;
        if (shouldComplete) {
          sched.status = 'COMPLETED';
          completedSchedulesCount += 1;
        }
        sched.updatedAt = nowIso;
        storeDirty = true;
      }
    }

    if (storeDirty) {
      writeLocalStore(store);
    }

    return {
      asOfDate,
      generatedCount: generatedEntries.length,
      completedSchedulesCount,
      generatedEntries,
    };
  },

  /**
   * Transitions a scheduled SIP entry to EXECUTED, SKIPPED, MISSED, or PENDING.
   * Only EXECUTED entries update portfolio holdings and invested totals.
   */
  async updateScheduledInvestmentStatus(
    id: string,
    ownerId: string,
    status: TransactionExecutionStatus,
    details?: { amount?: number; nav?: number; units?: number; date?: string; note?: string }
  ): Promise<InvestmentDoc | null> {
    const nowIso = new Date().toISOString();
    const auditEntry = {
      timestamp: nowIso,
      action: `STATUS_${status}`,
      note: details?.note || `Marked ${status} by user`,
    };

    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const existing = await InvestmentModel.findOne({ _id: id, ownerId }).lean();
      if (!existing) return null;

      const amount = details?.amount != null ? Math.max(0, Number(details.amount)) : Number(existing.amount);
      const nav = details?.nav != null ? Math.max(0, Number(details.nav)) : Number(existing.nav);
      const units =
        details?.units != null && Number(details.units) > 0
          ? Number(details.units)
          : nav > 0
            ? Number((amount / nav).toFixed(4))
            : Number(existing.units || 0);

      const updated = await InvestmentModel.findOneAndUpdate(
        { _id: id, ownerId },
        {
          $set: {
            executionStatus: status,
            amount,
            nav,
            units,
            ...(details?.date ? { date: new Date(details.date) } : {}),
            ...(status === 'EXECUTED' && String(existing.notes || '').includes('pending execution')
              ? { notes: `Confirmed SIP execution (${existing.portfolioName || existing.schemeName})` }
              : {}),
          },
          $push: { auditTrail: auditEntry },
        },
        { new: true }
      ).lean();

      if (!updated) return null;
      const serialized = serializeInvestment(updated);

      if (status === 'EXECUTED') {
        await this.upsertHoldingFromTx({
          goalId: serialized.goalId,
          fundHouse: serialized.fundHouse,
          fundType: serialized.fundType,
          category: serialized.category,
          schemeName: serialized.schemeName,
          folioNumber: serialized.folioNumber,
          isin: serialized.isin,
          nav: serialized.nav,
        });
      }
      return serialized;
    }

    const store = readLocalStore();
    const idx = store.investments.findIndex(
      (i) => i._id === id && (i.ownerId ?? DEFAULT_OWNER_ID) === ownerId
    );
    if (idx === -1) return null;

    const existing = store.investments[idx];
    const amount = details?.amount != null ? Math.max(0, Number(details.amount)) : existing.amount;
    const nav = details?.nav != null ? Math.max(0, Number(details.nav)) : existing.nav;
    const units =
      details?.units != null && Number(details.units) > 0
        ? Number(details.units)
        : nav > 0
          ? Number((amount / nav).toFixed(4))
          : existing.units;

    const updated: InvestmentDoc = {
      ...existing,
      executionStatus: status,
      amount,
      nav,
      units,
      date: details?.date ? toIsoDate(details.date) : existing.date,
      notes:
        status === 'EXECUTED' && existing.notes.includes('pending execution')
          ? `Confirmed SIP execution (${existing.portfolioName || existing.schemeName})`
          : existing.notes,
      auditTrail: [...(existing.auditTrail ?? []), auditEntry],
    };

    store.investments[idx] = updated;
    if (status === 'EXECUTED') {
      this.upsertHoldingInStore(store, {
        goalId: updated.goalId,
        fundHouse: updated.fundHouse,
        fundType: updated.fundType,
        category: updated.category,
        schemeName: updated.schemeName,
        folioNumber: updated.folioNumber,
        isin: updated.isin,
        nav: updated.nav,
      });
    }
    writeLocalStore(store);
    return updated;
  },

  // --- EXPORT & WORKSPACE RESET ---
  async exportAllCollections(ownerId: string = DEFAULT_OWNER_ID): Promise<FullStoreState> {
    const [
      goals,
      investments,
      redemptions,
      holdings,
      folioGoalMappings,
      portfolioSnapshots,
      sipSchedules,
      userSettings,
    ] = await Promise.all([
      this.listGoals(ownerId),
      this.listInvestments(undefined, ownerId),
      this.listRedemptions(undefined, ownerId),
      this.listHoldings(ownerId),
      this.listFolioMappings(ownerId),
      this.listSnapshots(ownerId),
      this.listSipSchedules(ownerId),
      this.getSettings(ownerId),
    ]);

    return {
      goals,
      investments,
      redemptions,
      holdings,
      folioGoalMappings,
      portfolioSnapshots,
      sipSchedules,
      userSettings,
    };
  },

  async resetToSeedData(ownerId: string = DEFAULT_OWNER_ID): Promise<void> {
    if (isMongoConnected()) {
      await Promise.all([
        GoalModel.deleteMany({ ownerId }),
        InvestmentModel.deleteMany({ ownerId }),
        RedemptionModel.deleteMany({ ownerId }),
        HoldingModel.deleteMany({ ownerId }),
        FolioGoalMappingModel.deleteMany({ ownerId }),
        PortfolioSnapshotModel.deleteMany({ ownerId }),
        SipScheduleModel.deleteMany({ ownerId }),
        UserSettingsModel.deleteMany({ ownerId }),
      ]);
      return;
    }
    const store = readLocalStore();
    store.goals = store.goals.filter((g) => (g.ownerId ?? DEFAULT_OWNER_ID) !== ownerId);
    store.investments = store.investments.filter((i) => (i.ownerId ?? DEFAULT_OWNER_ID) !== ownerId);
    store.redemptions = store.redemptions.filter(
      (r) => (((r as RedemptionDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) !== ownerId
    );
    store.holdings = store.holdings.filter(
      (h) => (((h as HoldingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) !== ownerId
    );
    store.folioGoalMappings = store.folioGoalMappings.filter(
      (m) =>
        (((m as FolioGoalMappingDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) !==
        ownerId
    );
    store.portfolioSnapshots = store.portfolioSnapshots.filter(
      (s) =>
        (((s as PortfolioSnapshotDoc & { ownerId?: string }).ownerId) ?? DEFAULT_OWNER_ID) !==
        ownerId
    );
    store.sipSchedules = store.sipSchedules.filter(
      (s) => (s.ownerId ?? DEFAULT_OWNER_ID) !== ownerId
    );
    writeLocalStore(store);
  },
};
