import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Loader2,
  Lock,
  Sparkles,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  CamsExtractionResponse,
  CurrencyFormat,
  ExtractedCamsPortfolio,
  ExtractedCamsRow,
  FundType,
  GoalDoc,
  GoalType,
} from '../../shared/types.ts';
import { api } from '../api.ts';

interface CamsImportViewProps {
  goals: GoalDoc[];
  currencyFormat: CurrencyFormat;
  preferredModel: string;
  onImportComplete: () => Promise<void>;
}

export function CamsImportView({
  goals,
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
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<{
    investmentsInserted: number;
    redemptionsInserted: number;
    mappingsUpdated: number;
    importBatchId: string;
  } | null>(null);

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

  // Quick-create Goal inline drawer state (for tagging a newly discovered portfolio)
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

  const handleLoadSample = async () => {
    setError(null);
    try {
      const { sampleText } = await api.getCamsSample();
      setInputMode('text');
      setStatementText(sampleText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sample statement');
    }
  };

  const handleExtract = async () => {
    setError(null);
    setImportSuccess(null);
    setExtracting(true);
    try {
      let result: CamsExtractionResponse;
      if (inputMode === 'pdf') {
        if (!selectedFile) {
          throw new Error('Select a CAMS / KFintech / MFCentral PDF statement first.');
        }
        const formData = new FormData();
        formData.append('file', selectedFile);
        if (pdfPassword.trim()) formData.append('password', pdfPassword.trim());
        formData.append('model', model);
        result = await api.extractCamsPdf(formData);
        // Clear password immediately from memory after decryption
        setPdfPassword('');
      } else {
        if (!statementText.trim()) {
          throw new Error('Paste CAMS statement text or load the sample CAS statement.');
        }
        result = await api.extractCamsText(statementText, model);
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
      setError(err instanceof Error ? err.message : 'Extraction failed');
    } finally {
      setExtracting(false);
    }
  };

  // Assigning a Goal to a portfolio immediately tags every transaction belonging to that Folio + Scheme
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

  const filteredRows = useMemo(() => {
    if (portfolioFilter === 'ALL') return rows;
    return rows.filter((r) => r.portfolioKey === portfolioFilter);
  }, [rows, portfolioFilter]);

  const canCommitImport =
    !importing &&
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

    setError(null);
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
        rows: approved.map((r) => ({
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
        })),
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
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#14532D] dark:text-emerald-400">
            Statement Ingestion
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Import CAMS / MFCentral Statement
          </h1>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
            Upload password-protected or unlocked CAS PDFs, review every extracted portfolio balance, tag each folio to its target Goal, and commit transactions atomically.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleLoadSample}
            className="min-h-[42px] px-4 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
          >
            Load Sample CAS Statement
          </button>
        </div>
      </div>

      {importSuccess && (
        <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-[#14532D] dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-medium text-emerald-900 dark:text-emerald-200">
              Atomic import completed successfully
            </p>
            <p className="text-emerald-800 dark:text-emerald-300/90 mt-0.5 tabular-nums">
              Inserted {importSuccess.investmentsInserted} investment rows and{' '}
              {importSuccess.redemptionsInserted} redemption rows · Updated{' '}
              {importSuccess.mappingsUpdated} folio-to-goal mappings and closing NAV valuations.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <p className="text-sm text-rose-800 dark:text-rose-200">{error}</p>
        </div>
      )}

      {/* Step 1: Upload / Input Container */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-stone-200/80 dark:border-stone-800">
          <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setInputMode('pdf')}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'pdf'
                  ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              Upload CAS PDF
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'text'
                  ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              Paste Statement Text
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <label
              htmlFor="cams-model"
              className="text-slate-600 dark:text-slate-400 whitespace-nowrap"
            >
              Extraction Model
            </label>
            <select
              id="cams-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="gemini-4-hydrogen">Gemini Flash (Recommended)</option>
              <option value="gemini-3.5-flash-lite">Gemini Flash Lite (Fastest)</option>
            </select>
          </div>
        </div>

        <div className="pt-5 space-y-4">
          {inputMode === 'pdf' ? (
            <>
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
                className={`cursor-pointer rounded-xl border border-dashed p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/20'
                    : 'border-slate-300 dark:border-slate-700 hover:border-teal-600/70 bg-slate-50/60 dark:bg-slate-950/40'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setSelectedFile(file);
                  }}
                />
                <Upload className="w-7 h-7 mx-auto text-slate-400 dark:text-slate-500" />
                {selectedFile ? (
                  <div className="mt-3">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      {(selectedFile.size / 1024).toFixed(1)} KB · Click or drop another PDF to replace
                    </p>
                  </div>
                ) : (
                  <div className="mt-3">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Drop your CAMS, KFintech, or MFCentral CAS PDF here
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Supports password-protected digital PDFs & printed/flattened PDFs up to 15 MB · Decrypted strictly in RAM
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                <div>
                  <label
                    htmlFor="pdf-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    PDF Password (Optional — leave blank if PDF is unlocked)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="pdf-password"
                      type="password"
                      value={pdfPassword}
                      onChange={(e) => setPdfPassword(e.target.value)}
                      placeholder="Enter CAS password if protected"
                      autoComplete="off"
                      className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={extracting || !selectedFile}
                    onClick={handleExtract}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    {extracting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Decrypting & Extracting...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        Extract Portfolios & Transactions
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="cas-raw-text"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  CAMS / MFCentral Statement Text
                </label>
                <textarea
                  id="cas-raw-text"
                  rows={9}
                  value={statementText}
                  onChange={(e) => setStatementText(e.target.value)}
                  placeholder="Paste raw text from your CAMS / MFCentral Consolidated Account Statement, or click 'Load Sample CAS Statement' above..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={extracting || !statementText.trim()}
                  onClick={handleExtract}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {extracting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Parsing Statement...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      Extract Portfolios & Transactions
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Step 2: Explicit Portfolio-to-Goal Tagging */}
      {portfolios.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-6 border-b border-slate-200 dark:border-slate-800 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Tag Extracted Portfolios to Goals
                  </h2>
                </div>
                {extractionMeta && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    {portfolios.length} folio portfolio(s) · {rows.length} financial transaction(s) ·{' '}
                    {extractionMeta.pagesExtracted} page(s)
                    {extractionMeta.statementPeriod
                      ? ` · Period: ${extractionMeta.statementPeriod}`
                      : extractionMeta.dateFrom && extractionMeta.dateTo
                        ? ` · Range: ${formatDateShort(extractionMeta.dateFrom)} to ${formatDateShort(extractionMeta.dateTo)}`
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  New Goal
                </button>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMappings}
                    onChange={(e) => setRememberMappings(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  Remember Folio → Goal mappings
                </label>

                <button
                  type="button"
                  disabled={!canCommitImport}
                  onClick={handleConfirmImport}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {importing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Importing...
                    </>
                  ) : summary.untaggedPortfoliosCount > 0 ? (
                    <>
                      <Tag className="w-3.5 h-3.5" />
                      Tag {summary.untaggedPortfoliosCount} Portfolio
                      {summary.untaggedPortfoliosCount > 1 ? 's' : ''} to Import
                    </>
                  ) : (
                    <>
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Confirm & Import ({summary.selectedCount} tx)
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Actionable Prompt Banner when portfolios with amounts need goal tagging */}
            {summary.untaggedPortfoliosCount > 0 ? (
              <div className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">
                      Action required: {summary.untaggedPortfoliosCount} extracted portfolio
                      {summary.untaggedPortfoliosCount > 1 ? 's have' : ' has'} an active balance.
                    </span>{' '}
                    Select which Goal each folio should be tagged to below — assigning a Goal on a portfolio automatically tags all of its historical SIPs, purchases, and redemptions.
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                All selected portfolios with balances are tagged to a Goal and ready to commit.
              </div>
            )}

            {/* Inline Quick-Create Goal Form */}
            {showQuickGoal && (
              <form
                onSubmit={handleCreateQuickGoal}
                className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/70 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Create New Goal & Tag Portfolio
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowQuickGoal(false)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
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
                    placeholder="Goal name (e.g., Retirement, Home)"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <select
                    value={newGoalType}
                    onChange={(e) => setNewGoalType(e.target.value as GoalType)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="RETIREMENT">Retirement</option>
                    <option value="EDUCATION">Education</option>
                    <option value="HOME">Home</option>
                    <option value="EMERGENCY">Emergency</option>
                    <option value="INSURANCE">Insurance</option>
                    <option value="CUSTOM">Custom Goal</option>
                  </select>
                  <input
                    type="number"
                    min={new Date().getFullYear() + 1}
                    max={2090}
                    value={newGoalTargetYear}
                    onChange={(e) => setNewGoalTargetYear(Number(e.target.value))}
                    placeholder="Target Year"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={10000}
                      step={50000}
                      value={newGoalTargetNeed}
                      onChange={(e) => setNewGoalTargetNeed(Number(e.target.value))}
                      placeholder="Target Corpus (₹)"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={creatingGoal || !newGoalName.trim()}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white whitespace-nowrap shrink-0"
                    >
                      {creatingGoal ? 'Saving...' : 'Save Goal'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Portfolio Financial Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-1">
              <div className="py-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Extracted Market Value</p>
                <p className="mt-1 text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatINR(summary.totalMarketValue, currencyFormat)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {portfolios.length} folio portfolio(s)
                </p>
              </div>
              <div className="py-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Total Cost Value</p>
                <p className="mt-1 text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatINR(summary.totalCostValue, currencyFormat)}
                </p>
                <p className="text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {summary.totalUnrealizedGain >= 0 ? '+' : ''}
                  {formatINR(summary.totalUnrealizedGain, currencyFormat)} gain
                </p>
              </div>
              <div className="py-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Selected Inflows</p>
                <p className="mt-1 text-base font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatINR(summary.inflowsAmount, currencyFormat)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {summary.inflowsCount} SIP / Purchase
                </p>
              </div>
              <div className="py-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Selected Outflows</p>
                <p className="mt-1 text-base font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  {formatINR(summary.outflowsAmount, currencyFormat)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {summary.outflowsCount} Redemption / Rev.
                </p>
              </div>
              <div className="py-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Goal Tagging Status</p>
                <p
                  className={`mt-1 text-base font-mono font-semibold tabular-nums ${
                    summary.untaggedPortfoliosCount > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-teal-700 dark:text-teal-400'
                  }`}
                >
                  {summary.activePortfoliosCount - summary.untaggedPortfoliosCount} /{' '}
                  {summary.activePortfoliosCount} Tagged
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {summary.duplicatesCount} dup · {summary.ignoredCount} info skipped
                </p>
              </div>
            </div>
          </div>

          {/* Portfolio-Level Goal Assignment Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-3 w-10">Include</th>
                  <th className="py-2.5 px-3 font-medium">Folio & Mutual Fund Scheme</th>
                  <th className="py-2.5 px-3 font-medium">Asset Type</th>
                  <th className="py-2.5 px-3 font-medium text-right">Market Value</th>
                  <th className="py-2.5 px-3 font-medium text-right">Cost Value</th>
                  <th className="py-2.5 px-3 font-medium text-right">Closing Units / NAV</th>
                  <th className="py-2.5 px-3 font-medium text-right">Transactions</th>
                  <th className="py-2.5 px-3 font-medium">Tag to Goal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {portfolios.map((p) => {
                  const needsGoal = p.selected && p.hasAmount && !p.assignedGoalId;
                  return (
                    <tr
                      key={p.portfolioKey}
                      className={
                        !p.selected
                          ? 'bg-slate-50/70 dark:bg-slate-950/40 text-slate-500'
                          : needsGoal
                            ? 'bg-amber-50/35 dark:bg-amber-950/15'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }
                    >
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          checked={p.selected}
                          disabled={p.newTransactionsCount === 0}
                          onChange={(e) =>
                            togglePortfolioSelection(p.portfolioKey, e.target.checked)
                          }
                          aria-label={`Include ${p.schemeName} folio ${p.folioNumber}`}
                          className="rounded border-slate-300 text-teal-700"
                        />
                      </td>
                      <td className="py-3 px-3 max-w-sm">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {p.schemeName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {p.fundHouse} · Folio <span className="font-mono">{p.folioNumber}</span>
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
                          className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          {(['EQUITY', 'DEBT', 'LIQUID', 'FD', 'EPF', 'PPF'] as FundType[]).map(
                            (ft) => (
                              <option key={ft} value={ft}>
                                {ft}
                              </option>
                            )
                          )}
                        </select>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatINR(p.marketValue, currencyFormat)}
                        </div>
                        {p.valuationDate && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            as of {p.valuationDate}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatINR(p.costValue, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-900 dark:text-slate-100">
                          {p.closingUnits.toLocaleString('en-IN', {
                            minimumFractionDigits: 3,
                            maximumFractionDigits: 3,
                          })}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          NAV ₹{p.latestNav.toFixed(2)}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                        <button
                          type="button"
                          onClick={() => {
                            setPortfolioFilter(p.portfolioKey);
                            setTxTableExpanded(true);
                          }}
                          className="text-teal-700 dark:text-teal-400 hover:underline font-medium"
                        >
                          {p.inflowsCount} in · {p.outflowsCount} out
                        </button>
                        {p.duplicatesCount > 0 && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400">
                            {p.duplicatesCount} already in ledger
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 min-w-[230px]">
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
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600 ${
                            needsGoal
                              ? 'border-amber-500 dark:border-amber-500 bg-white dark:bg-slate-950 text-amber-900 dark:text-amber-200 font-medium'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <option value="">— Select Goal to tag —</option>
                          {goals.map((g) => (
                            <option key={g._id} value={g._id}>
                              {g.name} ({g.targetYear})
                            </option>
                          ))}
                          <option value="__CREATE_NEW__">+ Create new Goal...</option>
                        </select>
                        <div className="text-[11px] mt-1">
                          {needsGoal ? (
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              Required — choose which Goal owns this folio
                            </span>
                          ) : p.assignedGoalId ? (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              {p.mappingSource === 'FOLIO_MAP' ? 'Tagged to Goal' : 'Ready'}
                            </span>
                          ) : (
                            <span className="text-slate-400">Excluded from import</span>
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
      )}

      {/* Step 3: Detailed Transaction Ledger Verification */}
      {rows.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setTxTableExpanded((v) => !v)}
              className="flex items-center gap-2 text-left"
            >
              {txTableExpanded ? (
                <ChevronUp className="w-4 h-4 text-slate-500" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Transaction-Level Ledger Preview ({filteredRows.length} of {rows.length} rows)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Inspect individual SIPs, purchases, redemptions, reversals, and duplicate detection before importing.
                </p>
              </div>
            </button>

            <div className="flex items-center gap-2">
              <label
                htmlFor="portfolio-tx-filter"
                className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                Filter Portfolio:
              </label>
              <select
                id="portfolio-tx-filter"
                value={portfolioFilter}
                onChange={(e) => {
                  setPortfolioFilter(e.target.value);
                  setTxTableExpanded(true);
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 max-w-[260px]"
              >
                <option value="ALL">All Portfolios ({rows.length} rows)</option>
                {portfolios.map((p) => (
                  <option key={p.portfolioKey} value={p.portfolioKey}>
                    {p.schemeName} · Folio {p.folioNumber}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {txTableExpanded && (
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3 w-10">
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
                        className="rounded border-slate-300 text-teal-700"
                      />
                    </th>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Scheme & Folio</th>
                    <th className="py-2.5 px-3 font-medium">Tx Type / Route</th>
                    <th className="py-2.5 px-3 font-medium">Assigned Goal</th>
                    <th className="py-2.5 px-3 font-medium text-right">Amount (₹)</th>
                    <th className="py-2.5 px-3 font-medium text-right">Units</th>
                    <th className="py-2.5 px-3 font-medium text-right">NAV</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredRows.map((row) => (
                    <tr
                      key={row.tempId}
                      className={`${
                        row.isDuplicate || row.targetCollection === 'ignore'
                          ? 'bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-500'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          disabled={row.targetCollection === 'ignore'}
                          onChange={(e) => updateRow(row.tempId, { selected: e.target.checked })}
                          className="rounded border-slate-300 text-teal-700"
                        />
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {row.date}
                      </td>
                      <td className="py-2 px-3 max-w-xs">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {row.schemeName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Folio {row.folioNumber}
                          {row.description ? ` · ${row.description}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {row.transactionType}
                        </div>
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
                          className="mt-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-700 dark:text-slate-300"
                        >
                          <option value="investments">→ investments</option>
                          <option value="redemptions">→ redemptions</option>
                          <option value="ignore">Skip / Info</option>
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          aria-label="Assign goal"
                          value={row.suggestedGoalId}
                          onChange={(e) =>
                            updateRow(row.tempId, { suggestedGoalId: e.target.value })
                          }
                          className={`rounded border px-2 py-1 text-xs max-w-[170px] ${
                            row.selected && !row.suggestedGoalId
                              ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <option value="">— Select Goal —</option>
                          {goals.map((g) => (
                            <option key={g._id} value={g._id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        <input
                          type="number"
                          step="0.01"
                          value={row.amount}
                          onChange={(e) =>
                            updateRow(row.tempId, { amount: Number(e.target.value) || 0 })
                          }
                          className="w-24 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {row.units.toFixed(4)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {row.nav.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {row.isDuplicate ? (
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            Duplicate · Skipped
                          </span>
                        ) : row.targetCollection === 'ignore' ? (
                          <span className="text-slate-500 dark:text-slate-400">
                            Info · Excluded
                          </span>
                        ) : !row.suggestedGoalId ? (
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            Needs Goal
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            Ready
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {portfolios.length === 0 && rows.length === 0 && !extracting && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex items-start gap-4">
          <FileText className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
          <div className="text-sm text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-medium text-slate-900 dark:text-slate-100">
              How CAMS AI Extraction protects your ledger
            </p>
            <p>
              1. Password-protected digital CAS PDFs and flattened/printed PDFs are parsed cleanly in memory across multi-page scheme continuations.
              2. Every extracted folio with an active balance asks you which Goal to tag before importing, automatically syncing closing NAV valuations.
              3. Approved rows are deduplicated against your ledger and committed atomically across investments, redemptions, holdings, and folio rules.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
