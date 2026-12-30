import type {
  CamsReconciliationStatus,
  CamsReconciliationSummary,
  CamsRowReconciliationMatch,
  CamsScheduleMonthReconciliation,
  CamsTransactionType,
  ExtractedCamsRow,
  FundType,
  GoalDoc,
  InvestmentDoc,
  SipScheduleDoc,
} from './types.ts';

const SIP_DESCRIPTION_REGEX =
  /\b(?:sip|systematic\s+investment|auto\s*debit|ecs|nach|mandate|instal(?:l)?ment|e-?sip)\b/i;

const PLACEHOLDER_FOLIOS = new Set([
  '',
  'auto-sip',
  'lumpsum',
  'ppf',
  'epf',
  'fd',
  'rd',
  'rebalance-sip',
  'na',
  'n/a',
]);

function normalizeText(value: string | undefined | null): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:direct|regular|plan|growth|idcw|dividend|payout|reinvestment|option|fund|mutual)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeFolio(value: string | undefined | null): string {
  const cleaned = String(value ?? '').replace(/\s+/g, '').toLowerCase();
  return PLACEHOLDER_FOLIOS.has(cleaned) ? '' : cleaned;
}

function schemeSimilarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const tokensA = new Set(na.split(' ').filter((t) => t.length > 1));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length > 1));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

/**
 * Extracts a CAMS / KFintech / MFCentral transaction reference identifier from a narration string.
 */
export function extractReferenceIdFromDescription(description: string | undefined | null): string {
  const text = String(description ?? '').trim();
  if (!text) return '';

  const patterns = [
    /\b(?:ref(?:erence)?|trxn|txn|trn|utr|order|ihno|ack)(?:\s*(?:no|id|#|number))?[:\s.-]*([A-Z0-9][A-Z0-9/_-]{5,24})/i,
    /\b(CAT-\d{2,}-[A-Z0-9-]+)\b/i,
    /\b(\d{9,16})\b/,
  ];

  for (const re of patterns) {
    const match = re.exec(text);
    if (match?.[1]) {
      const candidate = match[1].trim();
      if (candidate.length >= 6) return candidate.toUpperCase();
    }
  }
  return '';
}

/**
 * Determines whether a CAMS inflow row represents a systematic investment (SIP) vs additional/lump-sum purchase.
 */
export function isCamsRowSip(row: {
  transactionType?: string;
  description?: string;
  targetCollection?: string;
}): boolean {
  if (row.targetCollection && row.targetCollection !== 'investments') return false;
  if (String(row.transactionType ?? '').toUpperCase() === 'SIP') return true;
  if (String(row.transactionType ?? '').toUpperCase() === 'SWITCH_IN') return false;
  return SIP_DESCRIPTION_REGEX.test(String(row.description ?? ''));
}

/**
 * Builds a deterministic deduplication key incorporating external reference (when available)
 * plus normalized date, folio, scheme, amount, and units.
 */
export function buildCamsDedupKey(item: {
  date: string;
  folioNumber: string;
  schemeName: string;
  amount: number;
  units: number;
  externalRef?: string;
}): string {
  const datePart = String(item.date ?? '').slice(0, 10);
  return [
    datePart,
    String(item.folioNumber ?? '').trim().toLowerCase(),
    String(item.schemeName ?? '').trim().toLowerCase(),
    Math.round(Math.abs(Number(item.amount) || 0)),
    Math.abs(Number(item.units) || 0).toFixed(2),
  ].join('|');
}

function getMonthKey(dateIso: string): string {
  const clean = String(dateIso ?? '').slice(0, 10);
  return /^\d{4}-\d{2}/.test(clean) ? clean.slice(0, 7) : '';
}

function getScheduleMonthPlannedAmount(sched: SipScheduleDoc, monthKey: string): number {
  if (sched.status === 'CANCELLED') return 0;
  if (sched.startDate && monthKey < sched.startDate.slice(0, 7)) return 0;
  if (sched.endDate && monthKey > sched.endDate.slice(0, 7)) return 0;
  return Math.max(0, Math.round(Number(sched.amount) || 0));
}

function scoreScheduleMatch(
  row: {
    schemeName: string;
    folioNumber: string;
    date: string;
    amount: number;
    suggestedGoalId?: string;
  },
  sched: SipScheduleDoc
): { score: number; reason: string } {
  let score = 0;
  const reasons: string[] = [];

  // 1. Scheme name similarity (highest priority)
  const sim = schemeSimilarity(row.schemeName, sched.schemeName || sched.portfolioName);
  if (sim >= 0.9) {
    score += 100;
    reasons.push('Scheme match');
  } else if (sim >= 0.5) {
    score += Math.round(sim * 80);
    reasons.push('Similar scheme');
  } else {
    // Try portfolioName fallback
    const pSim = schemeSimilarity(row.schemeName, sched.portfolioName);
    if (pSim >= 0.5) {
      score += Math.round(pSim * 70);
      reasons.push('Portfolio name match');
    }
  }

  // 2. Folio number match
  const rFolio = normalizeFolio(row.folioNumber);
  const sFolio = normalizeFolio(sched.folioNumber);
  if (rFolio && sFolio && rFolio === sFolio) {
    score += 60;
    reasons.push('Folio match');
  }

  // 3. Goal allocation match
  if (row.suggestedGoalId && row.suggestedGoalId === sched.goalId) {
    score += 40;
    reasons.push('Goal match');
  }

  // Must match scheme or folio (plus goal) — never attach to a completely unrelated fund
  if (score < 50) {
    return { score: 0, reason: '' };
  }

  // 4. Transaction date & installment month match
  const monthKey = getMonthKey(row.date);
  if (monthKey) {
    if (sched.startDate && monthKey >= sched.startDate.slice(0, 7)) {
      if (!sched.endDate || monthKey <= sched.endDate.slice(0, 7)) {
        score += 20;
        reasons.push(`Month ${monthKey}`);
      }
    }
  }

  // 5. Transaction amount match (helps distinguish two schedules on same fund/folio)
  const txAmt = Math.abs(Number(row.amount) || 0);
  const schedAmt = Math.abs(Number(sched.amount) || 0);
  if (schedAmt > 0 && txAmt > 0) {
    if (Math.abs(txAmt - schedAmt) <= 1) {
      score += 35;
      reasons.push('Exact SIP amount');
    } else if (txAmt < schedAmt) {
      score += 10;
      reasons.push('Partial vs planned');
    } else {
      score += 5;
      reasons.push('Changed SIP amount');
    }
  }

  return { score, reason: reasons.join(' · ') };
}

/**
 * Matches individual CAMS transactions against existing SIP schedules and already-recorded
 * investments, computing planned vs actual SIP deduction without mutating future schedules.
 */
export function reconcileCamsRowsWithSchedules(params: {
  rows: ExtractedCamsRow[];
  sipSchedules: SipScheduleDoc[];
  existingInvestments: InvestmentDoc[];
  goals: GoalDoc[];
}): CamsReconciliationSummary {
  const { rows, sipSchedules, existingInvestments, goals } = params;
  const goalNameById = new Map(goals.map((g) => [g._id, g.name]));
  const scheduleById = new Map(sipSchedules.map((s) => [s._id, s]));

  // Track already-executed & pending scheduler entries by `${sipScheduleId}::${YYYY-MM}`
  const executedByKey = new Map<string, number>();
  const pendingIdsByKey = new Map<string, string[]>();

  for (const inv of existingInvestments) {
    if (!inv.sipScheduleId) continue;
    const monthKey = getMonthKey(inv.scheduledDate || inv.date);
    if (!monthKey) continue;
    const k = `${inv.sipScheduleId}::${monthKey}`;
    const status = inv.executionStatus ?? 'EXECUTED';
    if (status === 'EXECUTED') {
      executedByKey.set(k, (executedByKey.get(k) ?? 0) + Math.abs(Number(inv.amount) || 0));
    } else if (status === 'PENDING') {
      const list = pendingIdsByKey.get(k) ?? [];
      list.push(inv._id);
      pendingIdsByKey.set(k, list);
    }
  }

  const rowMatches: Record<string, CamsRowReconciliationMatch> = {};
  const incomingByKey = new Map<string, { amount: number; count: number; rowIds: string[] }>();

  // First pass: assign each individual row to its best matching SIP schedule (if it is a SIP inflow)
  let totalSipInvestments = 0;
  let totalSipAmount = 0;
  let totalAdditionalInvestments = 0;
  let totalAdditionalAmount = 0;
  let matchedCount = 0;
  let unmatchedCount = 0;
  let duplicateCount = 0;
  let needsManualMappingCount = 0;

  for (const row of rows) {
    const monthKey = getMonthKey(row.date);
    if (row.targetCollection === 'ignore') {
      rowMatches[row.tempId] = {
        tempId: row.tempId,
        isSip: false,
        reconciliationStatus: 'IGNORED',
        matchedSipScheduleId: null,
        matchedSipScheduleName: null,
        matchedGoalId: null,
        plannedAmountForMonth: null,
        remainingAmountForMonth: null,
        matchReason: 'Non-investment informational line',
        reconciledMonth: monthKey || null,
      };
      continue;
    }

    if (row.isDuplicate) {
      duplicateCount += 1;
      rowMatches[row.tempId] = {
        tempId: row.tempId,
        isSip: isCamsRowSip(row),
        reconciliationStatus: 'DUPLICATE',
        matchedSipScheduleId: null,
        matchedSipScheduleName: null,
        matchedGoalId: row.suggestedGoalId || null,
        plannedAmountForMonth: null,
        remainingAmountForMonth: null,
        matchReason: row.duplicateReason || 'Duplicate of existing transaction',
        reconciledMonth: monthKey || null,
      };
      continue;
    }

    if (row.selected && !row.suggestedGoalId) {
      needsManualMappingCount += 1;
    }

    if (row.targetCollection === 'redemptions') {
      rowMatches[row.tempId] = {
        tempId: row.tempId,
        isSip: false,
        reconciliationStatus: 'OUTFLOW',
        matchedSipScheduleId: null,
        matchedSipScheduleName: null,
        matchedGoalId: row.suggestedGoalId || null,
        plannedAmountForMonth: null,
        remainingAmountForMonth: null,
        matchReason: row.transactionType === 'SWITCH_OUT' ? 'Switch-out outflow' : 'Redemption outflow',
        reconciledMonth: monthKey || null,
      };
      continue;
    }

    const rowIsSip = isCamsRowSip(row);
    const amount = Math.abs(Number(row.amount) || 0);

    if (!rowIsSip) {
      totalAdditionalInvestments += 1;
      totalAdditionalAmount += amount;
      rowMatches[row.tempId] = {
        tempId: row.tempId,
        isSip: false,
        reconciliationStatus: 'ADDITIONAL_INVESTMENT',
        matchedSipScheduleId: null,
        matchedSipScheduleName: null,
        matchedGoalId: row.suggestedGoalId || null,
        plannedAmountForMonth: null,
        remainingAmountForMonth: null,
        matchReason: 'Additional / lump-sum investment (outside regular SIP)',
        reconciledMonth: monthKey || null,
      };
      continue;
    }

    totalSipInvestments += 1;
    totalSipAmount += amount;

    // Match best active/paused/completed SIP schedule
    let bestSched: SipScheduleDoc | null = null;
    let bestScore = 0;
    let bestReason = '';

    for (const sched of sipSchedules) {
      if (sched.status === 'CANCELLED') continue;
      const { score, reason } = scoreScheduleMatch(row, sched);
      if (score > bestScore) {
        bestScore = score;
        bestSched = sched;
        bestReason = reason;
      }
    }

    if (!bestSched || !monthKey) {
      unmatchedCount += 1;
      rowMatches[row.tempId] = {
        tempId: row.tempId,
        isSip: true,
        reconciliationStatus: 'UNMATCHED_SIP',
        matchedSipScheduleId: null,
        matchedSipScheduleName: null,
        matchedGoalId: row.suggestedGoalId || null,
        plannedAmountForMonth: null,
        remainingAmountForMonth: null,
        matchReason: 'No matching SIP schedule found — map goal manually to record individually',
        reconciledMonth: monthKey || null,
      };
      continue;
    }

    matchedCount += 1;
    const key = `${bestSched._id}::${monthKey}`;
    if (row.selected) {
      const bucket = incomingByKey.get(key) ?? { amount: 0, count: 0, rowIds: [] };
      bucket.amount += amount;
      bucket.count += 1;
      bucket.rowIds.push(row.tempId);
      incomingByKey.set(key, bucket);
    }

    rowMatches[row.tempId] = {
      tempId: row.tempId,
      isSip: true,
      reconciliationStatus: 'FULL_SIP', // refined in pass 2 after summing multiple installments in same month
      matchedSipScheduleId: bestSched._id,
      matchedSipScheduleName: bestSched.schemeName || bestSched.portfolioName,
      matchedGoalId: bestSched.goalId,
      plannedAmountForMonth: getScheduleMonthPlannedAmount(bestSched, monthKey),
      remainingAmountForMonth: 0,
      matchReason: bestReason,
      reconciledMonth: monthKey,
    };
  }

  // Second pass: determine per-(schedule, month) reconciliation status (FULL / PARTIAL / OVER / MISSED)
  const touchedMonths = new Set<string>();
  for (const k of incomingByKey.keys()) {
    const [, month] = k.split('::');
    if (month) touchedMonths.add(month);
  }

  // Also include active schedules in those months with 0 incoming transactions so MISSED SIPs surface
  const allScheduleMonthKeys = new Set<string>(incomingByKey.keys());
  for (const month of touchedMonths) {
    for (const sched of sipSchedules) {
      if (sched.status !== 'ACTIVE') continue;
      const planned = getScheduleMonthPlannedAmount(sched, month);
      if (planned > 0) {
        allScheduleMonthKeys.add(`${sched._id}::${month}`);
      }
    }
  }

  const scheduleSummaries: CamsScheduleMonthReconciliation[] = [];
  let totalPlannedSipForMonths = 0;
  let totalFulfilledSipAmount = 0;
  let totalRemainingOutstandingSip = 0;

  for (const key of Array.from(allScheduleMonthKeys).sort()) {
    const [scheduleId, month] = key.split('::');
    const sched = scheduleById.get(scheduleId);
    if (!sched) continue;

    const plannedAmount = getScheduleMonthPlannedAmount(sched, month);
    const alreadyExecutedAmount = Math.round(executedByKey.get(key) ?? 0);
    const incoming = incomingByKey.get(key) ?? { amount: 0, count: 0, rowIds: [] };
    const incomingSipAmount = Math.round(incoming.amount);
    const totalActualAmount = alreadyExecutedAmount + incomingSipAmount;
    const remainingAmount = Math.max(0, plannedAmount - totalActualAmount);

    let status: CamsScheduleMonthReconciliation['status'] = 'MISSED';
    if (totalActualAmount === 0) {
      status = 'MISSED';
    } else if (plannedAmount > 0 && totalActualAmount > plannedAmount + 1) {
      status = 'OVER_FULFILLED';
    } else if (plannedAmount > 0 && totalActualAmount + 1 >= plannedAmount) {
      status = 'FULFILLED';
    } else {
      status = 'PARTIAL';
    }

    totalPlannedSipForMonths += plannedAmount;
    totalFulfilledSipAmount += Math.min(plannedAmount > 0 ? plannedAmount : totalActualAmount, totalActualAmount);
    totalRemainingOutstandingSip += remainingAmount;

    scheduleSummaries.push({
      key,
      sipScheduleId: sched._id,
      goalId: sched.goalId,
      goalName: goalNameById.get(sched.goalId) ?? 'Goal',
      schemeName: sched.schemeName || sched.portfolioName,
      folioNumber: sched.folioNumber,
      month,
      plannedAmount,
      alreadyExecutedAmount,
      incomingSipAmount,
      totalActualAmount,
      remainingAmount,
      status,
      matchedRowCount: incoming.count,
      pendingInvestmentIds: pendingIdsByKey.get(key) ?? [],
    });

    // Update each matched row's exact status from its schedule-month rollup
    const rowStatus: CamsReconciliationStatus =
      status === 'OVER_FULFILLED'
        ? 'OVER_FULFILLED'
        : status === 'FULFILLED'
          ? 'FULL_SIP'
          : 'PARTIAL_SIP';
    for (const rowId of incoming.rowIds) {
      if (rowMatches[rowId]) {
        rowMatches[rowId] = {
          ...rowMatches[rowId],
          reconciliationStatus: rowStatus,
          remainingAmountForMonth: remainingAmount,
        };
      }
    }
  }

  return {
    totalDetected: rows.length,
    totalSipInvestments,
    totalSipAmount: Math.round(totalSipAmount),
    totalAdditionalInvestments,
    totalAdditionalAmount: Math.round(totalAdditionalAmount),
    matchedCount,
    unmatchedCount,
    duplicateCount,
    needsManualMappingCount,
    totalPlannedSipForMonths: Math.round(totalPlannedSipForMonths),
    totalFulfilledSipAmount: Math.round(totalFulfilledSipAmount),
    totalRemainingOutstandingSip: Math.round(totalRemainingOutstandingSip),
    rowMatches,
    scheduleSummaries,
  };
}

/**
 * Splits a single CSV line handling double-quoted fields containing commas.
 */
function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseFlexibleDateToIso(raw: string): string {
  const clean = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const dmy = /^(\d{1,2})[-/\s]([A-Za-z]{3,9}|\d{1,2})[-/\s](\d{4})$/.exec(clean);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const year = dmy[3];
    const monRaw = dmy[2].toLowerCase();
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const mIdx = /^\d+$/.test(monRaw)
      ? Number(monRaw) - 1
      : months.findIndex((m) => monRaw.startsWith(m));
    if (mIdx >= 0 && mIdx < 12) {
      return `${year}-${String(mIdx + 1).padStart(2, '0')}-${day}`;
    }
  }
  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

function parseNumericCell(raw: string | undefined): number {
  const cleaned = String(raw ?? '')
    .replace(/[₹,\s]/g, '')
    .replace(/^\((.+)\)$/, '-$1');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Deterministically parses structured CAMS / KFintech / MFCentral CSV statements without requiring AI latency.
 * Returns null if the CSV lacks recognizable date/amount/scheme columns so callers can fall back to AI extraction.
 */
export function parseStructuredCamsCsv(csvText: string): Array<{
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
  externalRef: string;
}> | null {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const findCol = (patterns: RegExp[]): number =>
    headers.findIndex((h) => patterns.some((re) => re.test(h)));

  const dateIdx = findCol([/\bdate\b/, /trade\s*date/]);
  const schemeIdx = findCol([/scheme/, /fund\s*name/, /security/]);
  const amountIdx = findCol([/amount/, /value/]);

  if (dateIdx === -1 || schemeIdx === -1 || amountIdx === -1) return null;

  const folioIdx = findCol([/folio/]);
  const isinIdx = findCol([/isin/]);
  const amcIdx = findCol([/amc/, /fund\s*house/]);
  const descIdx = findCol([/desc/, /narration/, /particular/]);
  const typeIdx = findCol([/tx.*type/, /trans.*type/, /\btype\b/]);
  const unitsIdx = findCol([/unit/]);
  const navIdx = findCol([/\bnav\b/, /price/]);
  const refIdx = findCol([/\bref/, /trxn/, /txn\s*id/, /order\s*id/]);

  const parsed: Array<{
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
    externalRef: string;
  }> = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const date = parseFlexibleDateToIso(cols[dateIdx] ?? '');
    const schemeName = String(cols[schemeIdx] ?? '').trim();
    const rawAmount = parseNumericCell(cols[amountIdx]);
    if (!date || !schemeName || rawAmount === 0) continue;

    const description = descIdx >= 0 ? cols[descIdx] ?? '' : '';
    const rawType = typeIdx >= 0 ? cols[typeIdx] ?? '' : '';
    const combinedDesc = `${rawType} ${description}`.trim();
    const lowerDesc = combinedDesc.toLowerCase();

    let transactionType: CamsTransactionType = 'PURCHASE';
    let targetCollection: 'investments' | 'redemptions' | 'ignore' = 'investments';

    if (/stamp\s*duty|stt\b|tds\b/.test(lowerDesc)) {
      transactionType = 'STAMP_DUTY';
      targetCollection = 'ignore';
    } else if (
      /interest|\bint\.\s*(?:updated|credit|cr|paid|on)\b|\bcr\.?\s*int\b/.test(lowerDesc) &&
      !/revers|bounc|reject/.test(lowerDesc) &&
      rawAmount >= 0
    ) {
      // EPF / PPF interest credits are positive debt corpus gains, never ignored
      transactionType = 'PURCHASE';
      targetCollection = 'investments';
    } else if (/dividend|idcw/.test(lowerDesc) && !/reinvest/.test(lowerDesc)) {
      transactionType = 'DIVIDEND';
      targetCollection = 'ignore';
    } else if (/switch\s*-?\s*out/.test(lowerDesc)) {
      transactionType = 'SWITCH_OUT';
      targetCollection = 'redemptions';
    } else if (/redemption|redeem|withdrawal|payout/.test(lowerDesc) || rawAmount < 0) {
      transactionType = 'REDEMPTION';
      targetCollection = 'redemptions';
    } else if (/switch\s*-?\s*in/.test(lowerDesc)) {
      transactionType = 'SWITCH_IN';
      targetCollection = 'investments';
    } else if (isCamsRowSip({ transactionType: rawType, description: combinedDesc, targetCollection: 'investments' })) {
      transactionType = 'SIP';
      targetCollection = 'investments';
    }

    const lowerScheme = schemeName.toLowerCase();
    const fundType: FundType =
      lowerScheme.includes('liquid') || lowerScheme.includes('overnight')
        ? 'LIQUID'
        : /\b(debt|bond|gilt|arbitrage|money market|short duration|corporate bond|treasury)\b/.test(lowerScheme)
          ? 'DEBT'
          : /\bppf\b/.test(lowerScheme)
            ? 'PPF'
            : /\bepf\b/.test(lowerScheme)
              ? 'EPF'
              : /\bfd\b|fixed deposit/.test(lowerScheme)
                ? 'FD'
                : /\brd\b|recurring deposit/.test(lowerScheme)
                  ? 'RD'
                  : 'EQUITY';

    const refExplicit = refIdx >= 0 ? String(cols[refIdx] ?? '').trim() : '';
    const externalRef = refExplicit || extractReferenceIdFromDescription(combinedDesc);

    parsed.push({
      date,
      folioNumber: folioIdx >= 0 ? String(cols[folioIdx] ?? '').trim() || 'UNSPECIFIED' : 'UNSPECIFIED',
      isin: isinIdx >= 0 ? String(cols[isinIdx] ?? '').trim() : '',
      fundHouse:
        amcIdx >= 0 && cols[amcIdx]
          ? cols[amcIdx].trim()
          : `${schemeName.split(/\s+/)[0] || 'Mutual'} Mutual Fund`,
      schemeName,
      fundType,
      category: fundType === 'EQUITY' ? 'Equity Mutual Fund' : `${fundType} Fund`,
      transactionType,
      targetCollection,
      amount: Math.abs(rawAmount),
      units: Math.abs(unitsIdx >= 0 ? parseNumericCell(cols[unitsIdx]) : 0),
      nav: Math.abs(navIdx >= 0 ? parseNumericCell(cols[navIdx]) : 0),
      description: description || rawType || transactionType,
      externalRef,
    });
  }

  return parsed.length > 0 ? parsed : null;
}
