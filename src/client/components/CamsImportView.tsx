import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Lock,
  RefreshCw,
  Sparkles,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { CAMS_EXTRACTION_STAGES, classifyRequestError } from '../../shared/loadingHelpers.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import {
  reconcileCamsRowsWithSchedules,
} from '../../shared/camsReconciliation.ts';
import type {
  CamsExtractionResponse,
  CamsImportResult,
  CurrencyFormat,
  ExtractedCamsPortfolio,
  ExtractedCamsRow,
  FundType,
  GoalDoc,
  GoalType,
  InvestmentDoc,
  SipScheduleDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import {
  ActionButtonContent,
  MultiStepProgressPanel,
  useDelayedLoading,
  useSubmitLock,
} from '../loadingUX.tsx';

interface CamsImportViewProps {
  goals: GoalDoc[];
  sipSchedules?: SipScheduleDoc[];
  existingInvestments?: InvestmentDoc[];
  currencyFormat: CurrencyFormat;
  preferredModel: string;
  onImportComplete: () => Promise<void>;
}

export function CamsImportView({
  goals,
  sipSchedules = [],
  existingInvestments = [],
  currencyFormat,
  preferredModel,
  onImportComplete,
}: CamsImportViewProps) {
  const [inputMode, setInputMode] = useState<'pdf' | 'text'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pdfPassword, setPdfPassword] = useState('');
  const [statementText, setStatementText] = useState('');
  const [model, setModel] = useState(preferredModel || 'gemini-4-hydrogen');
  const [isDragging, setIsDragging] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [extractElapsedMs, setExtractElapsedMs] = useState(0);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [canRetryFastModel, setCanRetryFastModel] = useState(false);
  const [importing, setImporting] = useState(false);
  const { isLocked: extractLocked, runLocked: runExtractLocked } = useSubmitLock();
  const { isLocked: importLocked, runLocked: runImportLocked } = useSubmitLock();
  const showExtractProgress = useDelayedLoading(extracting, 300);
  const [error, setError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<CamsImportResult | null>(null);

  const [extractionMeta, setExtractionMeta] = useState<{
    chunksProcessed: number;
    pagesExtracted: number;
    extractionMethod: 'TEXT' | 'MULTIMODAL_PDF';
    modelUsed: string;
    statementPeriod: string | null;
    dateFrom: string | null;
    dateTo: string | null;
    ignoredCount: number;
  } | null>(null);

  const [portfolios, setPortfolios] = useState<ExtractedCamsPortfolio[]>([]);
  const [rows, setRows] = useState<ExtractedCamsRow[]>([]);
  const [rememberMappings, setRememberMappings] = useState(true);
  const [portfolioFilter, setPortfolioFilter] = useState<string>('ALL');
  const [txTableExpanded, setTxTableExpanded] = useState(true);

  const [showQuickGoal, setShowQuickGoal] = useState(false);
  const [quickGoalTargetPortfolioKey, setQuickGoalTargetPortfolioKey] = useState<string | null>(
    null
  );
  const [newGoalName, setNewGoalName] = useState('');
  const [newGoalType, setNewGoalType] = useState<GoalType>('CUSTOM');
  const [newGoalTargetYear, setNewGoalTargetYear] = useState(new Date().getFullYear() + 10);
  const [newGoalTargetNeed, setNewGoalTargetNeed] = useState(2500000);
  const [creatingGoal, setCreatingGoal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);
  const userCancelledRef = useRef(false);

  useEffect(() => {
    if (!extracting) {
      setExtractElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    const interval = window.setInterval(() => {
      setExtractElapsedMs(Date.now() - startedAt);
    }, 250);
    return () => window.clearInterval(interval);
  }, [extracting]);

  useEffect(() => {
    return () => {
      extractAbortRef.current?.abort();
    };
  }, []);

  const handleLoadSample = async () => {
    setError(null);
    setCancelNotice(null);
    try {
      const { sampleText } = await api.getCamsSample();
      setInputMode('text');
      setStatementText(sampleText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sample statement');
    }
  };

  const handleCancelExtraction = () => {
    userCancelledRef.current = true;
    extractAbortRef.current?.abort();
  };

  const handleExtract = async (overrideModel?: string) => {
    const activeModel = overrideModel ?? model;
    if (overrideModel) setModel(overrideModel);
    await runExtractLocked(async () => {
      setError(null);
      setCancelNotice(null);
      setCanRetryFastModel(false);
      setImportSuccess(null);
      userCancelledRef.current = false;

      const controller = new AbortController();
      extractAbortRef.current = controller;
      setExtracting(true);
      try {
        let result: CamsExtractionResponse;
        if (inputMode === 'pdf') {
          if (!selectedFile) {
            throw new Error('Select a CAMS / KFintech / MFCentral / EPF / PPF PDF or CSV statement first.');
          }
          const formData = new FormData();
          formData.append('file', selectedFile);
          if (pdfPassword.trim()) formData.append('password', pdfPassword.trim());
          formData.append('model', activeModel);
          result = await api.extractCamsPdf(formData, controller.signal);
          setPdfPassword('');
        } else {
          if (!statementText.trim()) {
            throw new Error('Paste CAMS statement text or load the sample CAS statement.');
          }
          result = await api.extractCamsText(statementText, activeModel, controller.signal);
        }

        setPortfolios(result.portfolios);
        setRows(result.rows);
        setPortfolioFilter('ALL');
        setTxTableExpanded(result.rows.length <= 60);
        setExtractionMeta({
          chunksProcessed: result.chunksProcessed,
          pagesExtracted: result.pagesExtracted,
          extractionMethod: result.extractionMethod,
          modelUsed: result.modelUsed,
          statementPeriod: result.statementPeriod,
          dateFrom: result.summary.dateFrom,
          dateTo: result.summary.dateTo,
          ignoredCount: result.summary.ignoredCount,
        });
      } catch (err) {
        const classified = classifyRequestError(err, {
          userCancelled: userCancelledRef.current,
          timeoutLabel:
            'Extraction timed out waiting for the server. Retry or switch to Gemini Flash Lite (Faster).',
        });
        if (classified.kind === 'CANCELLED') {
          setCancelNotice('CAS extraction cancelled. Your uploaded file and settings remain intact.');
        } else {
          setError(classified.message);
          setCanRetryFastModel(
            classified.kind === 'TIMEOUT' || activeModel !== 'gemini-3.5-flash-lite'
          );
        }
      } finally {
        extractAbortRef.current = null;
        setExtracting(false);
      }
    });
  };

  const assignPortfolioGoal = (portfolioKey: string, goalId: string) => {
    setPortfolios((prev) =>
      prev.map((p) =>
        p.portfolioKey === portfolioKey
          ? {
              ...p,
              assignedGoalId: goalId,
              mappingSource: goalId ? 'FOLIO_MAP' : 'UNASSIGNED',
            }
          : p
      )
    );
    setRows((prev) =>
      prev.map((r) =>
        r.portfolioKey === portfolioKey
          ? {
              ...r,
              suggestedGoalId: goalId,
              goalMappingSource: goalId ? 'FOLIO_MAP' : 'UNASSIGNED',
            }
          : r
      )
    );
  };

  const updatePortfolioFundType = (portfolioKey: string, fundType: FundType) => {
    setPortfolios((prev) =>
      prev.map((p) => (p.portfolioKey === portfolioKey ? { ...p, fundType } : p))
    );
    setRows((prev) =>
      prev.map((r) => (r.portfolioKey === portfolioKey ? { ...r, fundType } : r))
    );
  };

  const togglePortfolioSelection = (portfolioKey: string, selected: boolean) => {
    setPortfolios((prev) =>
      prev.map((p) => (p.portfolioKey === portfolioKey ? { ...p, selected } : p))
    );
    setRows((prev) =>
      prev.map((r) =>
        r.portfolioKey === portfolioKey && !r.isDuplicate && r.targetCollection !== 'ignore'
          ? { ...r, selected }
          : r
      )
    );
  };

  const updateRow = (tempId: string, patch: Partial<ExtractedCamsRow>) => {
    setRows((prev) => prev.map((r) => (r.tempId === tempId ? { ...r, ...patch } : r)));
  };

  const toggleAllNonDuplicate = (checked: boolean) => {
    setPortfolios((prev) =>
      prev.map((p) => (p.newTransactionsCount > 0 ? { ...p, selected: checked } : p))
    );
    setRows((prev) =>
      prev.map((r) =>
        r.isDuplicate || r.targetCollection === 'ignore' ? r : { ...r, selected: checked }
      )
    );
  };

  const handleCreateQuickGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGoalName.trim()) return;
    setCreatingGoal(true);
    setError(null);
    try {
      const created = await api.createGoal({
        name: newGoalName.trim(),
        type: newGoalType,
        startYear: new Date().getFullYear(),
        targetYear: Number(newGoalTargetYear) || new Date().getFullYear() + 10,
        baseTargetNeed: Math.max(10000, Number(newGoalTargetNeed) || 2500000),
        startingCorpus: 0,
        initialMonthlySip: 15000,
        inflationRate: 6,
      });
      await onImportComplete();
      if (quickGoalTargetPortfolioKey) {
        assignPortfolioGoal(quickGoalTargetPortfolioKey, created._id);
      }
      setNewGoalName('');
      setQuickGoalTargetPortfolioKey(null);
      setShowQuickGoal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create goal');
    } finally {
      setCreatingGoal(false);
    }
  };

  const summary = useMemo(() => {
    const selectedRows = rows.filter((r) => r.selected && r.targetCollection !== 'ignore');
    const inflows = selectedRows.filter((r) => r.targetCollection === 'investments');
    const outflows = selectedRows.filter((r) => r.targetCollection === 'redemptions');
    const duplicates = rows.filter((r) => r.isDuplicate);

    const activePortfolios = portfolios.filter((p) => p.selected);
    const untaggedPortfolios = portfolios.filter(
      (p) => p.selected && p.hasAmount && !p.assignedGoalId
    );
    const untaggedRows = selectedRows.filter((r) => !r.suggestedGoalId);
    const totalMarketValue = portfolios.reduce((s, p) => s + p.marketValue, 0);
    const totalCostValue = portfolios.reduce((s, p) => s + p.costValue, 0);

    return {
      selectedCount: selectedRows.length,
      inflowsCount: inflows.length,
      inflowsAmount: inflows.reduce((s, r) => s + r.amount, 0),
      outflowsCount: outflows.length,
      outflowsAmount: outflows.reduce((s, r) => s + r.amount, 0),
      duplicatesCount: duplicates.length,
      ignoredCount: extractionMeta?.ignoredCount ?? 0,
      activePortfoliosCount: activePortfolios.length,
      untaggedPortfoliosCount: untaggedPortfolios.length,
      untaggedRowsCount: untaggedRows.length,
      totalMarketValue,
      totalCostValue,
      totalUnrealizedGain: totalMarketValue - totalCostValue,
    };
  }, [rows, portfolios, extractionMeta]);

  const reconciliation = useMemo(
    () =>
      reconcileCamsRowsWithSchedules({
        rows,
        sipSchedules,
        existingInvestments,
        goals,
      }),
    [rows, sipSchedules, existingInvestments, goals]
  );

  const filteredRows = useMemo(() => {
    if (portfolioFilter === 'ALL') return rows;
    return rows.filter((r) => r.portfolioKey === portfolioFilter);
  }, [rows, portfolioFilter]);

  const canCommitImport =
    !importing &&
    !importLocked &&
    summary.selectedCount > 0 &&
    summary.untaggedPortfoliosCount === 0 &&
    summary.untaggedRowsCount === 0;

  const handleConfirmImport = async () => {
    const approved = rows.filter((r) => r.selected && r.targetCollection !== 'ignore');
    if (approved.length === 0) {
      setError('Select at least one non-ignored transaction row to import.');
      return;
    }
    if (summary.untaggedPortfoliosCount > 0 || summary.untaggedRowsCount > 0) {
      setError(
        `Please tag a Goal for all ${Math.max(summary.untaggedPortfoliosCount, 1)} remaining portfolio(s) with an active amount before importing.`
      );
      return;
    }

    await runImportLocked(async () => {
      setError(null);
      setCancelNotice(null);
      setImporting(true);
      try {
        const selectedPortfolios = portfolios
          .filter((p) => p.selected && p.assignedGoalId)
          .map((p) => ({
            goalId: p.assignedGoalId,
            fundHouse: p.fundHouse,
            fundType: p.fundType,
            category: p.category,
            schemeName: p.schemeName,
            folioNumber: p.folioNumber,
            isin: p.isin,
            latestNav: p.latestNav,
            closingUnits: p.closingUnits,
            marketValue: p.marketValue,
          }));

        const res = await api.importCamsRows({
          rows: approved.map((r) => {
            const match = reconciliation.rowMatches[r.tempId];
            return {
              date: r.date,
              goalId: r.suggestedGoalId,
              fundHouse: r.fundHouse,
              fundType: r.fundType,
              category: r.category,
              schemeName: r.schemeName,
              folioNumber: r.folioNumber,
              isin: r.isin,
              transactionType: r.transactionType,
              targetCollection: r.targetCollection as 'investments' | 'redemptions',
              amount: r.amount,
              units: r.units,
              nav: r.nav,
              description: r.description,
              externalRef: r.externalRef,
              reconciliationStatus: match?.reconciliationStatus,
              matchedSipScheduleId: match?.matchedSipScheduleId ?? undefined,
              reconciledMonth: match?.reconciledMonth ?? undefined,
              rawDescription: r.description,
            };
          }),
          portfolios: selectedPortfolios,
          rememberMappings,
        });

        setImportSuccess(res);
        setPortfolios([]);
        setRows([]);
        setExtractionMeta(null);
        setSelectedFile(null);
        await onImportComplete();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Bulk import failed');
      } finally {
        setImporting(false);
      }
    });
  };

  return (
    <div className="w-full">
      {/* BAND 1: IMPORT HEADER */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        <div className="flex flex-row items-end justify-between gap-2 sm:gap-4">
          <div>
            <p className="hidden sm:block font-mono text-xs uppercase tracking-wider">
              CAMS / KFINTECH / MFCENTRAL / EPF / PPF EXTRACTOR
            </p>
            <h1 className="sm:mt-1 poster-display text-2xl sm:text-6xl uppercase leading-none">
              <span className="sm:hidden">IMPORT</span>
              <span className="hidden sm:inline">IMPORT CAMS</span>
            </h1>
          </div>

          <button
            type="button"
            onClick={handleLoadSample}
            className="poster-btn-secondary inline-flex items-center gap-2 px-4 text-xs sm:text-sm uppercase whitespace-nowrap shrink-0"
          >
            <FileText className="w-4 h-4" />
            LOAD SAMPLE CAS
          </button>
        </div>

        {importSuccess && (
          <div className="mt-5 p-4 bg-[var(--lime)] border-2 border-[var(--ink)] font-mono text-xs space-y-2">
            <p className="font-extrabold uppercase">▲ INDIVIDUAL CAMS IMPORT &amp; SIP RECONCILIATION COMPLETED</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 tabular-nums">
              <div>
                <span className="block text-[10px] uppercase">INDIVIDUAL TXNS</span>
                <strong>
                  {importSuccess.investmentsInserted + importSuccess.reconciledPendingCount} INFLOWS ·{' '}
                  {importSuccess.redemptionsInserted} OUTFLOWS
                </strong>
              </div>
              <div>
                <span className="block text-[10px] uppercase">TOTAL INVESTED</span>
                <strong>{formatINR(importSuccess.totalInvestedAmount, currencyFormat)}</strong>
              </div>
              <div>
                <span className="block text-[10px] uppercase">SIP FULFILLED</span>
                <strong>{formatINR(importSuccess.totalFulfilledSipAmount, currencyFormat)}</strong>
              </div>
              <div>
                <span className="block text-[10px] uppercase">OUTSTANDING SIP</span>
                <strong>{formatINR(importSuccess.totalRemainingOutstandingSip, currencyFormat)}</strong>
              </div>
            </div>
            <p className="text-[11px] uppercase tabular-nums">
              {importSuccess.reconciledPendingCount} PENDING SIP(S) RECONCILED ·{' '}
              {importSuccess.insertedSipCount} SIP TXNS · {importSuccess.insertedAdditionalCount} ADDITIONAL ·{' '}
              {importSuccess.skippedDuplicatesCount} DUPLICATE(S) SKIPPED · {importSuccess.mappingsUpdated} FOLIO RULE(S) UPDATED
            </p>
          </div>
        )}

        {cancelNotice && !extracting && (
          <div className="mt-5 p-4 bg-[var(--paper)] border-2 border-[var(--ink)] font-mono text-xs flex flex-wrap items-center justify-between gap-3">
            <span>○ {cancelNotice}</span>
            <button
              type="button"
              onClick={() => handleExtract()}
              className="poster-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs uppercase"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              RETRY
            </button>
          </div>
        )}

        {error && (
          <div className="mt-5 p-4 bg-[var(--yellow)] border-2 border-[var(--ink)] font-mono text-xs font-medium text-[var(--loss)] flex flex-wrap items-center justify-between gap-3">
            <span>▼ {error}</span>
            <div className="flex flex-wrap items-center gap-2 shrink-0 text-[var(--ink)]">
              <button
                type="button"
                disabled={extracting || extractLocked}
                onClick={() => handleExtract()}
                className="poster-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs uppercase"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                RETRY
              </button>
              {canRetryFastModel && (
                <button
                  type="button"
                  disabled={extracting || extractLocked}
                  onClick={() => handleExtract('gemini-3.5-flash-lite')}
                  className="poster-btn-secondary inline-flex items-center gap-1.5 px-3 py-1 text-xs uppercase"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  TRY FLASH LITE
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* BAND 2: UPLOAD / PASTE INPUT (PAPER) */}
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)] space-y-3 sm:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 pb-3 sm:pb-4 border-b-[3px] border-[var(--ink)]">
          <div className="grid grid-cols-2 sm:flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setInputMode('pdf')}
              className={`min-h-[38px] sm:min-h-[44px] px-3 sm:px-4 text-[11px] sm:text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                inputMode === 'pdf'
                  ? 'bg-[var(--ink)] text-[var(--lime)]'
                  : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
              }`}
            >
              <span className="sm:hidden">PDF / CSV</span>
              <span className="hidden sm:inline">PDF STATEMENT</span>
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={`min-h-[38px] sm:min-h-[44px] px-3 sm:px-4 text-[11px] sm:text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                inputMode === 'text'
                  ? 'bg-[var(--ink)] text-[var(--lime)]'
                  : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
              }`}
            >
              RAW TEXT
            </button>
          </div>

          <div className="flex items-center gap-2.5 text-xs font-mono uppercase">
            <label htmlFor="cams-model" className="whitespace-nowrap">
              MODEL
            </label>
            <select
              id="cams-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="poster-input px-3 py-1.5 text-xs font-mono"
            >
              <option value="gemini-4-hydrogen">Gemini Flash</option>
              <option value="gemini-3.5-flash-lite">Gemini Flash Lite (Fast)</option>
            </select>
          </div>
        </div>

        {inputMode === 'pdf' ? (
          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) setSelectedFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer border-[3px] border-dashed border-[var(--ink)] p-8 text-center transition-colors ${
                isDragging ? 'bg-[var(--lime)]' : 'bg-[var(--paper)] hover:bg-[var(--mint)]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf,.csv,text/csv,.txt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setSelectedFile(file);
                }}
              />
              <Upload className="w-7 h-7 mx-auto" />
              {selectedFile ? (
                <div className="mt-3">
                  <p className="font-extrabold text-base">{selectedFile.name}</p>
                  <p className="font-mono text-xs mt-1 tabular-nums uppercase">
                    {(selectedFile.size / 1024).toFixed(1)} KB · CLICK OR DROP ANOTHER FILE
                  </p>
                </div>
              ) : (
                <div className="mt-3">
                  <p className="font-extrabold text-base uppercase">
                    DROP CAMS / MFCENTRAL PDF OR CSV HERE
                  </p>
                  <p className="font-mono text-xs mt-1 uppercase">
                    PASSWORD-PROTECTED OR UNLOCKED · MAX 15 MB
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div>
                <label htmlFor="pdf-password" className="block font-mono text-xs uppercase mb-1.5">
                  PDF PASSWORD (OPTIONAL — IN-MEMORY ONLY)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="pdf-password"
                    type="password"
                    value={pdfPassword}
                    onChange={(e) => setPdfPassword(e.target.value)}
                    placeholder="Enter CAS password"
                    autoComplete="off"
                    className="poster-input w-full pl-9 pr-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                {extracting && (
                  <button
                    type="button"
                    onClick={handleCancelExtraction}
                    className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap"
                  >
                    <X className="w-4 h-4" />
                    CANCEL
                  </button>
                )}
                <button
                  type="button"
                  disabled={extracting || extractLocked || !selectedFile}
                  onClick={() => handleExtract()}
                  className="poster-btn-primary inline-flex items-center gap-2 px-6 text-sm uppercase whitespace-nowrap"
                >
                  <ActionButtonContent
                    busy={extracting || extractLocked}
                    idleLabel="EXTRACT STATEMENT"
                    busyLabel="EXTRACTING..."
                    idleIcon={<Sparkles className="w-4 h-4" />}
                  />
                </button>
              </div>
            </div>

            {showExtractProgress && (
              <MultiStepProgressPanel
                title="AI CAS EXTRACTION"
                stages={CAMS_EXTRACTION_STAGES}
                elapsedMs={extractElapsedMs}
                onCancel={handleCancelExtraction}
              />
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <textarea
              id="cas-raw-text"
              aria-label="CAMS statement text"
              rows={8}
              value={statementText}
              onChange={(e) => setStatementText(e.target.value)}
              placeholder="Paste CAMS / MFCentral text or click Load Sample CAS..."
              className="poster-input w-full p-3.5 text-xs font-mono"
            />
            <div className="flex justify-end gap-2">
              {extracting && (
                <button
                  type="button"
                  onClick={handleCancelExtraction}
                  className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap"
                >
                  <X className="w-4 h-4" />
                  CANCEL
                </button>
              )}
              <button
                type="button"
                disabled={extracting || extractLocked || !statementText.trim()}
                onClick={() => handleExtract()}
                className="poster-btn-primary inline-flex items-center gap-2 px-6 text-sm uppercase whitespace-nowrap"
              >
                <ActionButtonContent
                  busy={extracting || extractLocked}
                  idleLabel="EXTRACT STATEMENT"
                  busyLabel="EXTRACTING..."
                  idleIcon={<Sparkles className="w-4 h-4" />}
                />
              </button>
            </div>

            {showExtractProgress && (
              <MultiStepProgressPanel
                title="AI CAS EXTRACTION"
                stages={CAMS_EXTRACTION_STAGES}
                elapsedMs={extractElapsedMs}
                onCancel={handleCancelExtraction}
              />
            )}
          </div>
        )}
      </section>

      {/* BAND 3: PORTFOLIO GOAL-TAGGING (YELLOW ALERT + MINT TABLE) */}
      {portfolios.length > 0 && (
        <>
          <section className="poster-band bg-[var(--yellow)] text-[var(--ink)] space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="poster-section-title">TAG PORTFOLIOS TO GOALS</h2>
                {extractionMeta && (
                  <p className="font-mono text-xs uppercase mt-1 tabular-nums">
                    {portfolios.length} FOLIO(S) · {rows.length} TX · {extractionMeta.pagesExtracted}{' '}
                    PAGE(S)
                    {extractionMeta.statementPeriod
                      ? ` · ${extractionMeta.statementPeriod}`
                      : extractionMeta.dateFrom && extractionMeta.dateTo
                        ? ` · ${formatDateShort(extractionMeta.dateFrom)} TO ${formatDateShort(extractionMeta.dateTo)}`
                        : ''}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setQuickGoalTargetPortfolioKey(null);
                    setShowQuickGoal((v) => !v);
                  }}
                  className="poster-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase whitespace-nowrap"
                >
                  <FolderPlus className="w-4 h-4" />
                  NEW GOAL
                </button>

                <label className="inline-flex items-center gap-2 font-mono text-xs uppercase cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMappings}
                    onChange={(e) => setRememberMappings(e.target.checked)}
                    className="w-4 h-4 accent-[var(--ink)]"
                  />
                  REMEMBER FOLIO RULES
                </label>

                <button
                  type="button"
                  disabled={!canCommitImport}
                  onClick={handleConfirmImport}
                  className="poster-btn-primary inline-flex items-center gap-2 px-5 text-xs sm:text-sm uppercase whitespace-nowrap"
                >
                  {importing || importLocked ? (
                    <ActionButtonContent
                      busy={importing || importLocked}
                      idleLabel={`CONFIRM & IMPORT (${summary.selectedCount} TX)`}
                      busyLabel="IMPORTING..."
                      idleIcon={<FileSpreadsheet className="w-4 h-4" />}
                    />
                  ) : summary.untaggedPortfoliosCount > 0 ? (
                    <>
                      <Tag className="w-4 h-4" />
                      TAG {summary.untaggedPortfoliosCount} FOLIO
                      {summary.untaggedPortfoliosCount > 1 ? 'S' : ''} FIRST
                    </>
                  ) : (
                    <>
                      <FileSpreadsheet className="w-4 h-4" />
                      CONFIRM &amp; IMPORT ({summary.selectedCount} TX)
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Actionable Prompt */}
            <div className="p-3.5 border-2 border-[var(--ink)] bg-[var(--paper)] font-mono text-xs font-medium uppercase">
              {summary.untaggedPortfoliosCount > 0 ? (
                <span className="text-[var(--loss)]">
                  ▼ ACTION REQUIRED: TAG {summary.untaggedPortfoliosCount} ACTIVE PORTFOLIO
                  {summary.untaggedPortfoliosCount > 1 ? 'S' : ''} TO A GOAL BELOW BEFORE IMPORTING.
                </span>
              ) : (
                <span className="text-[var(--gain)]">
                  ▲ ALL ACTIVE PORTFOLIOS TAGGED · READY TO COMMIT TO LEDGER.
                </span>
              )}
            </div>

            {/* Inline Quick-Create Goal Form */}
            {showQuickGoal && (
              <form
                onSubmit={handleCreateQuickGoal}
                className="p-4 border-[3px] border-[var(--ink)] bg-[var(--paper)] space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="font-mono text-xs font-extrabold uppercase">
                    CREATE NEW GOAL &amp; TAG PORTFOLIO
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowQuickGoal(false)}
                    aria-label="Close quick goal form"
                    className="p-1"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    value={newGoalName}
                    onChange={(e) => setNewGoalName(e.target.value)}
                    placeholder="Goal name"
                    className="poster-input px-3 py-1.5 text-xs"
                  />
                  <select
                    value={newGoalType}
                    onChange={(e) => setNewGoalType(e.target.value as GoalType)}
                    className="poster-input px-2.5 py-1.5 text-xs font-mono uppercase"
                  >
                    <option value="RETIREMENT">RETIREMENT</option>
                    <option value="EDUCATION">EDUCATION</option>
                    <option value="HOME">HOME</option>
                    <option value="EMERGENCY">EMERGENCY</option>
                    <option value="INSURANCE">INSURANCE</option>
                    <option value="CUSTOM">CUSTOM</option>
                  </select>
                  <input
                    type="number"
                    min={new Date().getFullYear() + 1}
                    max={2090}
                    value={newGoalTargetYear}
                    onChange={(e) => setNewGoalTargetYear(Number(e.target.value))}
                    placeholder="Target Year"
                    className="poster-input px-3 py-1.5 text-xs font-mono"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={10000}
                      step={50000}
                      value={newGoalTargetNeed}
                      onChange={(e) => setNewGoalTargetNeed(Number(e.target.value))}
                      placeholder="Target ₹"
                      className="poster-input w-full px-3 py-1.5 text-xs font-mono"
                    />
                    <button
                      type="submit"
                      disabled={creatingGoal || !newGoalName.trim()}
                      className="poster-btn-primary px-4 text-xs uppercase whitespace-nowrap shrink-0"
                    >
                      {creatingGoal ? '...' : 'SAVE'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* 5 Summary Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
              <div className="border-t-[3px] border-[var(--ink)] pt-2">
                <p className="font-mono text-[11px] uppercase">MARKET VALUE</p>
                <p className="poster-display text-2xl mt-1 tabular-nums">
                  {formatINR(summary.totalMarketValue, currencyFormat)}
                </p>
              </div>
              <div className="border-t-[3px] border-[var(--ink)] pt-2">
                <p className="font-mono text-[11px] uppercase">COST VALUE</p>
                <p className="poster-display text-2xl mt-1 tabular-nums">
                  {formatINR(summary.totalCostValue, currencyFormat)}
                </p>
              </div>
              <div className="border-t-[3px] border-[var(--ink)] pt-2">
                <p className="font-mono text-[11px] uppercase">INFLOWS ({summary.inflowsCount})</p>
                <p className="poster-display text-2xl mt-1 tabular-nums">
                  {formatINR(summary.inflowsAmount, currencyFormat)}
                </p>
              </div>
              <div className="border-t-[3px] border-[var(--ink)] pt-2">
                <p className="font-mono text-[11px] uppercase">OUTFLOWS ({summary.outflowsCount})</p>
                <p className="poster-display text-2xl mt-1 tabular-nums">
                  {formatINR(summary.outflowsAmount, currencyFormat)}
                </p>
              </div>
              <div className="border-t-[3px] border-[var(--ink)] pt-2">
                <p className="font-mono text-[11px] uppercase">TAGGED FOLIOS</p>
                <p className="poster-display text-2xl mt-1 tabular-nums">
                  {summary.activePortfoliosCount - summary.untaggedPortfoliosCount}/
                  {summary.activePortfoliosCount}
                </p>
              </div>
            </div>
          </section>

          {/* Portfolio-Level Goal Assignment Table on Mint */}
          <section className="poster-band bg-[var(--paper)] text-[var(--ink)] space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="poster-section-title">SIP RECONCILIATION PREVIEW</h3>
              <span className="font-mono text-xs uppercase tabular-nums">
                MATCHED {reconciliation.matchedCount} · UNMATCHED {reconciliation.unmatchedCount} · DUP{' '}
                {reconciliation.duplicateCount}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono text-xs tabular-nums">
              <div className="p-3 border-2 border-[var(--ink)] bg-[var(--paper)]">
                <span className="block text-[10px] uppercase">DETECTED</span>
                <strong className="text-lg">{reconciliation.totalDetected}</strong>
              </div>
              <div className="p-3 border-2 border-[var(--ink)] bg-[var(--mint)]">
                <span className="block text-[10px] uppercase">SIP TXNS</span>
                <strong className="text-lg">{reconciliation.totalSipInvestments}</strong>
                <span className="block text-[10px]">{formatINR(reconciliation.totalSipAmount, currencyFormat)}</span>
              </div>
              <div className="p-3 border-2 border-[var(--ink)] bg-[var(--lilac)]">
                <span className="block text-[10px] uppercase">ADDITIONAL</span>
                <strong className="text-lg">{reconciliation.totalAdditionalInvestments}</strong>
                <span className="block text-[10px]">{formatINR(reconciliation.totalAdditionalAmount, currencyFormat)}</span>
              </div>
              <div className="p-3 border-2 border-[var(--ink)] bg-[var(--lime)]">
                <span className="block text-[10px] uppercase">SIP FULFILLED</span>
                <strong className="text-lg">{formatINR(reconciliation.totalFulfilledSipAmount, currencyFormat)}</strong>
              </div>
              <div className="p-3 border-2 border-[var(--ink)] bg-[var(--yellow)]">
                <span className="block text-[10px] uppercase">OUTSTANDING</span>
                <strong className="text-lg">{formatINR(reconciliation.totalRemainingOutstandingSip, currencyFormat)}</strong>
              </div>
              <div className="p-3 border-2 border-[var(--ink)] bg-[var(--paper)]">
                <span className="block text-[10px] uppercase">MANUAL MAP</span>
                <strong className="text-lg">{reconciliation.needsManualMappingCount}</strong>
                <span className="block text-[10px]">{reconciliation.duplicateCount} DUP SKIP</span>
              </div>
            </div>

            {reconciliation.scheduleSummaries.length > 0 && (
              <div className="overflow-x-auto border-[3px] border-[var(--ink)] bg-[var(--paper)]">
                <table className="w-full text-left border-collapse text-xs font-mono tabular-nums min-w-[680px]">
                  <thead className="bg-[var(--yellow)] border-b-[3px] border-[var(--ink)] uppercase">
                    <tr>
                      <th className="py-2.5 px-3">MONTH · GOAL &amp; FUND</th>
                      <th className="py-2.5 px-3 text-right">PLANNED</th>
                      <th className="py-2.5 px-3 text-right">PRIOR EXEC</th>
                      <th className="py-2.5 px-3 text-right">THIS IMPORT</th>
                      <th className="py-2.5 px-3 text-right">REMAINING</th>
                      <th className="py-2.5 px-3">STATUS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconciliation.scheduleSummaries.map((s) => (
                      <tr key={s.key} className="border-b-2 border-[var(--ink)]">
                        <td className="py-2.5 px-3">
                          <div className="font-sans font-extrabold text-xs sm:text-sm">{s.schemeName}</div>
                          <div className="text-[10px] uppercase">
                            {s.month} · {s.goalName} · {s.matchedRowCount} MATCHED TX(S)
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold">{formatINR(s.plannedAmount, 'FULL')}</td>
                        <td className="py-2.5 px-3 text-right">{formatINR(s.alreadyExecutedAmount, 'FULL')}</td>
                        <td className="py-2.5 px-3 text-right font-extrabold">{formatINR(s.incomingSipAmount, 'FULL')}</td>
                        <td className="py-2.5 px-3 text-right font-extrabold">
                          {s.remainingAmount > 0 ? (
                            <span className="text-[var(--loss)]">{formatINR(s.remainingAmount, 'FULL')}</span>
                          ) : (
                            <span className="text-[var(--gain)]">₹0</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 border border-[var(--ink)] font-extrabold text-[10px] uppercase ${
                              s.status === 'FULFILLED'
                                ? 'bg-[var(--lime)]'
                                : s.status === 'OVER_FULFILLED'
                                  ? 'bg-[var(--mint)]'
                                  : s.status === 'PARTIAL'
                                    ? 'bg-[var(--yellow)]'
                                    : 'bg-[var(--vermilion)]'
                            }`}
                          >
                            {s.status === 'FULFILLED'
                              ? '● FULL SIP'
                              : s.status === 'OVER_FULFILLED'
                                ? '▲ CHANGED / OVER'
                                : s.status === 'PARTIAL'
                                  ? '▲ PARTIAL SIP'
                                  : '▼ MISSED'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
            <h3 className="poster-section-title mb-4">EXTRACTED PORTFOLIOS</h3>

            {/* Mobile Card Layout for Portfolios */}
            <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)]">
              {portfolios.map((p) => {
                const needsGoal = p.selected && p.hasAmount && !p.assignedGoalId;
                return (
                  <div
                    key={p.portfolioKey}
                    className={`py-4 space-y-3 ${needsGoal ? 'bg-[var(--yellow)] px-2' : ''}`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={p.selected}
                        disabled={p.newTransactionsCount === 0}
                        onChange={(e) => togglePortfolioSelection(p.portfolioKey, e.target.checked)}
                        aria-label={`Include ${p.schemeName} folio ${p.folioNumber} mobile`}
                        className="w-5 h-5 mt-0.5 accent-[var(--ink)] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-extrabold text-sm leading-snug">{p.schemeName}</div>
                        <div className="font-mono text-[11px] mt-0.5">
                          {p.fundHouse} · {p.folioNumber}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums pt-2 border-t border-[var(--ink)]/25">
                      <div>
                        <span className="block text-[10px] uppercase">MARKET</span>
                        <strong>{formatINR(p.marketValue, currencyFormat)}</strong>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">COST</span>
                        <span>{formatINR(p.costValue, currencyFormat)}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase">TXNS</span>
                        <button
                          type="button"
                          onClick={() => {
                            setPortfolioFilter(p.portfolioKey);
                            setTxTableExpanded(true);
                          }}
                          className="font-extrabold underline text-left"
                        >
                          {p.inflowsCount}IN/{p.outflowsCount}OUT
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <select
                        aria-label={`Asset type for ${p.schemeName} mobile`}
                        value={p.fundType}
                        onChange={(e) =>
                          updatePortfolioFundType(p.portfolioKey, e.target.value as FundType)
                        }
                        className="col-span-4 poster-input px-2 py-2 font-mono text-xs uppercase"
                      >
                        {(['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'] as FundType[]).map(
                          (ft) => (
                            <option key={ft} value={ft}>
                              {ft}
                            </option>
                          )
                        )}
                      </select>
                      <select
                        aria-label={`Tag goal for ${p.schemeName} mobile`}
                        value={p.assignedGoalId}
                        disabled={!p.selected}
                        onChange={(e) => {
                          if (e.target.value === '__CREATE_NEW__') {
                            setQuickGoalTargetPortfolioKey(p.portfolioKey);
                            setShowQuickGoal(true);
                            return;
                          }
                          assignPortfolioGoal(p.portfolioKey, e.target.value);
                        }}
                        className="col-span-8 poster-input px-2.5 py-2 text-xs font-mono"
                      >
                        <option value="">— SELECT GOAL —</option>
                        {goals.map((g) => (
                          <option key={g._id} value={g._id}>
                            {g.name} ({g.targetYear})
                          </option>
                        ))}
                        <option value="__CREATE_NEW__">+ CREATE NEW GOAL...</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto border-t-[3px] border-[var(--ink)]">
              <table className="w-full text-left border-collapse text-xs min-w-[880px]">
                <thead>
                  <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                    <th className="py-3 pr-2 w-10">INC</th>
                    <th className="py-3 px-3">FOLIO &amp; SCHEME</th>
                    <th className="py-3 px-3">TYPE</th>
                    <th className="py-3 px-3 text-right">MARKET VALUE</th>
                    <th className="py-3 px-3 text-right">COST VALUE</th>
                    <th className="py-3 px-3 text-right">UNITS / NAV</th>
                    <th className="py-3 px-3 text-right">TXNS</th>
                    <th className="py-3 pl-3">TAG TO GOAL</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolios.map((p) => {
                    const needsGoal = p.selected && p.hasAmount && !p.assignedGoalId;
                    return (
                      <tr
                        key={p.portfolioKey}
                        className={`border-b-2 border-[var(--ink)] ${
                          needsGoal ? 'bg-[var(--yellow)]' : ''
                        }`}
                      >
                        <td className="py-3 pr-2">
                          <input
                            type="checkbox"
                            checked={p.selected}
                            disabled={p.newTransactionsCount === 0}
                            onChange={(e) =>
                              togglePortfolioSelection(p.portfolioKey, e.target.checked)
                            }
                            aria-label={`Include ${p.schemeName} folio ${p.folioNumber}`}
                            className="w-4 h-4 accent-[var(--ink)]"
                          />
                        </td>
                        <td className="py-3 px-3 max-w-sm">
                          <div className="font-extrabold text-sm">{p.schemeName}</div>
                          <div className="font-mono text-[11px] mt-0.5 tabular-nums">
                            {p.fundHouse} · {p.folioNumber}
                            {p.isin ? ` · ${p.isin}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <select
                            aria-label={`Asset type for ${p.schemeName}`}
                            value={p.fundType}
                            onChange={(e) =>
                              updatePortfolioFundType(p.portfolioKey, e.target.value as FundType)
                            }
                            className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 font-mono text-xs uppercase"
                          >
                            {(['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'] as FundType[]).map(
                              (ft) => (
                                <option key={ft} value={ft}>
                                  {ft}
                                </option>
                              )
                            )}
                          </select>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-extrabold text-sm">
                            {formatINR(p.marketValue, currencyFormat)}
                          </div>
                          {p.valuationDate && (
                            <div className="text-[11px]">AS OF {p.valuationDate}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatINR(p.costValue, currencyFormat)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div>
                            {p.closingUnits.toLocaleString('en-IN', {
                              minimumFractionDigits: 3,
                              maximumFractionDigits: 3,
                            })}
                          </div>
                          <div className="text-[11px]">NAV ₹{p.latestNav.toFixed(2)}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setPortfolioFilter(p.portfolioKey);
                              setTxTableExpanded(true);
                            }}
                            className="font-extrabold underline"
                          >
                            {p.inflowsCount} IN · {p.outflowsCount} OUT
                          </button>
                          {p.duplicatesCount > 0 && (
                            <div className="text-[11px]">{p.duplicatesCount} DUP</div>
                          )}
                        </td>
                        <td className="py-3 pl-3 min-w-[230px]">
                          <select
                            aria-label={`Tag goal for ${p.schemeName} folio ${p.folioNumber}`}
                            value={p.assignedGoalId}
                            disabled={!p.selected}
                            onChange={(e) => {
                              if (e.target.value === '__CREATE_NEW__') {
                                setQuickGoalTargetPortfolioKey(p.portfolioKey);
                                setShowQuickGoal(true);
                                return;
                              }
                              assignPortfolioGoal(p.portfolioKey, e.target.value);
                            }}
                            className="poster-input w-full px-2.5 py-1.5 text-xs font-mono"
                          >
                            <option value="">— SELECT GOAL —</option>
                            {goals.map((g) => (
                              <option key={g._id} value={g._id}>
                                {g.name} ({g.targetYear})
                              </option>
                            ))}
                            <option value="__CREATE_NEW__">+ CREATE NEW GOAL...</option>
                          </select>
                          <div className="font-mono text-[11px] mt-1 uppercase">
                            {needsGoal ? (
                              <span className="text-[var(--loss)] font-extrabold">
                                ▼ REQUIRED — CHOOSE GOAL
                              </span>
                            ) : p.assignedGoalId ? (
                              <span className="text-[var(--gain)] font-extrabold">▲ TAGGED</span>
                            ) : (
                              <span>EXCLUDED</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* BAND 4: DETAILED TRANSACTIONS TABLE (PAPER) */}
      {rows.length > 0 && (
        <section className="poster-band bg-[var(--paper)] text-[var(--ink)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <button
              type="button"
              onClick={() => setTxTableExpanded((v) => !v)}
              className="flex items-center gap-2 text-left"
            >
              {txTableExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
              <h2 className="poster-section-title">
                TRANSACTIONS ({filteredRows.length} / {rows.length})
              </h2>
            </button>

            <div className="flex items-center gap-2">
              <label htmlFor="portfolio-tx-filter" className="font-mono text-xs uppercase">
                FILTER
              </label>
              <select
                id="portfolio-tx-filter"
                value={portfolioFilter}
                onChange={(e) => {
                  setPortfolioFilter(e.target.value);
                  setTxTableExpanded(true);
                }}
                className="poster-input px-2.5 py-1.5 text-xs font-mono max-w-[260px]"
              >
                <option value="ALL">ALL PORTFOLIOS ({rows.length})</option>
                {portfolios.map((p) => (
                  <option key={p.portfolioKey} value={p.portfolioKey}>
                    {p.schemeName} · {p.folioNumber}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {txTableExpanded && (
            <>
              {/* Mobile Card Layout for Transactions Preview */}
              <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)] max-h-[540px] overflow-y-auto">
                {filteredRows.map((row) => (
                  <div
                    key={row.tempId}
                    className={`py-3.5 space-y-2.5 font-mono text-xs ${
                      row.isDuplicate || row.targetCollection === 'ignore' ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        disabled={row.targetCollection === 'ignore'}
                        onChange={(e) => updateRow(row.tempId, { selected: e.target.checked })}
                        className="w-5 h-5 mt-0.5 accent-[var(--ink)] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[11px] uppercase tabular-nums">{row.date}</span>
                          <strong className="tabular-nums text-sm">
                            {formatINR(row.amount, currencyFormat)}
                          </strong>
                        </div>
                        <div className="font-sans font-extrabold text-sm leading-snug">
                          {row.schemeName}
                        </div>
                        <div className="text-[10px] uppercase">
                          {row.transactionType} · {row.units.toFixed(3)}U @ ₹{row.nav.toFixed(2)} ·{' '}
                          {row.isDuplicate
                            ? 'DUP SKIP'
                            : row.targetCollection === 'ignore'
                              ? 'INFO'
                              : !row.suggestedGoalId
                                ? 'NEEDS GOAL'
                                : 'READY'}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="Route collection mobile"
                        value={row.targetCollection}
                        onChange={(e) => {
                          const targetCollection = e.target.value as
                            | 'investments'
                            | 'redemptions'
                            | 'ignore';
                          updateRow(row.tempId, {
                            targetCollection,
                            selected: targetCollection !== 'ignore' && !row.isDuplicate,
                          });
                        }}
                        className="poster-input px-2 py-1.5 font-mono text-xs"
                      >
                        <option value="investments">→ INVEST</option>
                        <option value="redemptions">→ REDEEM</option>
                        <option value="ignore">SKIP / INFO</option>
                      </select>
                      <select
                        aria-label="Assign goal mobile"
                        value={row.suggestedGoalId}
                        onChange={(e) =>
                          updateRow(row.tempId, { suggestedGoalId: e.target.value })
                        }
                        className="poster-input px-2 py-1.5 font-mono text-xs"
                      >
                        <option value="">— GOAL —</option>
                        {goals.map((g) => (
                          <option key={g._id} value={g._id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto max-h-[540px] border-t-[3px] border-[var(--ink)]">
                <table className="w-full text-left border-collapse text-xs min-w-[900px]">
                <thead className="sticky top-0 z-10 bg-[var(--paper)]">
                  <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                    <th className="py-3 pr-2 w-10">
                      <input
                        type="checkbox"
                        aria-label="Toggle all valid rows"
                        checked={
                          rows.some((r) => !r.isDuplicate && r.targetCollection !== 'ignore') &&
                          rows
                            .filter((r) => !r.isDuplicate && r.targetCollection !== 'ignore')
                            .every((r) => r.selected)
                        }
                        onChange={(e) => toggleAllNonDuplicate(e.target.checked)}
                        className="w-4 h-4 accent-[var(--ink)]"
                      />
                    </th>
                    <th className="py-3 px-3">DATE</th>
                    <th className="py-3 px-3">SCHEME &amp; FOLIO</th>
                    <th className="py-3 px-3">TX TYPE / ROUTE</th>
                    <th className="py-3 px-3">ASSIGNED GOAL</th>
                    <th className="py-3 px-3 text-right">AMOUNT (₹)</th>
                    <th className="py-3 px-3 text-right">UNITS</th>
                    <th className="py-3 px-3 text-right">NAV</th>
                    <th className="py-3 pl-3">STATUS</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => (
                    <tr
                      key={row.tempId}
                      className={`border-b-2 border-[var(--ink)] ${
                        row.isDuplicate || row.targetCollection === 'ignore' ? 'opacity-60' : ''
                      }`}
                    >
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          disabled={row.targetCollection === 'ignore'}
                          onChange={(e) => updateRow(row.tempId, { selected: e.target.checked })}
                          className="w-4 h-4 accent-[var(--ink)]"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                        {row.date}
                      </td>
                      <td className="py-2.5 px-3 max-w-xs">
                        <div className="font-extrabold truncate">{row.schemeName}</div>
                        <div className="font-mono text-[11px] truncate">
                          FOLIO {row.folioNumber}
                          {row.description ? ` · ${row.description}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-extrabold">{row.transactionType}</div>
                        <select
                          aria-label="Route collection"
                          value={row.targetCollection}
                          onChange={(e) => {
                            const targetCollection = e.target.value as
                              | 'investments'
                              | 'redemptions'
                              | 'ignore';
                            updateRow(row.tempId, {
                              targetCollection,
                              selected: targetCollection !== 'ignore' && !row.isDuplicate,
                            });
                          }}
                          className="mt-1 border-2 border-[var(--ink)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[11px]"
                        >
                          <option value="investments">→ INVESTMENTS</option>
                          <option value="redemptions">→ REDEMPTIONS</option>
                          <option value="ignore">SKIP / INFO</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          aria-label="Assign goal"
                          value={row.suggestedGoalId}
                          onChange={(e) =>
                            updateRow(row.tempId, { suggestedGoalId: e.target.value })
                          }
                          className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2 py-1 text-xs font-mono max-w-[170px]"
                        >
                          <option value="">— SELECT GOAL —</option>
                          {goals.map((g) => (
                            <option key={g._id} value={g._id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <input
                          type="number"
                          step="0.01"
                          value={row.amount}
                          onChange={(e) =>
                            updateRow(row.tempId, { amount: Number(e.target.value) || 0 })
                          }
                          className="w-24 text-right border-2 border-[var(--ink)] bg-[var(--paper)] px-1.5 py-1 font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {row.units.toFixed(4)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {row.nav.toFixed(2)}
                      </td>
                      <td className="py-2.5 pl-3 font-mono uppercase whitespace-nowrap font-extrabold">
                        {(() => {
                          const rm = reconciliation.rowMatches[row.tempId];
                          if (row.isDuplicate) return <span>DUP · SKIPPED</span>;
                          if (row.targetCollection === 'ignore') return <span>INFO · SKIPPED</span>;
                          if (!row.suggestedGoalId) {
                            return <span className="text-[var(--loss)]">▼ NEEDS GOAL</span>;
                          }
                          if (!rm) return <span className="text-[var(--gain)]">▲ READY</span>;
                          return (
                            <div className="space-y-0.5">
                              <span
                                className={
                                  rm.reconciliationStatus === 'FULL_SIP' ||
                                  rm.reconciliationStatus === 'OVER_FULFILLED'
                                    ? 'text-[var(--gain)]'
                                    : rm.reconciliationStatus === 'PARTIAL_SIP' ||
                                        rm.reconciliationStatus === 'UNMATCHED_SIP'
                                      ? 'text-[var(--loss)]'
                                      : 'text-[var(--ink)]'
                                }
                              >
                                {rm.reconciliationStatus === 'FULL_SIP'
                                  ? '● FULL SIP'
                                  : rm.reconciliationStatus === 'PARTIAL_SIP'
                                    ? '▲ PARTIAL SIP'
                                    : rm.reconciliationStatus === 'OVER_FULFILLED'
                                      ? '▲ OVER / CHANGED'
                                      : rm.reconciliationStatus === 'ADDITIONAL_INVESTMENT'
                                        ? '+ ADDITIONAL'
                                        : rm.reconciliationStatus === 'UNMATCHED_SIP'
                                          ? '○ UNMATCHED SIP'
                                          : rm.reconciliationStatus}
                              </span>
                              {rm.matchedSipScheduleName && (
                                <span className="block text-[9px] font-normal text-[var(--ink)]/75 truncate max-w-[160px]">
                                  → {rm.matchedSipScheduleName}
                                </span>
                              )}
                              {row.externalRef && (
                                <span className="block text-[9px] font-normal text-[var(--ink)]/65">
                                  REF {row.externalRef}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
      )}

      {/* Empty State Info Band on Mint */}
      {portfolios.length === 0 && rows.length === 0 && !extracting && (
        <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
          <h2 className="poster-section-title mb-4">HOW EXTRACTION WORKS</h2>
          <ol className="grid grid-cols-1 md:grid-cols-3 gap-6 border-t-[3px] border-[var(--ink)] pt-4">
            <li className="space-y-1">
              <span className="poster-display text-3xl block">01</span>
              <p className="font-extrabold uppercase text-sm">DECRYPT IN MEMORY</p>
              <p className="font-mono text-xs">
                PASSWORD-PROTECTED DIGITAL &amp; FLATTENED CAS PDFS ARE PARSED ACROSS MULTI-PAGE
                SCHEME CONTINUATIONS.
              </p>
            </li>
            <li className="space-y-1">
              <span className="poster-display text-3xl block">02</span>
              <p className="font-extrabold uppercase text-sm">TAG EACH FOLIO TO A GOAL</p>
              <p className="font-mono text-xs">
                EVERY FOLIO WITH AN ACTIVE BALANCE PROMPTS FOR GOAL TAGGING AND SYNCS CLOSING NAV
                VALUATIONS.
              </p>
            </li>
            <li className="space-y-1">
              <span className="poster-display text-3xl block">03</span>
              <p className="font-extrabold uppercase text-sm">ATOMIC DEDUPED IMPORT</p>
              <p className="font-mono text-xs">
                APPROVED ROWS ARE DEDUPLICATED AGAINST YOUR LEDGER AND SAVED ACROSS INVESTMENTS,
                REDEMPTIONS, AND FOLIO RULES.
              </p>
            </li>
          </ol>
        </section>
      )}
    </div>
  );
}
