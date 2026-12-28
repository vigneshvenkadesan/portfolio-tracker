import { NextResponse } from 'next/server';
import { repository } from '../../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute, readSanitizedJson } from '../../../../server/lib/apiHelpers.ts';
import {
  buildCamsDedupKey,
  extractReferenceIdFromDescription,
  parseStructuredCamsCsv,
} from '../../../../shared/camsReconciliation.ts';
import type { ExtractedCamsPortfolio, ExtractedCamsRow } from '../../../../shared/types.ts';
import {
  extractTextFromPdfBuffer,
  isAbortOrTimeoutError,
  runCamsAiExtraction,
} from '../../../../server/services/camsExtractor.ts';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_PDF_BYTES = 15 * 1024 * 1024;

async function buildCsvExtractionResponse(csvText: string, ownerId: string) {
  const parsed = parseStructuredCamsCsv(csvText);
  if (!parsed || parsed.length === 0) return null;

  const [existingInvestments, existingRedemptions, folioMappings] = await Promise.all([
    repository.listInvestments(undefined, ownerId),
    repository.listRedemptions(undefined, ownerId),
    repository.listFolioMappings(ownerId),
  ]);

  const existingFingerprints = new Set<string>();
  const existingRefs = new Set<string>();
  for (const inv of existingInvestments) {
    existingFingerprints.add(buildCamsDedupKey(inv));
    if (inv.externalRef) existingRefs.add(inv.externalRef.trim().toUpperCase());
  }
  for (const red of existingRedemptions) {
    existingFingerprints.add(buildCamsDedupKey(red));
  }

  const seenBatchKeys = new Set<string>();
  const seenBatchRefs = new Set<string>();
  const portfolioAcc = new Map<
    string,
    {
      portfolioKey: string;
      fundHouse: string;
      schemeName: string;
      folioNumber: string;
      isin: string;
      fundType: ExtractedCamsRow['fundType'];
      category: string;
      inflowsCount: number;
      inflowsAmount: number;
      outflowsCount: number;
      outflowsAmount: number;
      newTransactionsCount: number;
      duplicatesCount: number;
      closingUnits: number;
      latestNav: number;
      valuationDate: string | null;
      assignedGoalId: string;
      mappingSource: 'FOLIO_MAP' | 'UNASSIGNED';
    }
  >();

  const rows: ExtractedCamsRow[] = parsed.map((item, idx) => {
    const portfolioKey = `${item.folioNumber.toLowerCase()}::${item.schemeName.toLowerCase()}`;
    const fp = buildCamsDedupKey(item);
    const refUpper = (item.externalRef || '').trim().toUpperCase();

    let isDuplicate = false;
    let duplicateReason: string | undefined;
    if (refUpper && existingRefs.has(refUpper)) {
      isDuplicate = true;
      duplicateReason = `Duplicate CAMS Ref (${refUpper})`;
    } else if (existingFingerprints.has(fp)) {
      isDuplicate = true;
      duplicateReason = 'Matches existing ledger entry';
    } else if (refUpper && seenBatchRefs.has(refUpper)) {
      isDuplicate = true;
      duplicateReason = `Duplicate ref inside file (${refUpper})`;
    } else if (seenBatchKeys.has(fp)) {
      isDuplicate = true;
      duplicateReason = 'Duplicate row inside uploaded file';
    }
    seenBatchKeys.add(fp);
    if (refUpper) seenBatchRefs.add(refUpper);

    const exactFolio = folioMappings.find(
      (m) =>
        m.folioNumber.trim().toLowerCase() === item.folioNumber.trim().toLowerCase() &&
        (m.schemeName.trim().toLowerCase() === item.schemeName.trim().toLowerCase() ||
          (item.isin && m.isin && m.isin.toLowerCase() === item.isin.toLowerCase()))
    );

    const acc = portfolioAcc.get(portfolioKey) ?? {
      portfolioKey,
      fundHouse: item.fundHouse,
      schemeName: item.schemeName,
      folioNumber: item.folioNumber,
      isin: item.isin,
      fundType: item.fundType,
      category: item.category,
      inflowsCount: 0,
      inflowsAmount: 0,
      outflowsCount: 0,
      outflowsAmount: 0,
      newTransactionsCount: 0,
      duplicatesCount: 0,
      closingUnits: 0,
      latestNav: 0,
      valuationDate: null,
      assignedGoalId: exactFolio?.defaultGoalId ?? '',
      mappingSource: exactFolio ? 'FOLIO_MAP' : 'UNASSIGNED',
    };

    if (item.targetCollection === 'investments') {
      acc.inflowsCount += 1;
      acc.inflowsAmount += item.amount;
      acc.closingUnits += item.units;
    } else if (item.targetCollection === 'redemptions') {
      acc.outflowsCount += 1;
      acc.outflowsAmount += item.amount;
      acc.closingUnits = Math.max(0, acc.closingUnits - item.units);
    }
    if (item.nav > 0 && (!acc.valuationDate || item.date >= acc.valuationDate)) {
      acc.latestNav = item.nav;
      acc.valuationDate = item.date;
    }
    if (item.targetCollection !== 'ignore' && !isDuplicate) acc.newTransactionsCount += 1;
    if (isDuplicate) acc.duplicatesCount += 1;
    portfolioAcc.set(portfolioKey, acc);

    return {
      tempId: `csv-${idx + 1}-${Date.now()}`,
      portfolioKey,
      date: item.date,
      folioNumber: item.folioNumber,
      isin: item.isin,
      fundHouse: item.fundHouse,
      schemeName: item.schemeName,
      fundType: item.fundType,
      category: item.category,
      transactionType: item.transactionType,
      targetCollection: item.targetCollection,
      amount: item.amount,
      units: item.units,
      nav: item.nav,
      description: item.description,
      externalRef: refUpper || undefined,
      suggestedGoalId: exactFolio?.defaultGoalId ?? '',
      goalMappingSource: exactFolio ? 'FOLIO_MAP' : 'UNASSIGNED',
      isDuplicate,
      duplicateReason,
      selected: item.targetCollection !== 'ignore' && !isDuplicate,
    };
  });

  const portfolios: ExtractedCamsPortfolio[] = Array.from(portfolioAcc.values()).map((p) => {
    const marketValue = Number((p.closingUnits * p.latestNav).toFixed(2));
    const costValue = Math.max(0, Number((p.inflowsAmount - p.outflowsAmount).toFixed(2)));
    return {
      ...p,
      closingUnits: Number(p.closingUnits.toFixed(4)),
      latestNav: Number(p.latestNav.toFixed(4)),
      costValue,
      marketValue,
      hasAmount: marketValue > 0 || costValue > 0 || p.inflowsAmount > 0,
      selected: p.newTransactionsCount > 0,
    };
  });

  const inflows = rows.filter((r) => r.targetCollection === 'investments');
  const outflows = rows.filter((r) => r.targetCollection === 'redemptions');
  const ignored = rows.filter((r) => r.targetCollection === 'ignore');
  const duplicates = rows.filter((r) => r.isDuplicate);
  const dates = rows.map((r) => r.date).filter(Boolean).sort();

  return {
    portfolios,
    rows,
    chunksProcessed: 1,
    pagesExtracted: 1,
    extractionMethod: 'TEXT' as const,
    modelUsed: 'csv-parser',
    statementPeriod: dates.length > 0 ? `${dates[0]} to ${dates[dates.length - 1]}` : null,
    summary: {
      totalPortfolios: portfolios.length,
      portfoliosNeedingGoal: portfolios.filter((p) => p.selected && p.hasAmount && !p.assignedGoalId).length,
      totalMarketValue: Number(portfolios.reduce((s, p) => s + p.marketValue, 0).toFixed(2)),
      totalCostValue: Number(portfolios.reduce((s, p) => s + p.costValue, 0).toFixed(2)),
      totalRows: rows.length,
      inflowsCount: inflows.length,
      inflowsAmount: Math.round(inflows.reduce((s, r) => s + r.amount, 0)),
      outflowsCount: outflows.length,
      outflowsAmount: Math.round(outflows.reduce((s, r) => s + r.amount, 0)),
      ignoredCount: ignored.length,
      duplicatesCount: duplicates.length,
      dateFrom: dates[0] ?? null,
      dateTo: dates[dates.length - 1] ?? null,
    },
  };
}

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    const contentType = request.headers.get('content-type') ?? '';
    let preferredModel: string | undefined;
    let password: string | undefined;
    let pages: string[] = [];
    let pageCount = 1;
    let hasSelectableText = true;
    let pdfBuffer: Buffer | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const modelField = formData.get('model');
      const passwordField = formData.get('password');
      const fileField = formData.get('file');

      preferredModel = typeof modelField === 'string' ? modelField : undefined;
      password =
        typeof passwordField === 'string' && passwordField.length > 0
          ? passwordField
          : undefined;

      if (fileField instanceof File) {
        const lowerName = fileField.name.toLowerCase();
        const isPdf = fileField.type === 'application/pdf' || lowerName.endsWith('.pdf');
        const isCsvOrTxt =
          fileField.type === 'text/csv' ||
          fileField.type === 'text/plain' ||
          lowerName.endsWith('.csv') ||
          lowerName.endsWith('.txt');

        if (!isPdf && !isCsvOrTxt) {
          return NextResponse.json(
            { error: 'Supported CAMS upload formats: .pdf, .csv, or .txt.' },
            { status: 400 }
          );
        }
        if (fileField.size > MAX_PDF_BYTES) {
          return NextResponse.json(
            { error: 'Uploaded file exceeds the 15 MB limit.' },
            { status: 400 }
          );
        }

        if (isCsvOrTxt) {
          const text = await fileField.text();
          if (lowerName.endsWith('.csv')) {
            const csvResult = await buildCsvExtractionResponse(text, auth.userId);
            if (csvResult) return NextResponse.json(csvResult);
          }
          pages = [text.trim()];
          pageCount = 1;
          hasSelectableText = true;
        } else {
          pdfBuffer = Buffer.from(await fileField.arrayBuffer());
          const extracted = await extractTextFromPdfBuffer(pdfBuffer, password);
          pages = extracted.pages;
          pageCount = extracted.pageCount;
          hasSelectableText = extracted.hasSelectableText;
        }
      } else {
        const statementField = formData.get('statementText');
        if (typeof statementField === 'string' && statementField.trim()) {
          pages = [statementField.trim()];
          pageCount = 1;
          hasSelectableText = true;
        } else {
          return NextResponse.json(
            { error: 'Upload a CAMS/MFCentral PDF/CSV or paste statement text to extract.' },
            { status: 400 }
          );
        }
      }
    } else {
      const body = await readSanitizedJson<Record<string, unknown>>(request);
      preferredModel = typeof body?.model === 'string' ? body.model : undefined;
      if (typeof body?.statementText === 'string' && body.statementText.trim()) {
        const rawText = body.statementText.trim();
        const csvResult = await buildCsvExtractionResponse(rawText, auth.userId);
        if (csvResult) return NextResponse.json(csvResult);
        pages = [rawText];
        pageCount = 1;
        hasSelectableText = true;
      } else {
        return NextResponse.json(
          { error: 'Upload a CAMS/MFCentral PDF/CSV or paste statement text to extract.' },
          { status: 400 }
        );
      }
    }

    const result = await runCamsAiExtraction({
      pages,
      pdfBuffer,
      pageCount,
      hasSelectableText,
      preferredModel,
    });
    // Attach extracted reference IDs to AI-parsed rows for duplicate-proof SIP reconciliation
    result.rows = result.rows.map((r) => ({
      ...r,
      externalRef: r.externalRef || extractReferenceIdFromDescription(r.description) || undefined,
    }));
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'CAMS extraction failed';
    const isPasswordErr = message.toLowerCase().includes('password');
    const isTimeoutErr = isAbortOrTimeoutError(err);
    const status = isPasswordErr ? 422 : isTimeoutErr ? 504 : 500;
    const displayErr = isTimeoutErr
      ? new Error(
          'Gemini AI request timed out while reading the statement. Please try Gemini Flash Lite (Fast) or upload smaller chunks.'
        )
      : err;
    return apiError(displayErr, 'CAMS extraction failed', status);
  }
}
