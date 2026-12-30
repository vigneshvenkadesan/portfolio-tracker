import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { PDFDocument } from 'pdf-lib';
import type {
  CamsExtractionResponse,
  CamsTransactionType,
  ExtractedCamsPortfolio,
  ExtractedCamsRow,
  FundType,
} from '../../shared/types.ts';
import { buildDedupFingerprint, repository } from '../db/repository.ts';

export const SAMPLE_CAMS_STATEMENT_TEXT = `Consolidated Account Statement (CAS) — CAMS / KFintech / MFCentral
Statement Period: 01-Jan-2026 To 30-Nov-2026
Investor: Primary Holder

UTI Mutual Fund
Folio No: 5091847291 | ISIN: INF789F01XA0
Scheme: UTI Nifty 50 Index Fund - Direct Plan - Growth
05-Apr-2026 | Systematic Investment (SIP) | 420,000.00 | 2372.8814 | 177.0000
05-Apr-2026 | *** Stamp Duty *** | 21.00
05-Nov-2026 | Systematic Investment (SIP) | 38,500.00 | 196.0285 | 196.4000
Closing Unit Balance: 2,568.9099 | NAV on 30-Nov-2026: INR 199.5000 | Total Cost Value: 4,58,500.00 | Market Value on 30-Nov-2026: INR 5,12,497.53

PPFAS Mutual Fund
Folio No: 11284920 | ISIN: INF879O01027
Scheme: Parag Parikh Flexi Cap Fund - Direct Plan - Growth
10-Nov-2026 | Systematic Investment (SIP) | 30,000.00 | 291.8288 | 102.8000
10-Nov-2026 | *** Stamp Duty *** | 1.50
Closing Unit Balance: 291.8288 | NAV on 30-Nov-2026: INR 104.2000 | Total Cost Value: 30,000.00 | Market Value on 30-Nov-2026: INR 30,408.56

HDFC Mutual Fund
Folio No: 19837462 / 41 | ISIN: INF179KC1965
Scheme: HDFC Nifty 50 Index Fund - Direct Plan - Growth
12-Nov-2026 | Systematic Investment (SIP) | 22,000.00 | 81.9367 | 268.5000
Closing Unit Balance: 81.9367 | NAV on 30-Nov-2026: INR 271.1000 | Total Cost Value: 22,000.00 | Market Value on 30-Nov-2026: INR 22,213.04

Kotak Mahindra Mutual Fund
Folio No: 88291038 | ISIN: INF174K01LC6
Scheme: Kotak Equity Arbitrage Fund - Direct Plan - Growth
15-Nov-2026 | Purchase - Additional | 50,000.00 | 1156.0694 | 43.2500
22-Nov-2026 | Switch Out to HDFC Money Market | (25,000.00) | (578.0347) | 43.2500
Closing Unit Balance: 578.0347 | NAV on 30-Nov-2026: INR 43.3800 | Total Cost Value: 25,000.00 | Market Value on 30-Nov-2026: INR 25,075.15

HDFC Mutual Fund
Folio No: 19837462 / 92 | ISIN: INF179KB1HR5
Scheme: HDFC Money Market Fund - Direct Plan - Growth
22-Nov-2026 | Switch In from Kotak Arbitrage | 25,000.00 | 4.3937 | 5690.0000
Closing Unit Balance: 4.3937 | NAV on 30-Nov-2026: INR 5,705.2000 | Total Cost Value: 25,000.00 | Market Value on 30-Nov-2026: INR 25,066.94`;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable AI extraction.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      // Keep SDK HTTP timeout comfortably above per-call failover timeouts (up to 55s)
      // so callWithModelFailover controls model failover cleanly instead of premature 30s aborts.
      timeout: 90000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getPreferredModel(preferredModel: string | undefined, settingsModel: string): string {
  const allowedModels = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  if (preferredModel && allowedModels.includes(preferredModel)) return preferredModel;
  if (allowedModels.includes(settingsModel)) return settingsModel;
  return 'gemini-3.5-flash-lite';
}

function buildThinkingConfig(model: string) {
  if (model === 'gemini-4-hydrogen') {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  return {};
}

function withCallTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
  const name = typeof obj.name === 'string' ? obj.name : '';
  const code = typeof obj.code === 'number' ? obj.code : -1;
  const msg = (err instanceof Error ? err.message : String(obj.message ?? err)).toLowerCase();
  if (name === 'AbortError' || name === 'TimeoutError' || code === 20 || code === 23) {
    return true;
  }
  if (
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborterror') ||
    msg.includes('operation was aborted') ||
    msg.includes('aborted')
  ) {
    return true;
  }
  return obj.cause ? isAbortOrTimeoutError(obj.cause) : false;
}

export function formatGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return new Error(
      'Gemini API quota limit reached. Please wait a moment and retry, or check your Gemini API plan in Settings > Secrets.'
    );
  }
  if (raw.includes('UNAVAILABLE') || raw.includes('503')) {
    return new Error(
      'Gemini AI is experiencing temporary high demand. Please retry in a few seconds.'
    );
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return new Error(
      'Gemini API key was rejected. Please verify your API key in Settings > Secrets.'
    );
  }
  if (isAbortOrTimeoutError(err)) {
    return new Error(
      'Gemini AI request timed out. Try switching model to Gemini Flash Lite (Fast) or upload smaller chunks.'
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

/**
 * Invokes Gemini with instant failover between gemini-4-hydrogen and gemini-3.5-flash-lite
 * when the primary model hits quota exhaustion (429), high demand (503), or hangs past timeout.
 */
export async function callWithModelFailover<T>(
  primaryModel: string,
  invoke: (activeModel: string, abortSignal: AbortSignal) => Promise<T>,
  timeoutMs = 35000
): Promise<{ result: T; modelUsed: string }> {
  const candidates =
    primaryModel === 'gemini-4-hydrogen'
      ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
      : [primaryModel, 'gemini-4-hydrogen'];

  let lastErr: unknown;
  for (let mIdx = 0; mIdx < candidates.length; mIdx++) {
    const activeModel = candidates[mIdx];
    const hasNextFallback = mIdx < candidates.length - 1;
    const maxAttempts = hasNextFallback ? 0 : 1;

    for (let attempt = 0; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      try {
        const result = await withCallTimeout(
          invoke(activeModel, controller.signal),
          timeoutMs,
          `Gemini (${activeModel})`
        );
        return { result, modelUsed: activeModel };
      } catch (err) {
        controller.abort();
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isRateLimit = msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429');
        const isOverload = msg.includes('UNAVAILABLE') || msg.includes('503');
        const isTimeout = isAbortOrTimeoutError(err);

        if (!isRateLimit && !isOverload && !isTimeout) {
          throw formatGeminiError(err);
        }

        // If a fallback model exists, fail over immediately on 429, 503, AbortError, or timeout
        if (hasNextFallback) {
          break;
        }

        if (attempt < maxAttempts) {
          const retryMatch = msg.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
          const delayMs = retryMatch
            ? Math.min(4000, Math.ceil(Number(retryMatch[1]) * 1000) + 300)
            : 1200;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
  }
  throw formatGeminiError(lastErr);
}

export interface PdfExtractionOutput {
  pages: string[];
  pageCount: number;
  hasSelectableText: boolean;
}

/**
 * Decrypts and extracts spatially aligned text page-by-page from a CAMS / KFintech / MFCentral
 * PDF buffer strictly in memory. Never persists the PDF bytes or password to disk or logs.
 */
export async function extractTextFromPdfBuffer(
  buffer: Buffer,
  password?: string
): Promise<PdfExtractionOutput> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const data = new Uint8Array(buffer.byteLength);
  data.set(buffer);

  const loadingTask = pdfjs.getDocument({
    data,
    password: password || undefined,
    useSystemFonts: true,
    disableFontFace: true,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pdfDoc: any;
  try {
    pdfDoc = await withCallTimeout(loadingTask.promise, 25000, 'PDF parsing');
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const name = (err as { name?: string })?.name ?? '';
    if (
      name === 'PasswordException' ||
      message.toLowerCase().includes('password') ||
      message.toLowerCase().includes('encrypted')
    ) {
      throw new Error(
        password
          ? 'Incorrect PDF password. For CAMS/MFCentral CAS PDFs, verify your statement password and retry.'
          : 'This PDF is password-protected. Enter the PDF password and retry.'
      );
    }
    throw new Error(`Unable to read PDF file: ${message}`);
  }

  const pages: string[] = [];
  let totalNonEmptyItems = 0;

  try {
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();

      const rows: Array<{ y: number; cells: Array<{ x: number; str: string }> }> = [];
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = String(item.str ?? '');
        if (!text.trim()) continue;
        totalNonEmptyItems += 1;

        const x = Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0;
        const y = Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0;

        let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
        if (!row) {
          row = { y, cells: [] };
          rows.push(row);
        }
        row.cells.push({ x, str: text });
      }

      rows.sort((a, b) => b.y - a.y);
      const lines: string[] = [];
      for (const row of rows) {
        row.cells.sort((a, b) => a.x - b.x);
        const line = row.cells
          .map((c) => c.str.trim())
          .filter(Boolean)
          .join(' | ');
        if (line) lines.push(line);
      }

      pages.push(`--- PAGE ${p} ---\n${lines.join('\n')}`);
      if (typeof page?.cleanup === 'function') {
        page.cleanup();
      }
    }
  } finally {
    if (typeof pdfDoc?.destroy === 'function') {
      await pdfDoc.destroy();
    } else if (typeof loadingTask?.destroy === 'function') {
      await loadingTask.destroy();
    }
  }

  return {
    pages,
    pageCount: pages.length,
    hasSelectableText: totalNonEmptyItems > 10,
  };
}

/**
 * Splits a flattened/vector/scanned PDF (0 selectable text) into compact 1-2 page chunks
 * (~350-750 KB each) and transcribes each chunk to pipe-delimited CAMS text using Gemini multimodal.
 */
async function transcribeFlattenedPdfPages(params: {
  ai: GoogleGenAI;
  primaryModel: string;
  buffer: Buffer;
  pageCount: number;
}): Promise<{ pages: string[]; chunksProcessed: number; modelUsed: string }> {
  const { ai, primaryModel, buffer, pageCount } = params;

  const pdfChunks: Array<{ index: number; startPage: number; endPage: number; base64: string }> = [];
  const pagesPerChunk = 2;

  try {
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const total = srcDoc.getPageCount();
    for (let start = 0; start < total; start += pagesPerChunk) {
      const end = Math.min(total, start + pagesPerChunk);
      const subDoc = await PDFDocument.create();
      const indices = Array.from({ length: end - start }, (_, idx) => start + idx);
      const copiedPages = await subDoc.copyPages(srcDoc, indices);
      for (const cp of copiedPages) subDoc.addPage(cp);
      const subBytes = await subDoc.save();
      pdfChunks.push({
        index: pdfChunks.length,
        startPage: start + 1,
        endPage: end,
        base64: Buffer.from(subBytes).toString('base64'),
      });
    }
  } catch {
    pdfChunks.push({
      index: 0,
      startPage: 1,
      endPage: pageCount,
      base64: buffer.toString('base64'),
    });
  }

  const prompt = `Transcribe EVERY mutual fund portfolio header, EVERY financial transaction row, and EVERY Closing Unit Balance line from these pages of this Indian CAMS / KFintech / MFCentral CAS PDF.
Output strictly in this plain pipe-delimited format (no markdown, no code fences, no commentary):
Statement Period: DD-MMM-YYYY To DD-MMM-YYYY
<AMC Name ending in Mutual Fund>
Folio No: <Folio Number>
Scheme: <Full Scheme Name> | ISIN: <12-char ISIN>
DD-MMM-YYYY | <Transaction Narration> | <Amount> | <Units> | <NAV> | <Unit Balance>
Closing Unit Balance: <Units> | NAV on <DD-MMM-YYYY>: INR <NAV> | Total Cost Value: <Cost> | Market Value on <DD-MMM-YYYY>: INR <Market Value>

CRITICAL RULES:
- Preserve exact parentheses around negative amounts & units, e.g. (25,635.95) | (129.797).
- If a page starts mid-scheme (continuation from previous page), transcribe the transaction rows and Closing Unit Balance line directly without inventing a fake Folio No.
- Omit *** Stamp Duty ***, *** STT Paid ***, ***Cancelled***, ***SIPCancelled***, ***Change of Bank Mandate***, ***Address Updated***, ***Registration of Nominee***, ***Invalid Switch***, and legal Load disclaimers.
- Never summarize or omit any financial transaction row.`;

  const pages = new Array<string>(pdfChunks.length);
  let activePreferred = primaryModel;
  let modelUsed = primaryModel;
  const startedAt = Date.now();
  const MAX_TOTAL_MS = 210000;
  const CONCURRENCY = 4;

  for (let i = 0; i < pdfChunks.length; i += CONCURRENCY) {
    if (Date.now() - startedAt > MAX_TOTAL_MS) {
      throw new Error(
        'PDF transcription exceeded the server time budget. Try Gemini Flash Lite or split large statements.'
      );
    }
    const batch = pdfChunks.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (chunk) => {
        const { result: response, modelUsed: used } = await callWithModelFailover(
          activePreferred,
          (activeModel, abortSignal) =>
            ai.models.generateContent({
              model: activeModel,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'application/pdf',
                      data: chunk.base64,
                    },
                  },
                  { text: prompt },
                ],
              },
              config: {
                ...buildThinkingConfig(activeModel),
                abortSignal,
              },
            }),
          45000
        );
        activePreferred = used;
        modelUsed = used;
        pages[chunk.index] = `--- PAGE ${chunk.startPage}-${chunk.endPage} ---\n${(response.text ?? '').trim()}`;
      })
    );
  }

  return { pages, chunksProcessed: pdfChunks.length, modelUsed };
}

// --- Precision CAMS Structural & Numerical Parser ---

interface DeterministicClosingInfo {
  closingUnits?: number;
  latestNav?: number;
  valuationDate?: string;
  costValue?: number;
  marketValue?: number;
}

interface ParsedRawRow {
  date: string;
  narration: string;
  amount: number;
  units: number;
  nav: number;
  isNegative: boolean;
}

interface PortfolioTextBlock {
  blockId: number;
  fundHouse: string;
  folioNumber: string;
  isin: string;
  schemeHeader: string;
  closing: DeterministicClosingInfo;
  parsedRows: ParsedRawRow[];
}

function parseIndianNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/INR|Rs\.?|₹|,|\s/gi, '').replace(/[()]/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

function isNegativeNumericToken(raw: string | undefined): boolean {
  if (!raw) return false;
  const t = raw.trim();
  return (t.startsWith('(') && t.endsWith(')')) || t.startsWith('-');
}

function normalizeFolioNumber(raw: string): string {
  return String(raw || '')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanSchemeName(raw: string): string {
  let s = String(raw || '').trim();
  s = s.replace(/^[A-Z0-9]{2,10}-\s*(?=[A-Za-z])/i, '');
  s = s.replace(/\s*\(Non-Demat\)\s*/gi, ' ');
  s = s.replace(/\s*-\s*ISIN\s*:.*$/i, '');
  s = s.replace(/\s*\|\s*ISIN\s*:.*$/i, '');
  s = s.replace(/\s*\(Advisor\s*:.*$/i, '');
  s = s.replace(/\s*\|\s*Registrar\s*:.*$/i, '');
  s = s.replace(/\s*\(formerly\s+[^)]+\)/gi, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/[\s\-|]+$/, '').trim();
  return s || 'Unknown Scheme';
}

function makePortfolioKey(folioNumber: string, schemeName: string): string {
  const f = normalizeFolioNumber(folioNumber).toLowerCase().replace(/\s+/g, '');
  const s = cleanSchemeName(schemeName).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${f}::${s}`;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function normalizeDate(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmy = trimmed.match(/^(\d{1,2})[-/\s]([A-Za-z]{3})[-/\s](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = MONTH_MAP[dmy[2].toLowerCase()];
    if (mm) return `${dmy[3]}-${mm}-${dd}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function parseClosingSummaryLine(line: string): DeterministicClosingInfo {
  const info: DeterministicClosingInfo = {};
  const unitsMatch = line.match(/Closing\s+Unit\s+Balance\s*:\s*([\d,]+(?:\.\d+)?)/i);
  if (unitsMatch) info.closingUnits = parseIndianNumber(unitsMatch[1]);

  const navMatch = line.match(
    /NAV\s+on\s+([0-9]{2}-[A-Za-z]{3}-[0-9]{4})\s*:\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d+)?)/i
  );
  if (navMatch) {
    info.valuationDate = navMatch[1];
    info.latestNav = parseIndianNumber(navMatch[2]);
  }

  const costMatch = line.match(/Total\s+Cost\s+Value\s*:\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d+)?)/i);
  if (costMatch) info.costValue = parseIndianNumber(costMatch[1]);

  const mvMatch = line.match(
    /Market\s+Value(?:\s+on\s+[0-9]{2}-[A-Za-z]{3}-[0-9]{4})?\s*:\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d+)?)/i
  );
  if (mvMatch) info.marketValue = parseIndianNumber(mvMatch[1]);

  return info;
}

function isBoilerplateLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^---\s*PAGE\s+[\d-]+\s*---$/i.test(trimmed)) return true;
  if (/^Page\s+\d+\s+of\s+\d+$/i.test(trimmed)) return true;
  if (/^CAMSCASWS-/i.test(trimmed)) return true;
  if (/^Consolidated Account Statement/i.test(trimmed)) return true;
  if (/^Statement Period:/i.test(trimmed)) return true;
  if (/^\d{2}-[A-Za-z]{3}-\d{4}\s+To\s+\d{2}-[A-Za-z]{3}-\d{4}$/i.test(trimmed)) return true;
  if (/^Date\s*\|\s*Transaction\s*\|\s*Amount/i.test(trimmed)) return true;
  if (/^\(INR\)\s*\|\s*\(INR\)/i.test(trimmed)) return true;
  if (/^Current\s*:\s*Entry\s*Load/i.test(trimmed)) return true;
  if (
    /^Entry\s+Load|^Exit\s+Load|Please ensure that your account information|SID and Addenda|FATCA\/CRS|www\.\w+\.com|load structure as on|applicable load|SIP\/STP transactions|details like address|kindly update them/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (/^Nominee\s+\d+:/i.test(trimmed)) return true;
  if (/^Opening\s+Unit\s+Balance/i.test(trimmed)) return true;
  if (/^INA\d+$/i.test(trimmed)) return true;
  return false;
}

const NUMERIC_TOKEN_RE = /^(?:Amount\s*:|Units\s*:|NAV\s*:)?\s*[-+]?\(?[\d,]+(?:\.\d+)?\)?$/i;

function parseTabularTransactionLine(line: string): ParsedRawRow | null {
  const parts = line
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 4) return null;

  const datePart = parts[0];
  if (!/^\d{1,2}-[A-Za-z]{3}-\d{4}$/.test(datePart) && !/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    return null;
  }

  // Collect trailing numeric columns: [Amount, Units, NAV, (optional Unit Balance)]
  const numTokens: string[] = [];
  let idx = parts.length - 1;
  while (idx >= 2 && NUMERIC_TOKEN_RE.test(parts[idx])) {
    numTokens.unshift(parts[idx]);
    idx--;
  }

  const narration = parts.slice(1, idx + 1).join(' ').trim();
  if (!narration) return null;

  if (numTokens.length >= 3) {
    const amountTok = numTokens[0].replace(/^Amount\s*:\s*/i, '').trim();
    const unitsTok = numTokens[1].replace(/^Units\s*:\s*/i, '').trim();
    const navTok = numTokens[2].replace(/^NAV\s*:\s*/i, '').trim();

    const amount = parseIndianNumber(amountTok) ?? 0;
    const units = parseIndianNumber(unitsTok) ?? 0;
    const nav = parseIndianNumber(navTok) ?? 0;
    const isNegative = isNegativeNumericToken(amountTok) || isNegativeNumericToken(unitsTok);

    return {
      date: normalizeDate(datePart),
      narration,
      amount: Math.abs(amount),
      units: Math.abs(units),
      nav: Math.abs(nav),
      isNegative,
    };
  }

  return null;
}

function extractStatementPeriod(pages: string[]): string | null {
  const joined = pages.slice(0, 2).join('\n');
  const match = joined.match(
    /([0-9]{2}-[A-Za-z]{3}-[0-9]{4})\s+To\s+([0-9]{2}-[A-Za-z]{3}-[0-9]{4})/i
  );
  if (match) return `${match[1]} to ${match[2]}`;
  return null;
}

/**
 * Segments CAMS CAS pages into Folio/Scheme blocks with exact closing balances and
 * numerically exact financial rows, seamlessly carrying forward headers across page breaks.
 */
function parseStructuredCamsPages(pages: string[]): {
  blocks: PortfolioTextBlock[];
  skippedAdminLines: number;
} {
  const allLines = pages.flatMap((p) =>
    p
      .split('\n')
      .map((l) => l.replace(/^```.*$/, '').trim())
      .filter(Boolean)
  );

  const blocks: PortfolioTextBlock[] = [];
  let currentFundHouse = '';
  let currentBlock: PortfolioTextBlock | null = null;
  let expectingSchemeHeader = false;
  let skippedAdminLines = 0;
  let seenFirstFolio = false;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    if (isBoilerplateLine(line)) continue;

    // Explicit AMC: prefix (from multimodal transcription) or standalone "... Mutual Fund" line
    const amcPrefixMatch = line.match(/^AMC\s*:\s*(.+)$/i);
    if (amcPrefixMatch) {
      currentFundHouse = amcPrefixMatch[1].trim();
      continue;
    }
    if (
      /Mutual\s+Fund$/i.test(line) &&
      !line.includes('|') &&
      !/^\d{1,2}-[A-Za-z]{3}-\d{4}/.test(line)
    ) {
      currentFundHouse = line.trim();
      continue;
    }

    const folioMatch = line.match(
      /Folio\s*No\s*:\s*([A-Za-z0-9/\s-]+?)(?:\s*\||\s*PAN|\s*ISIN|$)/i
    );
    if (folioMatch) {
      seenFirstFolio = true;
      const folioNumber = normalizeFolioNumber(folioMatch[1]);
      const inlineIsin = line.match(/ISIN\s*:\s*(INF[A-Z0-9]{9})/i)?.[1] ?? '';

      currentBlock = {
        blockId: blocks.length,
        fundHouse: currentFundHouse,
        folioNumber,
        isin: inlineIsin,
        schemeHeader: '',
        closing: {},
        parsedRows: [],
      };
      blocks.push(currentBlock);
      expectingSchemeHeader = true;
      continue;
    }

    if (!seenFirstFolio || !currentBlock) continue;

    if (/^Scheme\s*:/i.test(line)) {
      const isinMatch = line.match(/ISIN\s*:\s*(INF[A-Z0-9]{9})/i);
      if (isinMatch) currentBlock.isin = isinMatch[1];
      currentBlock.schemeHeader = cleanSchemeName(line.replace(/^Scheme\s*:/i, ''));
      expectingSchemeHeader = false;
      continue;
    }

    if (expectingSchemeHeader) {
      const isinMatch = line.match(/ISIN\s*:\s*(INF[A-Z0-9]{9})/i);
      if (isinMatch) {
        currentBlock.isin = isinMatch[1];
        currentBlock.schemeHeader = cleanSchemeName(line);
        expectingSchemeHeader = false;
        continue;
      }
      if (!/^\d{1,2}-[A-Za-z]{3}-\d{4}/.test(line) && !/^\d{4}-\d{2}-\d{2}/.test(line)) {
        if (/(Fund|Plan|Growth|Index|Cap|Liquid|Market|Debt|Gilt|Bond|ELSS|Direct)/i.test(line)) {
          currentBlock.schemeHeader = cleanSchemeName(line);
          expectingSchemeHeader = false;
        }
        continue;
      }
      expectingSchemeHeader = false;
    }

    if (/Closing\s+Unit\s+Balance/i.test(line)) {
      currentBlock.closing = { ...currentBlock.closing, ...parseClosingSummaryLine(line) };
      continue;
    }

    if (/\*\*\*.*?\*\*\*/.test(line)) {
      skippedAdminLines += 1;
      continue;
    }

    const parsed = parseTabularTransactionLine(line);
    if (parsed) {
      currentBlock.parsedRows.push(parsed);
    } else if (
      currentBlock.parsedRows.length > 0 &&
      !/^\d{1,2}-[A-Za-z]{3}-\d{4}/.test(line) &&
      line.length < 90 &&
      !line.includes('www.')
    ) {
      // Append wrapped continuation line (e.g., "expired / been revoked") to previous narration
      const prev = currentBlock.parsedRows[currentBlock.parsedRows.length - 1];
      prev.narration = `${prev.narration} ${line}`.trim();
    }
  }

  return { blocks, skippedAdminLines };
}

// --- Lightweight 1-Call Gemini AI Semantic Classification ---

interface AiPortfolioClassification {
  blockId: number;
  fundHouse: string;
  schemeName: string;
  fundType: FundType;
  category: string;
}

interface AiNarrationClassification {
  patternKey: string;
  transactionType: CamsTransactionType;
}

const VALID_FUND_TYPES: FundType[] = ['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'];
const VALID_TX_TYPES: CamsTransactionType[] = [
  'SIP',
  'PURCHASE',
  'SWITCH_IN',
  'SWITCH_OUT',
  'REDEMPTION',
  'DIVIDEND',
  'STAMP_DUTY',
];

function normalizeNarrationPatternKey(narration: string, isNegative: boolean): string {
  // Collapse instalment numbers and reference IDs so 200 rows reduce to ~10 unique narration patterns!
  const normalized = narration
    .replace(/\b\d{6,}\b/g, '<REF>')
    .replace(/Instalment\s*No\s*-?\s*\d+(?:\/\d+)?/gi, 'Instalment')
    .replace(/CAT-\d+-[A-Z0-9-]+/gi, '<EOP>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${isNegative ? 'NEG' : 'POS'}::${normalized}`;
}

function normalizeFundType(raw: string | undefined, schemeName: string): FundType {
  const lower = schemeName.toLowerCase();
  const isPpfas = lower.includes('ppfas') || lower.includes('parag parikh');
  if (!isPpfas && (lower.includes('ppf') || lower.includes('public provident'))) return 'PPF';
  if (
    lower.includes('epf') ||
    lower.includes('epfo') ||
    lower.includes('employee provident') ||
    lower.includes("employees' provident") ||
    lower.includes('pf passbook') ||
    lower.includes('provident fund')
  ) {
    return 'EPF';
  }
  if (lower.includes('liquid') || lower.includes('overnight')) return 'LIQUID';
  if (
    lower.includes('money market') ||
    lower.includes('arbitrage') ||
    lower.includes('gilt') ||
    lower.includes('bond') ||
    lower.includes('debt') ||
    lower.includes('short duration') ||
    lower.includes('ultra short') ||
    lower.includes('corporate bond') ||
    lower.includes('banking & psu') ||
    lower.includes('treasury')
  ) {
    return 'DEBT';
  }
  const upper = String(raw || '').toUpperCase().trim();
  if (VALID_FUND_TYPES.includes(upper as FundType)) return upper as FundType;
  return 'EQUITY';
}

function inferCategory(raw: string | undefined, schemeName: string): string {
  const cleaned = String(raw || '').trim();
  if (cleaned && cleaned.toLowerCase() !== 'general' && cleaned.toLowerCase() !== 'unknown') {
    return cleaned;
  }
  const lower = schemeName.toLowerCase();
  const isPpfas = lower.includes('ppfas') || lower.includes('parag parikh');
  if (!isPpfas && (lower.includes('ppf') || lower.includes('public provident'))) return 'PPF';
  if (
    lower.includes('epf') ||
    lower.includes('epfo') ||
    lower.includes('provident fund') ||
    lower.includes('pf passbook')
  ) {
    return 'EPF';
  }
  if (lower.includes('nifty next 50')) return 'Index (Next 50)';
  if (lower.includes('nifty 50') || lower.includes('sensex') || lower.includes('index')) return 'Index';
  if (lower.includes('flexi cap') || lower.includes('flexicap')) return 'Flexi Cap';
  if (lower.includes('technology') || lower.includes('pharma') || lower.includes('sectoral')) return 'Sectoral';
  if (lower.includes('money market')) return 'Money Market';
  if (lower.includes('liquid')) return 'Liquid';
  if (lower.includes('arbitrage')) return 'Arbitrage';
  if (lower.includes('elss') || lower.includes('tax')) return 'ELSS';
  if (lower.includes('small cap')) return 'Small Cap';
  if (lower.includes('mid cap')) return 'Mid Cap';
  if (lower.includes('large cap')) return 'Large Cap';
  return 'Equity';
}

function normalizeTxType(
  aiType: string | undefined,
  narration: string,
  isNegative: boolean
): CamsTransactionType {
  const desc = narration.toLowerCase();
  // Negative/parenthesized amounts are ALWAYS outflows or reversals (never positive SIPs!)
  if (isNegative) {
    if (desc.includes('switch')) return 'SWITCH_OUT';
    return 'REDEMPTION';
  }
  if (
    desc.includes('reversal') ||
    desc.includes('could not be completed') ||
    desc.includes('bounced') ||
    desc.includes('dishonour') ||
    desc.includes('rejected')
  ) {
    return 'REDEMPTION';
  }
  if (desc.includes('stamp duty') || desc.includes('stt paid')) return 'STAMP_DUTY';
  // EPF / PPF interest credits are positive debt corpus gains and must NEVER be ignored as dividends
  if (
    desc.includes('interest') ||
    /\bint\.\s*(?:updated|credit|cr|paid|on)\b/.test(desc) ||
    /\bcr\.?\s*int\b/.test(desc)
  ) {
    return 'PURCHASE';
  }
  if (desc.includes('switch out') || desc.includes('switch-out')) return 'SWITCH_OUT';
  if (desc.includes('switch in') || desc.includes('switch-in')) return 'SWITCH_IN';
  if (desc.includes('redemption') || desc.includes('redeem')) return 'REDEMPTION';

  const upper = String(aiType || '').toUpperCase().trim();
  if (VALID_TX_TYPES.includes(upper as CamsTransactionType)) {
    return upper as CamsTransactionType;
  }
  if (desc.includes('dividend') || desc.includes('idcw')) return 'DIVIDEND';
  if (desc.includes('sip') || desc.includes('systematic')) return 'SIP';
  return 'PURCHASE';
}

function routeTargetCollection(
  txType: CamsTransactionType
): 'investments' | 'redemptions' | 'ignore' {
  if (txType === 'SIP' || txType === 'PURCHASE' || txType === 'SWITCH_IN') {
    return 'investments';
  }
  if (txType === 'REDEMPTION' || txType === 'SWITCH_OUT') {
    return 'redemptions';
  }
  return 'ignore';
}

/**
 * Sends a compact (~1-2 KB) single Gemini AI classification request for all extracted
 * portfolio schemes and unique narration patterns (completes in ~1.5s!).
 */
async function classifyPortfoliosAndNarrationsWithGemini(params: {
  ai: GoogleGenAI;
  primaryModel: string;
  blocks: PortfolioTextBlock[];
  uniquePatterns: string[];
}): Promise<{
  portfolioMap: Map<number, AiPortfolioClassification>;
  narrationMap: Map<string, CamsTransactionType>;
  modelUsed: string;
}> {
  const { ai, primaryModel, blocks, uniquePatterns } = params;

  const portfolioInput = blocks.map((b) => ({
    blockId: b.blockId,
    rawFundHouse: b.fundHouse,
    rawScheme: b.schemeHeader,
    isin: b.isin,
  }));

  const prompt = `Classify these Indian mutual fund schemes and unique CAMS transaction narration patterns.
Rules:
- For each portfolio: return clean "schemeName", clean "fundHouse" (AMC name), "fundType" (EQUITY, DEBT, LIQUID, FD, EPF, or PPF — note Money Market / Arbitrage / Gilt / Bond / Debt = DEBT; Liquid / Overnight = LIQUID; Index / Flexi Cap / Tech / Sectoral = EQUITY), and crisp "category" (e.g. Index, Index (Next 50), Flexi Cap, Sectoral, Money Market, Liquid, Arbitrage, ELSS).
- For each narration pattern (prefixed with POS:: for positive inflow or NEG:: for negative/parenthesized outflow): classify strictly into SIP, PURCHASE, SWITCH_IN, SWITCH_OUT, REDEMPTION, DIVIDEND, or STAMP_DUTY. Any NEG:: reversal or failed payment MUST be REDEMPTION or SWITCH_OUT. Any POS:: EPF/PPF interest credit ("Interest", "Int. Updated", "Cr. Int", "Interest on Deposit") MUST be PURCHASE (never DIVIDEND).

Portfolios:
${JSON.stringify(portfolioInput)}

Unique Narration Patterns:
${JSON.stringify(uniquePatterns)}`;

  const { result: response, modelUsed } = await callWithModelFailover(
    primaryModel,
    (activeModel, abortSignal) =>
      ai.models.generateContent({
        model: activeModel,
        contents: prompt,
        config: {
          ...buildThinkingConfig(activeModel),
          abortSignal,
          responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            portfolios: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  blockId: { type: Type.INTEGER },
                  fundHouse: { type: Type.STRING },
                  schemeName: { type: Type.STRING },
                  fundType: { type: Type.STRING },
                  category: { type: Type.STRING },
                },
                required: ['blockId', 'fundHouse', 'schemeName', 'fundType', 'category'],
              },
            },
            narrations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  patternKey: { type: Type.STRING },
                  transactionType: { type: Type.STRING },
                },
                required: ['patternKey', 'transactionType'],
              },
            },
          },
          required: ['portfolios', 'narrations'],
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    portfolios?: AiPortfolioClassification[];
    narrations?: AiNarrationClassification[];
  };

  const portfolioMap = new Map<number, AiPortfolioClassification>();
  for (const p of parsed.portfolios ?? []) {
    portfolioMap.set(p.blockId, p);
  }

  const narrationMap = new Map<string, CamsTransactionType>();
  for (const n of parsed.narrations ?? []) {
    const upper = String(n.transactionType || '').toUpperCase().trim();
    if (VALID_TX_TYPES.includes(upper as CamsTransactionType)) {
      narrationMap.set(n.patternKey, upper as CamsTransactionType);
    }
  }

  return { portfolioMap, narrationMap, modelUsed };
}

/**
 * Fallback extractor for free-form/unstructured pasted text that doesn't follow standard CAMS columns.
 */
async function extractUnstructuredTextWithGemini(params: {
  ai: GoogleGenAI;
  primaryModel: string;
  text: string;
}): Promise<{ blocks: PortfolioTextBlock[]; modelUsed: string }> {
  const { ai, primaryModel, text } = params;

  const CHUNK_CHARS = 12000;
  const textChunks: string[] = [];
  for (let offset = 0; offset < text.length && textChunks.length < 6; offset += CHUNK_CHARS) {
    const slice = text.slice(offset, offset + CHUNK_CHARS).trim();
    if (slice) textChunks.push(slice);
  }
  if (textChunks.length === 0) {
    return { blocks: [], modelUsed: primaryModel };
  }

  let activePreferred = primaryModel;
  let modelUsed = primaryModel;
  const items: Array<{
    date: string;
    folioNumber?: string;
    isin?: string;
    fundHouse?: string;
    schemeName: string;
    transactionType: string;
    amount: number;
    units?: number;
    nav?: number;
    description?: string;
    isNegative?: boolean;
  }> = [];

  for (const chunkText of textChunks) {
    const { result: response, modelUsed: used } = await callWithModelFailover(
      activePreferred,
      (activeModel, abortSignal) =>
        ai.models.generateContent({
          model: activeModel,
          contents: `Extract ALL investment transactions from this Indian financial statement (supports Mutual Fund CAMS/KFintech/MFCentral CAS, EPF Member Passbook, and PPF Passbook/Bank statements) into JSON.
Rules:
- Mutual Fund statements: extract date (YYYY-MM-DD), folioNumber, isin, fundHouse, schemeName, transactionType (SIP, PURCHASE, SWITCH_IN, SWITCH_OUT, REDEMPTION, DIVIDEND, STAMP_DUTY), amount, units, nav, description.
- EPF Passbook statements: set fundHouse="EPFO", schemeName="Employees Provident Fund", folioNumber=Member ID or UAN (fallback "EPF-ACCOUNT"). Extract monthly Employee Share + Employer Share deposits as transactionType="SIP" (ignore EPS/Pension column). Extract annual interest credits as transactionType="PURCHASE" with description including "Interest". For EPF rows without NAV/units, set nav=1 and units=amount. Withdrawals use transactionType="REDEMPTION".
- PPF statements: set fundHouse=Bank/Post Office name (fallback "PPF"), schemeName="PPF Account", folioNumber=PPF Account No (fallback "PPF-ACCOUNT"). Extract regular monthly deposits as transactionType="SIP" and one-time/annual deposits or interest credits as transactionType="PURCHASE". Set nav=1 and units=amount when missing. Withdrawals use transactionType="REDEMPTION".
- Return every deposit/contribution/interest row as an individual JSON object (do not merge rows).

Statement text:
${chunkText}`,
          config: {
            ...buildThinkingConfig(activeModel),
            abortSignal,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  folioNumber: { type: Type.STRING },
                  isin: { type: Type.STRING },
                  fundHouse: { type: Type.STRING },
                  schemeName: { type: Type.STRING },
                  transactionType: { type: Type.STRING },
                  amount: { type: Type.NUMBER },
                  units: { type: Type.NUMBER },
                  nav: { type: Type.NUMBER },
                  description: { type: Type.STRING },
                  isNegative: { type: Type.BOOLEAN },
                },
                required: ['date', 'schemeName', 'transactionType', 'amount'],
              },
            },
          },
        }),
      45000
    );
    activePreferred = used;
    modelUsed = used;
    const chunkItems = JSON.parse((response.text ?? '[]').trim());
    if (Array.isArray(chunkItems)) {
      items.push(...chunkItems);
    }
  }

  const grouped = new Map<string, PortfolioTextBlock>();
  for (const it of Array.isArray(items) ? items : []) {
    const folio = normalizeFolioNumber(it.folioNumber || 'UNKNOWN');
    const scheme = cleanSchemeName(it.schemeName || 'Unknown Scheme');
    const lowerScheme = scheme.toLowerCase();
    const isPpfas = lowerScheme.includes('ppfas') || lowerScheme.includes('parag parikh');
    const isEpf =
      lowerScheme.includes('epf') ||
      lowerScheme.includes('epfo') ||
      lowerScheme.includes('employee provident') ||
      lowerScheme.includes('pf passbook');
    const isPpf = !isPpfas && (lowerScheme.includes('ppf') || lowerScheme.includes('public provident'));
    const defaultFundHouse = isEpf
      ? 'EPFO'
      : isPpf
        ? 'PPF'
        : `${scheme.split(' ')[0]} Mutual Fund`;

    const key = makePortfolioKey(folio, scheme);
    let block = grouped.get(key);
    if (!block) {
      block = {
        blockId: grouped.size,
        fundHouse: String(it.fundHouse || defaultFundHouse).trim(),
        folioNumber: folio,
        isin: String(it.isin || '').trim(),
        schemeHeader: scheme,
        closing: {},
        parsedRows: [],
      };
      grouped.set(key, block);
    }
    const isNeg =
      Boolean(it.isNegative) ||
      Number(it.amount) < 0 ||
      Number(it.units) < 0 ||
      ['REDEMPTION', 'SWITCH_OUT'].includes(String(it.transactionType || '').toUpperCase());

    const cleanAmt = Math.abs(Number(it.amount) || 0);
    let cleanUnits = Math.abs(Number(it.units) || 0);
    let cleanNav = Math.abs(Number(it.nav) || 0);
    // For EPF/PPF passbooks with rupee-only amounts, use ₹1 unit convention so FIFO values match INR balance exactly
    if ((isEpf || isPpf) && cleanAmt > 0 && cleanNav <= 0 && cleanUnits <= 0) {
      cleanNav = 1;
      cleanUnits = cleanAmt;
    }

    block.parsedRows.push({
      date: normalizeDate(it.date),
      narration: String(it.description || it.transactionType || '').trim(),
      amount: cleanAmt,
      units: cleanUnits,
      nav: cleanNav,
      isNegative: isNeg,
    });
  }

  return { blocks: Array.from(grouped.values()), modelUsed };
}

export async function runCamsAiExtraction(params: {
  pages: string[];
  pdfBuffer?: Buffer;
  pageCount?: number;
  hasSelectableText?: boolean;
  preferredModel?: string;
}): Promise<CamsExtractionResponse> {
  const settings = await repository.getSettings();
  const requestedModel = getPreferredModel(params.preferredModel, settings.preferredModel);
  const ai = getGeminiClient();

  let workingPages = params.pages;
  let extractionMethod: 'TEXT' | 'MULTIMODAL_PDF' = 'TEXT';
  let chunksProcessed = 1;
  let modelUsed = requestedModel;

  // Step 1: For flattened/vector/scanned PDFs with 0 selectable text, transcribe 2-page chunks via Gemini multimodal
  if (params.pdfBuffer && params.hasSelectableText === false) {
    extractionMethod = 'MULTIMODAL_PDF';
    const transcribed = await transcribeFlattenedPdfPages({
      ai,
      primaryModel: requestedModel,
      buffer: params.pdfBuffer,
      pageCount: params.pageCount ?? params.pages.length,
    });
    workingPages = transcribed.pages;
    chunksProcessed = transcribed.chunksProcessed;
    modelUsed = transcribed.modelUsed;
  }

  const statementPeriod = extractStatementPeriod(workingPages);

  // Step 2: Segment into Folio/Scheme blocks with 100% numerical precision across page breaks
  let { blocks, skippedAdminLines } = parseStructuredCamsPages(workingPages);

  // Step 2b: If free-form non-tabular text was pasted, fall back to direct Gemini extraction
  const totalParsedRows = blocks.reduce((s, b) => s + b.parsedRows.length, 0);
  if (blocks.length === 0 || totalParsedRows === 0) {
    const unstructured = await extractUnstructuredTextWithGemini({
      ai,
      primaryModel: requestedModel,
      text: workingPages.join('\n\n'),
    });
    blocks = unstructured.blocks;
    modelUsed = unstructured.modelUsed;
  }

  // Step 3: One ultra-fast (~1.5s) Gemini AI semantic classification call for schemes & unique narration patterns
  const uniquePatternSet = new Set<string>();
  for (const b of blocks) {
    for (const r of b.parsedRows) {
      uniquePatternSet.add(normalizeNarrationPatternKey(r.narration, r.isNegative));
    }
  }

  let aiPortfolioMap = new Map<number, AiPortfolioClassification>();
  let aiNarrationMap = new Map<string, CamsTransactionType>();

  if (blocks.length > 0) {
    try {
      const classified = await classifyPortfoliosAndNarrationsWithGemini({
        ai,
        primaryModel: modelUsed,
        blocks,
        uniquePatterns: Array.from(uniquePatternSet),
      });
      aiPortfolioMap = classified.portfolioMap;
      aiNarrationMap = classified.narrationMap;
      modelUsed = classified.modelUsed;
    } catch (classifyErr) {
      // Because deterministic parsing already extracted portfolios, dates, amounts, units, and NAVs,
      // fall back cleanly to built-in Equity/Debt & narration classifiers rather than failing the import.
      console.warn(
        '[CAMS Extractor] Gemini classification fallback to deterministic rules:',
        classifyErr instanceof Error ? classifyErr.message : String(classifyErr)
      );
      modelUsed = `${modelUsed} (deterministic-fallback)`;
    }
    if (extractionMethod === 'TEXT') {
      chunksProcessed = 1;
    } else {
      chunksProcessed += 1;
    }
  }

  // Step 4: Assemble deduplicated rows & portfolio summaries for explicit Goal Tagging
  const [existingFingerprints, folioMappings] = await Promise.all([
    repository.getExistingTransactionFingerprints(),
    repository.listFolioMappings(),
  ]);

  const seenInBatch = new Set<string>();
  const rows: ExtractedCamsRow[] = [];

  interface PortfolioAccumulator {
    portfolioKey: string;
    fundHouse: string;
    schemeName: string;
    folioNumber: string;
    isin: string;
    fundType: FundType;
    category: string;
    closing: DeterministicClosingInfo;
    rows: ExtractedCamsRow[];
  }

  const portfolioAccMap = new Map<string, PortfolioAccumulator>();

  for (const block of blocks) {
    const aiP = aiPortfolioMap.get(block.blockId);
    const folioNumber = normalizeFolioNumber(block.folioNumber || 'UNKNOWN');
    const schemeName = cleanSchemeName(aiP?.schemeName || block.schemeHeader || 'Unknown Scheme');
    const fundHouse = String(
      block.fundHouse || aiP?.fundHouse || `${schemeName.split(' ')[0]} Mutual Fund`
    ).trim();
    const isin = String(block.isin || '').trim();
    const fundType = normalizeFundType(aiP?.fundType, schemeName);
    const category = inferCategory(aiP?.category, schemeName);
    const portfolioKey = makePortfolioKey(folioNumber, schemeName);

    let acc = portfolioAccMap.get(portfolioKey);
    if (!acc) {
      acc = {
        portfolioKey,
        fundHouse,
        schemeName,
        folioNumber,
        isin,
        fundType,
        category,
        closing: { ...block.closing },
        rows: [],
      };
      portfolioAccMap.set(portfolioKey, acc);
    } else {
      acc.closing = { ...acc.closing, ...block.closing };
      if (!acc.isin && isin) acc.isin = isin;
    }

    const exactFolio = folioMappings.find(
      (m) =>
        normalizeFolioNumber(m.folioNumber).toLowerCase() === folioNumber.toLowerCase() &&
        (cleanSchemeName(m.schemeName).toLowerCase() === schemeName.toLowerCase() ||
          (isin && m.isin && m.isin.toLowerCase() === isin.toLowerCase()))
    );
    const suggestedGoalId = exactFolio ? exactFolio.defaultGoalId : '';
    const goalMappingSource: ExtractedCamsRow['goalMappingSource'] = exactFolio
      ? 'FOLIO_MAP'
      : 'UNASSIGNED';

    for (const raw of block.parsedRows) {
      const patternKey = normalizeNarrationPatternKey(raw.narration, raw.isNegative);
      const aiTxType = aiNarrationMap.get(patternKey);
      const txType = normalizeTxType(aiTxType, raw.narration, raw.isNegative);
      const targetCollection = routeTargetCollection(txType);

      const amount = Math.abs(raw.amount);
      const nav = Math.abs(raw.nav);
      const units =
        Math.abs(raw.units) || (nav > 0 ? Number((amount / nav).toFixed(4)) : 0);

      if (amount === 0 && units === 0) continue;

      const fp = buildDedupFingerprint({
        date: raw.date,
        folioNumber,
        schemeName,
        amount,
        units,
      });
      // Include targetCollection in batchFp so a same-day SIP + Reversal pair aren't falsely merged
      const batchFp = `${fp}|${targetCollection}`;

      let isDuplicate = false;
      let duplicateReason: string | undefined;
      if (existingFingerprints.has(fp)) {
        isDuplicate = true;
        duplicateReason = 'Already exists in ledger (matched Date + Folio + Scheme + Amount + Units)';
      } else if (seenInBatch.has(batchFp)) {
        isDuplicate = true;
        duplicateReason = 'Duplicate row within uploaded statement';
      } else {
        seenInBatch.add(batchFp);
      }

      const row: ExtractedCamsRow = {
        tempId: crypto.randomUUID(),
        portfolioKey,
        date: raw.date,
        folioNumber,
        isin,
        fundHouse,
        schemeName,
        fundType,
        category,
        transactionType: txType,
        targetCollection,
        amount: Number(amount.toFixed(2)),
        units: Number(units.toFixed(4)),
        nav: Number(nav.toFixed(4)),
        description: raw.narration.slice(0, 120),
        suggestedGoalId,
        goalMappingSource,
        isDuplicate,
        duplicateReason,
        selected: !isDuplicate && targetCollection !== 'ignore',
      };

      rows.push(row);
      acc.rows.push(row);
    }
  }

  rows.sort((a, b) => a.date.localeCompare(b.date));

  const portfolios: ExtractedCamsPortfolio[] = Array.from(portfolioAccMap.values())
    .map((p) => {
      const inflowRows = p.rows.filter((r) => r.targetCollection === 'investments');
      const outflowRows = p.rows.filter((r) => r.targetCollection === 'redemptions');
      const nonIgnoredRows = p.rows.filter((r) => r.targetCollection !== 'ignore');
      const newRows = nonIgnoredRows.filter((r) => !r.isDuplicate);
      const dupRows = p.rows.filter((r) => r.isDuplicate);

      const inflowsAmount = Number(inflowRows.reduce((s, r) => s + r.amount, 0).toFixed(2));
      const outflowsAmount = Number(outflowRows.reduce((s, r) => s + r.amount, 0).toFixed(2));
      const computedNetUnits = Math.max(
        0,
        Number(
          (
            inflowRows.reduce((s, r) => s + r.units, 0) -
            outflowRows.reduce((s, r) => s + r.units, 0)
          ).toFixed(4)
        )
      );

      const latestTxNav =
        [...p.rows]
          .filter((r) => r.nav > 0)
          .sort((a, b) => b.date.localeCompare(a.date))[0]?.nav ?? 0;

      const closingUnits =
        p.closing.closingUnits !== undefined ? p.closing.closingUnits : computedNetUnits;
      const latestNav = p.closing.latestNav !== undefined ? p.closing.latestNav : latestTxNav;
      const costValue =
        p.closing.costValue !== undefined
          ? p.closing.costValue
          : Math.max(0, Number((inflowsAmount - outflowsAmount).toFixed(2)));
      const marketValue =
        p.closing.marketValue !== undefined
          ? p.closing.marketValue
          : Number((closingUnits * latestNav).toFixed(2));

      const hasAmount = marketValue > 0 || costValue > 0 || inflowsAmount > 0;

      const exactFolio = folioMappings.find(
        (m) =>
          normalizeFolioNumber(m.folioNumber).toLowerCase() === p.folioNumber.toLowerCase() &&
          (cleanSchemeName(m.schemeName).toLowerCase() === p.schemeName.toLowerCase() ||
            (p.isin && m.isin && m.isin.toLowerCase() === p.isin.toLowerCase()))
      );

      const assignedGoalId = exactFolio ? exactFolio.defaultGoalId : '';
      const mappingSource: 'FOLIO_MAP' | 'UNASSIGNED' = exactFolio
        ? 'FOLIO_MAP'
        : 'UNASSIGNED';

      return {
        portfolioKey: p.portfolioKey,
        fundHouse: p.fundHouse,
        schemeName: p.schemeName,
        folioNumber: p.folioNumber,
        isin: p.isin,
        fundType: p.fundType,
        category: p.category,
        closingUnits: Number(closingUnits.toFixed(4)),
        latestNav: Number(latestNav.toFixed(4)),
        valuationDate: p.closing.valuationDate ?? null,
        costValue: Number(costValue.toFixed(2)),
        marketValue: Number(marketValue.toFixed(2)),
        hasAmount,
        inflowsCount: inflowRows.length,
        inflowsAmount,
        outflowsCount: outflowRows.length,
        outflowsAmount,
        newTransactionsCount: newRows.length,
        duplicatesCount: dupRows.length,
        assignedGoalId,
        mappingSource,
        selected: newRows.length > 0,
      };
    })
    .sort((a, b) => b.marketValue - a.marketValue);

  const inflows = rows.filter((r) => r.targetCollection === 'investments');
  const outflows = rows.filter((r) => r.targetCollection === 'redemptions');
  const ignored = rows.filter((r) => r.targetCollection === 'ignore');
  const duplicates = rows.filter((r) => r.isDuplicate);
  const dates = rows.map((r) => r.date).filter(Boolean).sort();

  const totalMarketValue = Number(
    portfolios.reduce((s, p) => s + p.marketValue, 0).toFixed(2)
  );
  const totalCostValue = Number(
    portfolios.reduce((s, p) => s + p.costValue, 0).toFixed(2)
  );
  const portfoliosNeedingGoal = portfolios.filter(
    (p) => p.selected && p.hasAmount && !p.assignedGoalId
  ).length;

  return {
    portfolios,
    rows,
    chunksProcessed,
    pagesExtracted: params.pageCount ?? params.pages.length,
    extractionMethod,
    modelUsed,
    statementPeriod,
    summary: {
      totalPortfolios: portfolios.length,
      portfoliosNeedingGoal,
      totalMarketValue,
      totalCostValue,
      totalRows: rows.length,
      inflowsCount: inflows.length,
      inflowsAmount: Math.round(inflows.reduce((s, r) => s + r.amount, 0)),
      outflowsCount: outflows.length,
      outflowsAmount: Math.round(outflows.reduce((s, r) => s + r.amount, 0)),
      ignoredCount: ignored.length + skippedAdminLines,
      duplicatesCount: duplicates.length,
      dateFrom: dates[0] ?? null,
      dateTo: dates[dates.length - 1] ?? null,
    },
  };
}
