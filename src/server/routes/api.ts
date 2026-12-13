import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { DEFAULT_OWNER_ID, repository } from '../db/repository.ts';
import {
  extractTextFromPdfBuffer,
  runCamsAiExtraction,
  SAMPLE_CAMS_STATEMENT_TEXT,
} from '../services/camsExtractor.ts';
import { buildMultiSheetXlsxBuffer } from '../services/xlsxBuilder.ts';

function resolveOwnerId(_req: Request): string {
  // Server-derived workspace owner boundary — never trust ownerId from untrusted client body
  return DEFAULT_OWNER_ID;
}

const router = Router();

// Keep uploaded PDFs strictly in RAM (max 15MB) — never write sensitive statements to disk
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf')
    ) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files (.pdf) are supported for CAMS statement upload.'));
    }
  },
});

function sanitizePlainObject<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePlainObject(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Block NoSQL operator injection keys like $gt, $set, __proto__, constructor
      if (k.startsWith('$') || k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      clean[k] = sanitizePlainObject(v);
    }
    return clean as T;
  }
  return value;
}

router.use((req, _res, next) => {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizePlainObject(req.body);
  }
  next();
});

// --- DASHBOARD ---
router.get('/dashboard', async (_req: Request, res: Response) => {
  try {
    const summary = await repository.getDashboardSummary();
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load dashboard' });
  }
});

// --- GOALS ---
router.get('/goals', async (_req: Request, res: Response) => {
  try {
    const goals = await repository.listGoals();
    res.json(goals);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list goals' });
  }
});

router.post('/goals', async (req: Request, res: Response) => {
  try {
    if (!req.body?.name || typeof req.body.name !== 'string') {
      res.status(400).json({ error: 'Goal name is required' });
      return;
    }
    const created = await repository.createGoal(req.body);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create goal' });
  }
});

router.get('/goals/:id', async (req: Request, res: Response) => {
  try {
    const goal = await repository.getGoal(String(req.params.id));
    if (!goal) {
      res.status(404).json({ error: 'Goal not found' });
      return;
    }
    res.json(goal);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch goal' });
  }
});

router.patch('/goals/:id', async (req: Request, res: Response) => {
  try {
    const updated = await repository.updateGoal(String(req.params.id), req.body);
    if (!updated) {
      res.status(404).json({ error: 'Goal not found' });
      return;
    }
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update goal' });
  }
});

router.delete('/goals/:id', async (req: Request, res: Response) => {
  try {
    const ok = await repository.deleteGoal(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Goal not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete goal' });
  }
});

router.get('/goals/:id/projection', async (req: Request, res: Response) => {
  try {
    const projection = await repository.getGoalProjection(String(req.params.id));
    if (!projection) {
      res.status(404).json({ error: 'Goal not found' });
      return;
    }
    res.json(projection);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to calculate projection' });
  }
});

router.post('/goals/:id/sip-modify', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const body = req.body ?? {};
    const action =
      body.action === 'PAUSE' || body.action === 'RESUME' || body.action === 'SKIP_MONTHS'
        ? body.action
        : 'MODIFY';
    const effectiveDate =
      typeof body.effectiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveDate)
        ? body.effectiveDate
        : new Date().toISOString().slice(0, 10);
    const newMonthlySip = Number(body.newMonthlySip ?? 0);
    if (!Number.isFinite(newMonthlySip) || newMonthlySip < 0) {
      res.status(400).json({ error: 'Monthly SIP must be a non-negative number' });
      return;
    }

    const result = await repository.modifyGoalSip(String(req.params.id), ownerId, {
      action,
      newMonthlySip,
      effectiveDate,
      applyForwardYears: body.applyForwardYears !== false,
      sipDayOfMonth:
        body.sipDayOfMonth !== undefined
          ? Math.max(1, Math.min(28, Math.round(Number(body.sipDayOfMonth) || 5)))
          : undefined,
      pausedUntil:
        typeof body.pausedUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.pausedUntil)
          ? body.pausedUntil
          : null,
      skippedMonths: Array.isArray(body.skippedMonths)
        ? body.skippedMonths.filter((m: unknown) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
        : undefined,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 240) : '',
      strategyChosen:
        body.strategyChosen === 'MAINTAIN_DATE' ||
        body.strategyChosen === 'EXTEND_DATE' ||
        body.strategyChosen === 'ADJUST_TARGET'
          ? body.strategyChosen
          : 'CUSTOM',
      customTargetYear:
        body.customTargetYear !== undefined ? Number(body.customTargetYear) : undefined,
      customBaseTargetNeed:
        body.customBaseTargetNeed !== undefined ? Number(body.customBaseTargetNeed) : undefined,
    });

    if (!result) {
      res.status(404).json({ error: 'Goal not found' });
      return;
    }
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to modify goal SIP';
    res.status(msg.startsWith('Forbidden') ? 403 : 400).json({ error: msg });
  }
});

// --- INVESTMENTS ---
router.get('/investments', async (req: Request, res: Response) => {
  try {
    const goalId = typeof req.query.goalId === 'string' ? req.query.goalId : undefined;
    const rows = await repository.listInvestments(goalId);
    res.json(rows);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to list investments' });
  }
});

router.post('/investments', async (req: Request, res: Response) => {
  try {
    if (!req.body?.goalId || !req.body?.schemeName || !req.body?.date) {
      res.status(400).json({ error: 'goalId, schemeName, and date are required' });
      return;
    }
    const created = await repository.createInvestment({
      date: String(req.body.date),
      goalId: String(req.body.goalId),
      fundHouse: String(req.body.fundHouse || 'Unknown AMC'),
      fundType: req.body.fundType || 'EQUITY',
      category: String(req.body.category || 'General'),
      schemeName: String(req.body.schemeName),
      folioNumber: String(req.body.folioNumber || 'MANUAL'),
      isin: String(req.body.isin || ''),
      transactionType: req.body.transactionType || 'SIP',
      amount: Number(req.body.amount || 0),
      units: Number(req.body.units || 0),
      nav: Number(req.body.nav || 0),
      accountHolder: String(req.body.accountHolder || 'Primary'),
      notes: String(req.body.notes || ''),
      source: req.body.source === 'CAMS_AI' ? 'CAMS_AI' : 'MANUAL',
    });
    res.status(201).json(created);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to create investment' });
  }
});

router.patch('/investments/:id', async (req: Request, res: Response) => {
  try {
    const updated = await repository.updateInvestment(String(req.params.id), req.body);
    if (!updated) {
      res.status(404).json({ error: 'Investment not found' });
      return;
    }
    res.json(updated);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to update investment' });
  }
});

router.patch('/investments/:id/status', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const status = req.body?.status;
    if (
      status !== 'EXECUTED' &&
      status !== 'PENDING' &&
      status !== 'SKIPPED' &&
      status !== 'MISSED'
    ) {
      res.status(400).json({ error: 'Valid execution status (EXECUTED, PENDING, SKIPPED, MISSED) is required' });
      return;
    }

    const updated = await repository.updateScheduledInvestmentStatus(
      String(req.params.id),
      ownerId,
      status,
      {
        amount: req.body?.amount !== undefined ? Number(req.body.amount) : undefined,
        nav: req.body?.nav !== undefined ? Number(req.body.nav) : undefined,
        units: req.body?.units !== undefined ? Number(req.body.units) : undefined,
        date:
          typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
            ? req.body.date
            : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 240) : undefined,
      }
    );
    if (!updated) {
      res.status(404).json({ error: 'Investment not found' });
      return;
    }
    res.json(updated);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to update investment status' });
  }
});

router.delete('/investments/:id', async (req: Request, res: Response) => {
  try {
    const ok = await repository.deleteInvestment(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Investment not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to delete investment' });
  }
});

// --- AUTOMATED SIP SCHEDULES (Owner-Scoped + Idempotent Execution Runner) ---
router.get('/sip-schedules', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const schedules = await repository.listSipSchedules(ownerId);
    res.json(schedules);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to load SIP schedules' });
  }
});

router.post('/sip-schedules', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const created = await repository.createSipSchedule(ownerId, req.body ?? {});
    res.status(201).json(created);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to create SIP schedule' });
  }
});

router.post('/sip-schedules/run', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const asOfDate =
      typeof req.body?.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.asOfDate)
        ? req.body.asOfDate
        : new Date().toISOString().slice(0, 10);
    const result = await repository.runDueSipSchedules(asOfDate, ownerId);
    res.json(result);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to run SIP scheduler' });
  }
});

router.patch('/sip-schedules/:id', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const updated = await repository.updateSipSchedule(
      String(req.params.id),
      ownerId,
      req.body ?? {}
    );
    if (!updated) {
      res.status(404).json({ error: 'SIP schedule not found' });
      return;
    }
    res.json(updated);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to update SIP schedule' });
  }
});

router.post('/sip-schedules/:id/skip-next', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const result = await repository.skipNextSipInstallment(String(req.params.id), ownerId);
    if (!result) {
      res.status(404).json({ error: 'Active SIP schedule or upcoming installment not found' });
      return;
    }
    res.json(result);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to skip next installment' });
  }
});

router.delete('/sip-schedules/:id', async (req: Request, res: Response) => {
  try {
    const ownerId = resolveOwnerId(req);
    const ok = await repository.deleteSipSchedule(String(req.params.id), ownerId);
    if (!ok) {
      res.status(404).json({ error: 'SIP schedule not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to delete SIP schedule' });
  }
});

// --- REDEMPTIONS ---
router.get('/redemptions', async (req: Request, res: Response) => {
  try {
    const goalId = typeof req.query.goalId === 'string' ? req.query.goalId : undefined;
    const rows = await repository.listRedemptions(goalId);
    res.json(rows);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to list redemptions' });
  }
});

router.post('/redemptions', async (req: Request, res: Response) => {
  try {
    if (!req.body?.goalId || !req.body?.schemeName || !req.body?.date) {
      res.status(400).json({ error: 'goalId, schemeName, and date are required' });
      return;
    }
    const created = await repository.createRedemption({
      date: String(req.body.date),
      goalId: String(req.body.goalId),
      fundHouse: String(req.body.fundHouse || 'Unknown AMC'),
      fundType: req.body.fundType || 'EQUITY',
      category: String(req.body.category || 'General'),
      schemeName: String(req.body.schemeName),
      folioNumber: String(req.body.folioNumber || 'MANUAL'),
      isin: String(req.body.isin || ''),
      transactionType: req.body.transactionType === 'SWITCH_OUT' ? 'SWITCH_OUT' : 'REDEMPTION',
      amount: Number(req.body.amount || 0),
      units: Number(req.body.units || 0),
      nav: Number(req.body.nav || 0),
      realizedGains: Number(req.body.realizedGains || 0),
      reason: String(req.body.reason || ''),
      source: req.body.source === 'CAMS_AI' ? 'CAMS_AI' : 'MANUAL',
    });
    res.status(201).json(created);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to create redemption' });
  }
});

router.patch('/redemptions/:id', async (req: Request, res: Response) => {
  try {
    const updated = await repository.updateRedemption(String(req.params.id), req.body);
    if (!updated) {
      res.status(404).json({ error: 'Redemption not found' });
      return;
    }
    res.json(updated);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to update redemption' });
  }
});

router.delete('/redemptions/:id', async (req: Request, res: Response) => {
  try {
    const ok = await repository.deleteRedemption(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Redemption not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to delete redemption' });
  }
});

// --- HOLDINGS VALUATIONS ---
router.get('/holdings', async (_req: Request, res: Response) => {
  try {
    const rows = await repository.listHoldings();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list holdings' });
  }
});

router.put('/holdings', async (req: Request, res: Response) => {
  try {
    if (!req.body?.goalId || !req.body?.schemeName || !req.body?.folioNumber) {
      res.status(400).json({ error: 'goalId, schemeName, and folioNumber are required' });
      return;
    }
    const updated = await repository.upsertHoldingValuation(req.body);
    res.json(updated);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to update holding valuation' });
  }
});

// --- FOLIO GOAL MAPPINGS ---
router.get('/folio-mappings', async (_req: Request, res: Response) => {
  try {
    const rows = await repository.listFolioMappings();
    res.json(rows);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to list folio mappings' });
  }
});

router.put('/folio-mappings', async (req: Request, res: Response) => {
  try {
    if (!req.body?.folioNumber || !req.body?.schemeName || !req.body?.defaultGoalId) {
      res.status(400).json({ error: 'folioNumber, schemeName, and defaultGoalId are required' });
      return;
    }
    const saved = await repository.upsertFolioMapping({
      folioNumber: String(req.body.folioNumber),
      isin: String(req.body.isin || ''),
      schemeName: String(req.body.schemeName),
      defaultGoalId: String(req.body.defaultGoalId),
      accountHolder: String(req.body.accountHolder || 'Primary'),
    });
    res.json(saved);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to save folio mapping' });
  }
});

router.delete('/folio-mappings/:id', async (req: Request, res: Response) => {
  try {
    const ok = await repository.deleteFolioMapping(String(req.params.id));
    res.json({ deleted: ok });
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to delete folio mapping' });
  }
});

// --- ANNUAL PORTFOLIO SNAPSHOTS ---
router.get('/snapshots', async (_req: Request, res: Response) => {
  try {
    const rows = await repository.listSnapshots();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list snapshots' });
  }
});

router.post('/snapshots', async (req: Request, res: Response) => {
  try {
    const year = Number(req.body?.year) || new Date().getFullYear();
    const created = await repository.createSnapshotFromCurrentPortfolio({
      year,
      label: String(req.body?.label || `FY ${year} Annual Audit`),
      benchmarkReturnPercent: Number(req.body?.benchmarkReturnPercent ?? 11),
      notes: String(req.body?.notes || ''),
    });
    res.status(201).json(created);
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to capture snapshot' });
  }
});

router.delete('/snapshots/:id', async (req: Request, res: Response) => {
  try {
    const ok = await repository.deleteSnapshot(String(req.params.id));
    res.json({ deleted: ok });
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Failed to delete snapshot' });
  }
});

// --- SETTINGS ---
router.get('/settings', async (_req: Request, res: Response) => {
  try {
    const settings = await repository.getSettings();
    res.json({
      ...settings,
      storageMode: repository.storageMode(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings' });
  }
});

router.patch('/settings', async (req: Request, res: Response) => {
  try {
    const updated = await repository.updateSettings(req.body);
    res.json({
      ...updated,
      storageMode: repository.storageMode(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (err) {
    res
      .status(400)
      .json({ error: err instanceof Error ? err.message : 'Failed to update settings' });
  }
});

// --- CAMS AI EXTRACTOR ---
router.get('/cams/sample', (_req: Request, res: Response) => {
  res.json({ sampleText: SAMPLE_CAMS_STATEMENT_TEXT });
});

router.post('/cams/extract', upload.single('file'), async (req: Request, res: Response) => {
  try {
    const preferredModel =
      typeof req.body?.model === 'string' ? req.body.model : undefined;
    const password =
      typeof req.body?.password === 'string' && req.body.password.length > 0
        ? req.body.password
        : undefined;

    let pages: string[] = [];
    let pageCount = 1;
    let hasSelectableText = true;
    let pdfBuffer: Buffer | undefined;

    if (req.file) {
      pdfBuffer = req.file.buffer;
      const extracted = await extractTextFromPdfBuffer(req.file.buffer, password);
      pages = extracted.pages;
      pageCount = extracted.pageCount;
      hasSelectableText = extracted.hasSelectableText;
    } else if (typeof req.body?.statementText === 'string' && req.body.statementText.trim()) {
      pages = [req.body.statementText.trim()];
      pageCount = 1;
      hasSelectableText = true;
    } else {
      res
        .status(400)
        .json({ error: 'Upload a CAMS/MFCentral PDF or paste statement text to extract.' });
      return;
    }

    const result = await runCamsAiExtraction({
      pages,
      pdfBuffer,
      pageCount,
      hasSelectableText,
      preferredModel,
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'CAMS extraction failed';
    const status = message.toLowerCase().includes('password') ? 422 : 500;
    res.status(status).json({ error: message });
  }
});

router.post('/cams/import', async (req: Request, res: Response) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const portfolios = Array.isArray(req.body?.portfolios) ? req.body.portfolios : [];
    const rememberMappings = Boolean(req.body?.rememberMappings);
    if (rows.length === 0) {
      res.status(400).json({ error: 'No approved rows selected for import.' });
      return;
    }
    const missingGoal = rows.some(
      (r: { goalId?: unknown }) => !r?.goalId || typeof r.goalId !== 'string' || !r.goalId.trim()
    );
    if (missingGoal) {
      res
        .status(400)
        .json({ error: 'Every selected portfolio and transaction must be tagged to a Goal before importing.' });
      return;
    }
    const result = await repository.bulkImportCamsRows({
      rows,
      portfolios,
      rememberMappings,
    });
    res.json(result);
  } catch (err) {
    res
      .status(500)
      .json({ error: err instanceof Error ? err.message : 'Transactional bulk import failed' });
  }
});

// --- DATA EXPORT & SEED RESET ---
router.get('/export/json', async (_req: Request, res: Response) => {
  try {
    const backup = await repository.exportAllCollections();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="glidepath-backup-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed' });
  }
});

router.get('/export/xlsx', async (_req: Request, res: Response) => {
  try {
    const [backup, dashboard] = await Promise.all([
      repository.exportAllCollections(),
      repository.getDashboardSummary(),
    ]);

    const buf = buildMultiSheetXlsxBuffer([
      {
        name: 'Holdings',
        rows: dashboard.holdings.map((h) => ({
          Goal: h.goalName,
          'Fund House': h.fundHouse,
          Scheme: h.schemeName,
          Folio: h.folioNumber,
          Type: h.fundType,
          Category: h.category,
          Status: h.status,
          'Net Invested (INR)': h.netInvested,
          'Current Value (INR)': h.currentValue,
          'Realized Gains (INR)': h.realizedGains,
          'Unrealized Gains (INR)': h.unrealizedGains,
          'Return %': h.returnPercent,
          Notes: h.notes,
        })),
      },
      {
        name: 'Goals',
        rows: backup.goals.map((g) => ({
          Name: g.name,
          Type: g.type,
          'Start Year': g.startYear,
          'Target Year': g.targetYear,
          'Starting Corpus (INR)': g.startingCorpus,
          'Initial Monthly SIP (INR)': g.initialMonthlySip,
          'Base Target Need (INR)': g.baseTargetNeed,
          'Inflation %': g.inflationRate,
          'Equity Return %': g.equityReturnAssumption,
          'Debt Return %': g.debtReturnAssumption,
          'Drift Threshold %': g.rebalanceDriftThreshold,
        })),
      },
      {
        name: 'Investments',
        rows: backup.investments.map((i) => ({
          Date: i.date,
          GoalId: i.goalId,
          'Fund House': i.fundHouse,
          Scheme: i.schemeName,
          Folio: i.folioNumber,
          Type: i.fundType,
          Category: i.category,
          TxType: i.transactionType,
          'Amount (INR)': i.amount,
          Units: i.units,
          NAV: i.nav,
          Source: i.source,
          Notes: i.notes,
        })),
      },
      {
        name: 'Redemptions',
        rows: backup.redemptions.map((r) => ({
          Date: r.date,
          GoalId: r.goalId,
          'Fund House': r.fundHouse,
          Scheme: r.schemeName,
          Folio: r.folioNumber,
          Type: r.fundType,
          TxType: r.transactionType,
          'Amount (INR)': r.amount,
          Units: r.units,
          NAV: r.nav,
          'Realized Gains (INR)': r.realizedGains,
          Reason: r.reason,
          Source: r.source,
        })),
      },
      {
        name: 'Annual Snapshots',
        rows: backup.portfolioSnapshots.map((s) => ({
          Year: s.year,
          Label: s.label,
          Date: s.snapshotDate,
          'Existing Corpus': s.existingCorpus,
          'Current Year Investment': s.currentYearInvestment,
          'Current Value': s.currentValue,
          Gains: s.gains,
          'Gain %': s.gainPercent,
          'Benchmark %': s.benchmarkReturnPercent,
          'Target Corpus': s.targetCorpus,
          'Funding Ratio %': s.goalFundingRatio,
          Notes: s.notes,
        })),
      },
      {
        name: 'Folio Mappings',
        rows: backup.folioGoalMappings.map((m) => ({
          Folio: m.folioNumber,
          ISIN: m.isin,
          Scheme: m.schemeName,
          GoalId: m.defaultGoalId,
          Holder: m.accountHolder,
        })),
      },
      {
        name: 'SIP Schedules',
        rows: (backup.sipSchedules ?? []).map((s) => ({
          GoalId: s.goalId,
          Portfolio: s.portfolioName,
          Scheme: s.schemeName,
          Asset: s.assetAllocation,
          'Amount (INR)': s.amount,
          Day: s.dayOfMonth,
          Frequency: s.frequency,
          StartDate: s.startDate,
          EndDate: s.endDate ?? '',
          Status: s.status,
          LastGenerated: s.lastGeneratedDate ?? '',
        })),
      },
    ]);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="glidepath-portfolio-${new Date().toISOString().slice(0, 10)}.xlsx"`
    );
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Excel export failed' });
  }
});

router.post('/admin/reset-seed', async (_req: Request, res: Response) => {
  try {
    await repository.resetToSeedData();
    res.json({ reset: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Reset failed' });
  }
});

export default router;
