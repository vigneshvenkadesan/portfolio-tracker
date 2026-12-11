import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  buildDefaultGlidePath,
  calculateFifoHoldings,
  calculateGoalProjection,
  isEquityFundType,
  makeHoldingKey,
} from '../../shared/financeEngine.ts';
import type {
  DashboardSummary,
  FolioGoalMappingDoc,
  FundType,
  GoalDoc,
  GoalHealthSummary,
  GoalProjectionResult,
  HoldingDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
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
  UserSettingsModel,
} from '../models/schemas.ts';
import { createSeedState, type FullStoreState } from './seedData.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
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
    const seed = createSeedState();
    fs.writeFileSync(filePath, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as FullStoreState;
  } catch {
    const seed = createSeedState();
    fs.writeFileSync(filePath, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }
}

function writeLocalStore(state: FullStoreState): void {
  const filePath = ensureSafeStorePath();
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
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
    name: String(doc.name),
    type: doc.type,
    startYear: Number(doc.startYear),
    targetYear: Number(doc.targetYear),
    currentAge: doc.currentAge != null ? Number(doc.currentAge) : undefined,
    retirementAge: doc.retirementAge != null ? Number(doc.retirementAge) : undefined,
    lifeExpectancy: doc.lifeExpectancy != null ? Number(doc.lifeExpectancy) : undefined,
    startingCorpus: Number(doc.startingCorpus ?? 0),
    initialMonthlySip: Number(doc.initialMonthlySip ?? 0),
    baseTargetNeed: Number(doc.baseTargetNeed ?? 0),
    inflationRate: Number(doc.inflationRate ?? 6),
    postRetirementInflationRate:
      doc.postRetirementInflationRate != null
        ? Number(doc.postRetirementInflationRate)
        : undefined,
    payoutDurationYears:
      doc.payoutDurationYears != null ? Math.max(1, Number(doc.payoutDurationYears)) : 1,
    stepUpSchedule: Array.isArray(doc.stepUpSchedule) ? doc.stepUpSchedule : [],
    equityReturnAssumption: Number(doc.equityReturnAssumption ?? 12),
    debtReturnAssumption: Number(doc.debtReturnAssumption ?? 6.5),
    rebalanceDriftThreshold: Number(doc.rebalanceDriftThreshold ?? 5),
    glidePath: Array.isArray(doc.glidePath) ? doc.glidePath : [],
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeInvestment(doc: any): InvestmentDoc {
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
    transactionType: doc.transactionType ?? 'SIP',
    amount: Number(doc.amount ?? 0),
    units: Number(doc.units ?? 0),
    nav: Number(doc.nav ?? 0),
    accountHolder: String(doc.accountHolder ?? 'Primary'),
    notes: String(doc.notes ?? ''),
    source: doc.source ?? 'MANUAL',
    importBatchId: doc.importBatchId ? String(doc.importBatchId) : undefined,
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

async function ensureSeededMongo(): Promise<void> {
  const count = await GoalModel.countDocuments();
  if (count > 0) return;

  const seed = createSeedState();
  await GoalModel.insertMany(
    seed.goals.map((g) => ({
      ...g,
      _id: new mongoose.Types.ObjectId(g._id),
    }))
  );
  await InvestmentModel.insertMany(
    seed.investments.map((i) => ({
      date: new Date(i.date),
      goalId: new mongoose.Types.ObjectId(i.goalId),
      fundHouse: i.fundHouse,
      fundType: i.fundType,
      category: i.category,
      schemeName: i.schemeName,
      folioNumber: i.folioNumber,
      isin: i.isin,
      transactionType: i.transactionType,
      amount: i.amount,
      units: i.units,
      nav: i.nav,
      accountHolder: i.accountHolder,
      notes: i.notes,
      source: i.source,
    }))
  );
  await RedemptionModel.insertMany(
    seed.redemptions.map((r) => ({
      date: new Date(r.date),
      goalId: new mongoose.Types.ObjectId(r.goalId),
      fundHouse: r.fundHouse,
      fundType: r.fundType,
      category: r.category,
      schemeName: r.schemeName,
      folioNumber: r.folioNumber,
      isin: r.isin,
      transactionType: r.transactionType,
      amount: r.amount,
      units: r.units,
      nav: r.nav,
      realizedGains: r.realizedGains,
      reason: r.reason,
      source: r.source,
    }))
  );
  await HoldingModel.insertMany(
    seed.holdings.map((h) => ({
      goalId: new mongoose.Types.ObjectId(h.goalId),
      fundHouse: h.fundHouse,
      fundType: h.fundType,
      category: h.category,
      schemeName: h.schemeName,
      folioNumber: h.folioNumber,
      isin: h.isin,
      currentNav: h.currentNav,
      currentValueOverride: h.currentValueOverride,
      status: h.status,
      notes: h.notes,
    }))
  );
  await FolioGoalMappingModel.insertMany(
    seed.folioGoalMappings.map((m) => ({
      folioNumber: m.folioNumber,
      isin: m.isin,
      schemeName: m.schemeName,
      defaultGoalId: new mongoose.Types.ObjectId(m.defaultGoalId),
      accountHolder: m.accountHolder,
    }))
  );
  await PortfolioSnapshotModel.insertMany(
    seed.portfolioSnapshots.map(({ _id: _omit, ...rest }) => rest)
  );
  await UserSettingsModel.create({
    currencyFormat: seed.userSettings.currencyFormat,
    defaultDriftThreshold: seed.userSettings.defaultDriftThreshold,
    preferredModel: seed.userSettings.preferredModel,
    theme: seed.userSettings.theme,
  });
}

export const repository = {
  async init(): Promise<'mongodb' | 'local'> {
    const conn = await connectMongoDB();
    if (conn) {
      await ensureSeededMongo();
      return 'mongodb';
    }
    readLocalStore();
    return 'local';
  },

  storageMode(): 'mongodb' | 'local' {
    return isMongoConnected() ? 'mongodb' : 'local';
  },

  // --- GOALS ---
  async listGoals(): Promise<GoalDoc[]> {
    if (isMongoConnected()) {
      const docs = await GoalModel.find().sort({ targetYear: 1 }).lean();
      return docs.map(serializeGoal);
    }
    return [...readLocalStore().goals].sort((a, b) => a.targetYear - b.targetYear);
  },

  async getGoal(id: string): Promise<GoalDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await GoalModel.findById(id).lean();
      return doc ? serializeGoal(doc) : null;
    }
    return readLocalStore().goals.find((g) => g._id === id) ?? null;
  },

  async createGoal(input: Partial<GoalDoc>): Promise<GoalDoc> {
    const startYear = Number(input.startYear) || new Date().getFullYear();
    const targetYear = Math.max(startYear + 1, Number(input.targetYear) || startYear + 10);
    const type = input.type ?? 'CUSTOM';
    const eqRet = Number(input.equityReturnAssumption ?? 11.5);
    const dtRet = Number(input.debtReturnAssumption ?? 6.5);

    const payoutDurationYears =
      type === 'RETIREMENT' ? 1 : Math.max(1, Math.min(10, Math.round(Number(input.payoutDurationYears ?? 1))));

    const glidePath =
      Array.isArray(input.glidePath) && input.glidePath.length > 0
        ? input.glidePath
        : buildDefaultGlidePath({
            type,
            startYear,
            targetYear,
            currentAge: input.currentAge,
            retirementAge: input.retirementAge,
            lifeExpectancy: input.lifeExpectancy,
            payoutDurationYears,
            equityReturnAssumption: eqRet,
            debtReturnAssumption: dtRet,
          });

    const payload = {
      name: String(input.name ?? 'New Financial Goal').trim(),
      type,
      startYear,
      targetYear,
      currentAge: input.currentAge,
      retirementAge: input.retirementAge,
      lifeExpectancy: input.lifeExpectancy,
      startingCorpus: Math.max(0, Number(input.startingCorpus ?? 0)),
      initialMonthlySip: Math.max(0, Number(input.initialMonthlySip ?? 10000)),
      baseTargetNeed: Math.max(1000, Number(input.baseTargetNeed ?? 1000000)),
      inflationRate: Number(input.inflationRate ?? 6),
      postRetirementInflationRate:
        input.postRetirementInflationRate !== undefined
          ? Number(input.postRetirementInflationRate)
          : undefined,
      payoutDurationYears,
      stepUpSchedule:
        Array.isArray(input.stepUpSchedule) && input.stepUpSchedule.length > 0
          ? input.stepUpSchedule
          : [{ fromYear: startYear, toYear: targetYear, stepUpPercent: 8 }],
      equityReturnAssumption: eqRet,
      debtReturnAssumption: dtRet,
      rebalanceDriftThreshold: Number(input.rebalanceDriftThreshold ?? 5),
      glidePath,
    };

    if (isMongoConnected()) {
      const created = await GoalModel.create(payload);
      return serializeGoal(created.toObject());
    }

    const store = readLocalStore();
    const now = new Date().toISOString();
    const doc: GoalDoc = { _id: newId(), ...payload, createdAt: now, updatedAt: now };
    store.goals.push(doc);
    writeLocalStore(store);
    return doc;
  },

  async updateGoal(id: string, patch: Partial<GoalDoc>): Promise<GoalDoc | null> {
    const safePatch: Partial<GoalDoc> = {};
    if (patch.name !== undefined) safePatch.name = String(patch.name).trim();
    if (patch.type !== undefined) safePatch.type = patch.type;
    if (patch.startYear !== undefined) safePatch.startYear = Number(patch.startYear);
    if (patch.targetYear !== undefined) safePatch.targetYear = Number(patch.targetYear);
    if (patch.currentAge !== undefined) safePatch.currentAge = Number(patch.currentAge);
    if (patch.retirementAge !== undefined) safePatch.retirementAge = Number(patch.retirementAge);
    if (patch.lifeExpectancy !== undefined) safePatch.lifeExpectancy = Number(patch.lifeExpectancy);
    if (patch.startingCorpus !== undefined) safePatch.startingCorpus = Number(patch.startingCorpus);
    if (patch.initialMonthlySip !== undefined)
      safePatch.initialMonthlySip = Number(patch.initialMonthlySip);
    if (patch.baseTargetNeed !== undefined) safePatch.baseTargetNeed = Number(patch.baseTargetNeed);
    if (patch.inflationRate !== undefined) safePatch.inflationRate = Number(patch.inflationRate);
    if (patch.postRetirementInflationRate !== undefined)
      safePatch.postRetirementInflationRate = Number(patch.postRetirementInflationRate);
    if (patch.payoutDurationYears !== undefined)
      safePatch.payoutDurationYears = Math.max(1, Math.min(10, Math.round(Number(patch.payoutDurationYears))));
    if (patch.stepUpSchedule !== undefined) safePatch.stepUpSchedule = patch.stepUpSchedule;
    if (patch.equityReturnAssumption !== undefined)
      safePatch.equityReturnAssumption = Number(patch.equityReturnAssumption);
    if (patch.debtReturnAssumption !== undefined)
      safePatch.debtReturnAssumption = Number(patch.debtReturnAssumption);
    if (patch.rebalanceDriftThreshold !== undefined)
      safePatch.rebalanceDriftThreshold = Number(patch.rebalanceDriftThreshold);
    if (patch.glidePath !== undefined) safePatch.glidePath = patch.glidePath;

    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await GoalModel.findByIdAndUpdate(
        id,
        { $set: safePatch },
        { new: true }
      ).lean();
      return updated ? serializeGoal(updated) : null;
    }

    const store = readLocalStore();
    const idx = store.goals.findIndex((g) => g._id === id);
    if (idx === -1) return null;
    store.goals[idx] = {
      ...store.goals[idx],
      ...safePatch,
      updatedAt: new Date().toISOString(),
    };
    writeLocalStore(store);
    return store.goals[idx];
  },

  async deleteGoal(id: string): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await GoalModel.findByIdAndDelete(id);
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.goals.length;
    store.goals = store.goals.filter((g) => g._id !== id);
    if (store.goals.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- INVESTMENTS ---
  async listInvestments(goalId?: string): Promise<InvestmentDoc[]> {
    if (isMongoConnected()) {
      const filter =
        goalId && mongoose.Types.ObjectId.isValid(goalId)
          ? { goalId: new mongoose.Types.ObjectId(goalId) }
          : {};
      const docs = await InvestmentModel.find(filter).sort({ date: -1 }).lean();
      return docs.map(serializeInvestment);
    }
    const items = readLocalStore().investments;
    const filtered = goalId ? items.filter((i) => i.goalId === goalId) : items;
    return [...filtered].sort((a, b) => b.date.localeCompare(a.date));
  },

  async createInvestment(input: Omit<InvestmentDoc, '_id'>): Promise<InvestmentDoc> {
    const amount = Math.max(0, Number(input.amount) || 0);
    const nav = Math.max(0, Number(input.nav) || 0);
    const units =
      Number(input.units) > 0 ? Number(input.units) : nav > 0 ? Number((amount / nav).toFixed(4)) : 0;

    if (isMongoConnected()) {
      const created = await InvestmentModel.create({
        ...input,
        date: new Date(input.date),
        goalId: new mongoose.Types.ObjectId(input.goalId),
        amount,
        units,
        nav,
      });
      await this.upsertHoldingFromTx({
        goalId: input.goalId,
        fundHouse: input.fundHouse,
        fundType: input.fundType,
        category: input.category,
        schemeName: input.schemeName,
        folioNumber: input.folioNumber,
        isin: input.isin,
        nav,
      });
      return serializeInvestment(created.toObject());
    }

    const store = readLocalStore();
    const doc: InvestmentDoc = {
      ...input,
      _id: newId(),
      date: toIsoDate(input.date),
      amount,
      units,
      nav,
    };
    store.investments.push(doc);
    this.upsertHoldingInStore(store, {
      goalId: doc.goalId,
      fundHouse: doc.fundHouse,
      fundType: doc.fundType,
      category: doc.category,
      schemeName: doc.schemeName,
      folioNumber: doc.folioNumber,
      isin: doc.isin,
      nav: doc.nav,
    });
    writeLocalStore(store);
    return doc;
  },

  async updateInvestment(id: string, patch: Partial<InvestmentDoc>): Promise<InvestmentDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const update: Record<string, any> = { ...patch };
      delete update._id;
      if (patch.date) update.date = new Date(patch.date);
      if (patch.goalId && mongoose.Types.ObjectId.isValid(patch.goalId)) {
        update.goalId = new mongoose.Types.ObjectId(patch.goalId);
      }
      const updated = await InvestmentModel.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
      return updated ? serializeInvestment(updated) : null;
    }

    const store = readLocalStore();
    const idx = store.investments.findIndex((i) => i._id === id);
    if (idx === -1) return null;
    store.investments[idx] = { ...store.investments[idx], ...patch, _id: id };
    writeLocalStore(store);
    return store.investments[idx];
  },

  async deleteInvestment(id: string): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await InvestmentModel.findByIdAndDelete(id);
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.investments.length;
    store.investments = store.investments.filter((i) => i._id !== id);
    if (store.investments.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- REDEMPTIONS ---
  async listRedemptions(goalId?: string): Promise<RedemptionDoc[]> {
    if (isMongoConnected()) {
      const filter =
        goalId && mongoose.Types.ObjectId.isValid(goalId)
          ? { goalId: new mongoose.Types.ObjectId(goalId) }
          : {};
      const docs = await RedemptionModel.find(filter).sort({ date: -1 }).lean();
      return docs.map(serializeRedemption);
    }
    const items = readLocalStore().redemptions;
    const filtered = goalId ? items.filter((r) => r.goalId === goalId) : items;
    return [...filtered].sort((a, b) => b.date.localeCompare(a.date));
  },

  async createRedemption(input: Omit<RedemptionDoc, '_id'>): Promise<RedemptionDoc> {
    const amount = Math.max(0, Number(input.amount) || 0);
    const nav = Math.max(0, Number(input.nav) || 0);
    const units =
      Number(input.units) > 0 ? Number(input.units) : nav > 0 ? Number((amount / nav).toFixed(4)) : 0;

    if (isMongoConnected()) {
      const created = await RedemptionModel.create({
        ...input,
        date: new Date(input.date),
        goalId: new mongoose.Types.ObjectId(input.goalId),
        amount,
        units,
        nav,
      });
      return serializeRedemption(created.toObject());
    }

    const store = readLocalStore();
    const doc: RedemptionDoc = {
      ...input,
      _id: newId(),
      date: toIsoDate(input.date),
      amount,
      units,
      nav,
    };
    store.redemptions.push(doc);
    writeLocalStore(store);
    return doc;
  },

  async updateRedemption(id: string, patch: Partial<RedemptionDoc>): Promise<RedemptionDoc | null> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const update: Record<string, any> = { ...patch };
      delete update._id;
      if (patch.date) update.date = new Date(patch.date);
      if (patch.goalId && mongoose.Types.ObjectId.isValid(patch.goalId)) {
        update.goalId = new mongoose.Types.ObjectId(patch.goalId);
      }
      const updated = await RedemptionModel.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
      return updated ? serializeRedemption(updated) : null;
    }

    const store = readLocalStore();
    const idx = store.redemptions.findIndex((r) => r._id === id);
    if (idx === -1) return null;
    store.redemptions[idx] = { ...store.redemptions[idx], ...patch, _id: id };
    writeLocalStore(store);
    return store.redemptions[idx];
  },

  async deleteRedemption(id: string): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await RedemptionModel.findByIdAndDelete(id);
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.redemptions.length;
    store.redemptions = store.redemptions.filter((r) => r._id !== id);
    if (store.redemptions.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- HOLDINGS VALUATIONS ---
  async listHoldings(): Promise<HoldingDoc[]> {
    if (isMongoConnected()) {
      const docs = await HoldingModel.find().lean();
      return docs.map(serializeHolding);
    }
    return readLocalStore().holdings;
  },

  async upsertHoldingFromTx(params: {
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
    await HoldingModel.findOneAndUpdate(
      {
        goalId: new mongoose.Types.ObjectId(params.goalId),
        schemeName: params.schemeName,
        folioNumber: params.folioNumber,
      },
      {
        $setOnInsert: {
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
    const targetKey = makeHoldingKey(params.goalId, params.schemeName, params.folioNumber);
    const existing = store.holdings.find(
      (h) => makeHoldingKey(h.goalId, h.schemeName, h.folioNumber) === targetKey
    );
    const now = new Date().toISOString();
    if (existing) {
      if (params.nav > 0) existing.currentNav = params.nav;
      existing.updatedAt = now;
    } else {
      store.holdings.push({
        _id: newId(),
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
      });
    }
  },

  async upsertHoldingValuation(input: Partial<HoldingDoc>): Promise<HoldingDoc> {
    const goalId = String(input.goalId ?? '');
    const schemeName = String(input.schemeName ?? '').trim();
    const folioNumber = String(input.folioNumber ?? '').trim();

    if (isMongoConnected()) {
      const updated = await HoldingModel.findOneAndUpdate(
        {
          goalId: new mongoose.Types.ObjectId(goalId),
          schemeName,
          folioNumber,
        },
        {
          $set: {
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
      (h) => makeHoldingKey(h.goalId, h.schemeName, h.folioNumber) === key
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

    const created: HoldingDoc = {
      _id: newId(),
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
    };
    store.holdings.push(created);
    writeLocalStore(store);
    return created;
  },

  // --- FOLIO GOAL MAPPINGS ---
  async listFolioMappings(): Promise<FolioGoalMappingDoc[]> {
    if (isMongoConnected()) {
      const docs = await FolioGoalMappingModel.find().lean();
      return docs.map((d) => ({
        _id: String(d._id),
        folioNumber: String(d.folioNumber),
        isin: String(d.isin ?? ''),
        schemeName: String(d.schemeName),
        defaultGoalId: String(d.defaultGoalId),
        accountHolder: String(d.accountHolder ?? 'Primary'),
      }));
    }
    return readLocalStore().folioGoalMappings;
  },

  async upsertFolioMapping(
    input: Omit<FolioGoalMappingDoc, '_id'>
  ): Promise<FolioGoalMappingDoc> {
    if (isMongoConnected()) {
      const doc = await FolioGoalMappingModel.findOneAndUpdate(
        { folioNumber: input.folioNumber, schemeName: input.schemeName },
        {
          $set: {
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
        m.folioNumber.toLowerCase() === input.folioNumber.toLowerCase() &&
        m.schemeName.toLowerCase() === input.schemeName.toLowerCase()
    );
    if (idx !== -1) {
      store.folioGoalMappings[idx] = { ...store.folioGoalMappings[idx], ...input };
      writeLocalStore(store);
      return store.folioGoalMappings[idx];
    }
    const created: FolioGoalMappingDoc = { _id: newId(), ...input };
    store.folioGoalMappings.push(created);
    writeLocalStore(store);
    return created;
  },

  async deleteFolioMapping(id: string): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await FolioGoalMappingModel.findByIdAndDelete(id);
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.folioGoalMappings.length;
    store.folioGoalMappings = store.folioGoalMappings.filter((m) => m._id !== id);
    if (store.folioGoalMappings.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- SNAPSHOTS ---
  async listSnapshots(): Promise<PortfolioSnapshotDoc[]> {
    if (isMongoConnected()) {
      const docs = await PortfolioSnapshotModel.find().sort({ year: -1 }).lean();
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
    return [...readLocalStore().portfolioSnapshots].sort((a, b) => b.year - a.year);
  },

  async createSnapshotFromCurrentPortfolio(params: {
    year: number;
    label: string;
    benchmarkReturnPercent: number;
    notes: string;
  }): Promise<PortfolioSnapshotDoc> {
    const dashboard = await this.getDashboardSummary();
    const investments = await this.listInvestments();
    const yearStr = String(params.year);

    const currentYearInvestment = investments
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
        const yearInvested = investments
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
      const created = await PortfolioSnapshotModel.create(payload);
      return { _id: String(created._id), ...payload };
    }

    const store = readLocalStore();
    const doc: PortfolioSnapshotDoc = { _id: newId(), ...payload };
    store.portfolioSnapshots.unshift(doc);
    writeLocalStore(store);
    return doc;
  },

  async deleteSnapshot(id: string): Promise<boolean> {
    if (isMongoConnected()) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const res = await PortfolioSnapshotModel.findByIdAndDelete(id);
      return Boolean(res);
    }
    const store = readLocalStore();
    const before = store.portfolioSnapshots.length;
    store.portfolioSnapshots = store.portfolioSnapshots.filter((s) => s._id !== id);
    if (store.portfolioSnapshots.length !== before) {
      writeLocalStore(store);
      return true;
    }
    return false;
  },

  // --- USER SETTINGS ---
  async getSettings(): Promise<UserSettingsDoc> {
    if (isMongoConnected()) {
      let doc = await UserSettingsModel.findOne().lean();
      if (!doc) {
        const created = await UserSettingsModel.create({});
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

  async updateSettings(patch: Partial<UserSettingsDoc>): Promise<UserSettingsDoc> {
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
        {},
        { $set: safePatch },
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

  // --- ANNUAL INFLOW AGGREGATION (MongoDB Aggregation Pipeline when connected) ---
  async getActualAnnualInflowsByGoal(): Promise<Record<string, Record<number, number>>> {
    const map: Record<string, Record<number, number>> = {};

    if (isMongoConnected()) {
      const pipeline = [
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

    const investments = readLocalStore().investments;
    for (const inv of investments) {
      const yr = Number(inv.date.slice(0, 4));
      if (!Number.isFinite(yr)) continue;
      if (!map[inv.goalId]) map[inv.goalId] = {};
      map[inv.goalId][yr] = (map[inv.goalId][yr] ?? 0) + inv.amount;
    }
    return map;
  },

  // --- DASHBOARD AGGREGATION ---
  async getDashboardSummary(): Promise<DashboardSummary> {
    const [goals, investments, redemptions, holdingsValuations, inflowsByGoal] = await Promise.all([
      this.listGoals(),
      this.listInvestments(),
      this.listRedemptions(),
      this.listHoldings(),
      this.getActualAnnualInflowsByGoal(),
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

      const projection = calculateGoalProjection({
        goal,
        actualAnnualInflowsByYear: inflowsByGoal[goal._id] ?? {},
        actualEquityValue: gEq,
        actualDebtValue: gDt,
        currentYear,
      });

      const currentRow =
        projection.rows.find((r) => r.year === currentYear) ?? projection.rows[0];

      return {
        goalId: goal._id,
        goalName: goal.name,
        goalType: goal.type,
        targetYear: goal.targetYear,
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
      goalSummaries,
      fundHouseExposure,
      holdings: computedHoldings,
    };
  },

  async getGoalProjection(goalId: string): Promise<GoalProjectionResult | null> {
    const goal = await this.getGoal(goalId);
    if (!goal) return null;

    const [investments, redemptions, holdingsValuations, inflowsByGoal] = await Promise.all([
      this.listInvestments(goalId),
      this.listRedemptions(goalId),
      this.listHoldings(),
      this.getActualAnnualInflowsByGoal(),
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

    return calculateGoalProjection({
      goal,
      actualAnnualInflowsByYear: inflowsByGoal[goalId] ?? {},
      actualEquityValue,
      actualDebtValue,
      currentYear: new Date().getFullYear(),
    });
  },

  // --- DEDUPLICATION INDEX LOOKUP FOR CAMS IMPORT ---
  async getExistingTransactionFingerprints(): Promise<Set<string>> {
    const [investments, redemptions] = await Promise.all([
      this.listInvestments(),
      this.listRedemptions(),
    ]);
    const set = new Set<string>();
    for (const inv of investments) set.add(buildDedupFingerprint(inv));
    for (const red of redemptions) set.add(buildDedupFingerprint(red));
    return set;
  },

  // --- TRANSACTIONAL BULK CAMS IMPORT ---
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
  }): Promise<{
    importBatchId: string;
    investmentsInserted: number;
    redemptionsInserted: number;
    mappingsUpdated: number;
  }> {
    const importBatchId = `cams-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const invRows = params.rows.filter((r) => r.targetCollection === 'investments');
    const redRows = params.rows.filter((r) => r.targetCollection === 'redemptions');
    const portfolioValuations = Array.isArray(params.portfolios) ? params.portfolios : [];

    // Deduplicate mappings to persist
    const mappingPairs = new Map<
      string,
      { folioNumber: string; isin: string; schemeName: string; defaultGoalId: string }
    >();
    if (params.rememberMappings) {
      for (const r of params.rows) {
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

    if (isMongoConnected()) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          if (invRows.length > 0) {
            await InvestmentModel.insertMany(
              invRows.map((r) => ({
                date: new Date(r.date),
                goalId: new mongoose.Types.ObjectId(r.goalId),
                fundHouse: r.fundHouse,
                fundType: r.fundType,
                category: r.category,
                schemeName: r.schemeName,
                folioNumber: r.folioNumber,
                isin: r.isin,
                transactionType: ['SIP', 'PURCHASE', 'SWITCH_IN', 'OPENING_BALANCE'].includes(
                  r.transactionType
                )
                  ? r.transactionType
                  : 'PURCHASE',
                amount: Math.abs(Number(r.amount) || 0),
                units: Math.abs(Number(r.units) || 0),
                nav: Math.abs(Number(r.nav) || 0),
                accountHolder: 'Primary',
                notes: r.description || 'Imported via CAMS AI',
                source: 'CAMS_AI',
                importBatchId,
              })),
              { session }
            );
          }

          if (redRows.length > 0) {
            await RedemptionModel.insertMany(
              redRows.map((r) => ({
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
                goalId: new mongoose.Types.ObjectId(r.goalId),
                schemeName: r.schemeName,
                folioNumber: r.folioNumber,
              },
              {
                $setOnInsert: {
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
                goalId: new mongoose.Types.ObjectId(p.goalId),
                schemeName: p.schemeName,
                folioNumber: p.folioNumber,
              },
              {
                $set: {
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
              { folioNumber: m.folioNumber, schemeName: m.schemeName },
              {
                $set: {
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

      return {
        importBatchId,
        investmentsInserted: invRows.length,
        redemptionsInserted: redRows.length,
        mappingsUpdated: mappingPairs.size,
      };
    }

    // Atomic JSON store transaction
    const store = readLocalStore();
    for (const r of invRows) {
      store.investments.push({
        _id: newId(),
        date: toIsoDate(r.date),
        goalId: r.goalId,
        fundHouse: r.fundHouse,
        fundType: r.fundType,
        category: r.category,
        schemeName: r.schemeName,
        folioNumber: r.folioNumber,
        isin: r.isin,
        transactionType: (['SIP', 'PURCHASE', 'SWITCH_IN', 'OPENING_BALANCE'].includes(
          r.transactionType
        )
          ? r.transactionType
          : 'PURCHASE') as InvestmentDoc['transactionType'],
        amount: Math.abs(Number(r.amount) || 0),
        units: Math.abs(Number(r.units) || 0),
        nav: Math.abs(Number(r.nav) || 0),
        accountHolder: 'Primary',
        notes: r.description || 'Imported via CAMS AI',
        source: 'CAMS_AI',
        importBatchId,
      });
      this.upsertHoldingInStore(store, {
        goalId: r.goalId,
        fundHouse: r.fundHouse,
        fundType: r.fundType,
        category: r.category,
        schemeName: r.schemeName,
        folioNumber: r.folioNumber,
        isin: r.isin,
        nav: Math.abs(Number(r.nav) || 0),
      });
    }

    for (const r of redRows) {
      store.redemptions.push({
        _id: newId(),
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
      });
    }

    // Apply authoritative closing NAV from CAMS portfolio summary so market values match CAS
    for (const p of portfolioValuations) {
      if (!p.goalId || !p.schemeName || !p.folioNumber) continue;
      this.upsertHoldingInStore(store, {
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
          existing.folioNumber.toLowerCase() === m.folioNumber.toLowerCase() &&
          existing.schemeName.toLowerCase() === m.schemeName.toLowerCase()
      );
      if (idx !== -1) {
        store.folioGoalMappings[idx].defaultGoalId = m.defaultGoalId;
        store.folioGoalMappings[idx].isin = m.isin || store.folioGoalMappings[idx].isin;
      } else {
        store.folioGoalMappings.push({
          _id: newId(),
          folioNumber: m.folioNumber,
          isin: m.isin,
          schemeName: m.schemeName,
          defaultGoalId: m.defaultGoalId,
          accountHolder: 'Primary',
        });
      }
    }

    writeLocalStore(store);

    return {
      importBatchId,
      investmentsInserted: invRows.length,
      redemptionsInserted: redRows.length,
      mappingsUpdated: mappingPairs.size,
    };
  },

  // --- EXPORT & SEED RESET ---
  async exportAllCollections(): Promise<FullStoreState> {
    const [
      goals,
      investments,
      redemptions,
      holdings,
      folioGoalMappings,
      portfolioSnapshots,
      userSettings,
    ] = await Promise.all([
      this.listGoals(),
      this.listInvestments(),
      this.listRedemptions(),
      this.listHoldings(),
      this.listFolioMappings(),
      this.listSnapshots(),
      this.getSettings(),
    ]);

    return {
      goals,
      investments,
      redemptions,
      holdings,
      folioGoalMappings,
      portfolioSnapshots,
      userSettings,
    };
  },

  async resetToSeedData(): Promise<void> {
    if (isMongoConnected()) {
      await Promise.all([
        GoalModel.deleteMany({}),
        InvestmentModel.deleteMany({}),
        RedemptionModel.deleteMany({}),
        HoldingModel.deleteMany({}),
        FolioGoalMappingModel.deleteMany({}),
        PortfolioSnapshotModel.deleteMany({}),
        UserSettingsModel.deleteMany({}),
      ]);
      await ensureSeededMongo();
      return;
    }
    writeLocalStore(createSeedState());
  },
};
