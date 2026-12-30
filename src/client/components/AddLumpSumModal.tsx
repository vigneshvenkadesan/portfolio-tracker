'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import {
  aggregateGoalAnnualInflows,
  applySipModificationToGoal,
  calculateGoalProjection,
  getEffectiveGoalCoverage,
  solveRequiredMonthlySipFromCurrentCorpus,
} from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  ComputedHolding,
  CurrencyFormat,
  FundType,
  GoalDoc,
  GoalHealthSummary,
  InvestmentDoc,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { ActionButtonContent, useSubmitLock } from '../loadingUX.tsx';

interface AddLumpSumModalProps {
  open: boolean;
  initialGoalId: string | null;
  goals: GoalDoc[];
  goalSummaries?: GoalHealthSummary[];
  investments?: InvestmentDoc[];
  existingHoldings: ComputedHolding[];
  currencyFormat: CurrencyFormat;
  onClose: () => void;
  onImported: () => Promise<void>;
}

const EQUITY_SUBCATEGORIES = ['Index', 'Flexi Cap', 'Large Cap', 'Mid Cap', 'ELSS', 'Equity Mutual Fund'];
const DEBT_SUBCATEGORIES = [
  'Arbitrage',
  'Liquid',
  'Money Market',
  'Short Duration',
  'Gilt / Corporate Bond',
  'PPF',
  'EPF',
  'FD',
  'RD',
  'Debt Mutual Fund',
];

interface DebtSpecialPreset {
  label: string;
  fundType: FundType;
  defaultFundName: string;
  defaultAmc: string;
  defaultFolio: string;
  defaultDescription: string;
  matcher: RegExp;
}

const DEBT_SPECIAL_PRESETS: Record<string, DebtSpecialPreset> = {
  PPF: {
    label: 'PPF (Public Provident Fund)',
    fundType: 'PPF',
    defaultFundName: 'Public Provident Fund (PPF)',
    defaultAmc: 'Government of India (PPF)',
    defaultFolio: 'PPF',
    defaultDescription: 'Lump Sum PPF Contribution',
    matcher: /\bppf\b|public provident fund/i,
  },
  EPF: {
    label: 'EPF (Employee Provident Fund)',
    fundType: 'EPF',
    defaultFundName: 'Employee Provident Fund (EPF)',
    defaultAmc: 'EPFO (EPF)',
    defaultFolio: 'EPF',
    defaultDescription: 'Lump Sum EPF Contribution',
    matcher: /\bepf\b|employee(?:s'|s)? provident fund/i,
  },
  FD: {
    label: 'FD (Fixed Deposit)',
    fundType: 'FD',
    defaultFundName: 'Fixed Deposit (FD)',
    defaultAmc: 'Bank Fixed Deposit (FD)',
    defaultFolio: 'FD',
    defaultDescription: 'Lump Sum Fixed Deposit (FD)',
    matcher: /\bfd\b|fixed deposit/i,
  },
  RD: {
    label: 'RD (Recurring Deposit)',
    fundType: 'RD',
    defaultFundName: 'Recurring Deposit (RD)',
    defaultAmc: 'Bank / Post Office (RD)',
    defaultFolio: 'RD',
    defaultDescription: 'Recurring Deposit (RD) Contribution',
    matcher: /\brd\b|recurring deposit/i,
  },
};

const DEBT_PRESET_DEFAULT_NAMES = new Set(
  Object.values(DEBT_SPECIAL_PRESETS).map((p) => p.defaultFundName)
);

function findDebtPresetKeyByText(text: string): string | null {
  for (const [key, preset] of Object.entries(DEBT_SPECIAL_PRESETS)) {
    if (preset.matcher.test(text)) return key;
  }
  return null;
}

function inferAmcName(fundName: string, subCategory?: string): string {
  const byCategory = subCategory ? DEBT_SPECIAL_PRESETS[subCategory] : undefined;
  if (byCategory) return byCategory.defaultAmc;
  const matchedKey = findDebtPresetKeyByText(fundName);
  if (matchedKey) return DEBT_SPECIAL_PRESETS[matchedKey].defaultAmc;
  const firstWord = fundName.trim().split(/\s+/)[0] || 'Direct';
  return /mutual|amc|fund/i.test(firstWord) ? firstWord : `${firstWord} Mutual Fund`;
}

export function AddLumpSumModal({
  open,
  initialGoalId,
  goals,
  goalSummaries = [],
  investments = [],
  existingHoldings,
  currencyFormat,
  onClose,
  onImported,
}: AddLumpSumModalProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [goalId, setGoalId] = useState(initialGoalId || goals[0]?._id || '');
  const [assetCategory, setAssetCategory] = useState<'EQUITY' | 'DEBT'>('EQUITY');
  const [subCategory, setSubCategory] = useState('Equity Mutual Fund');
  const [fundName, setFundName] = useState('');
  const [fundHouse, setFundHouse] = useState('');
  const [folioNumber, setFolioNumber] = useState('');
  const [date, setDate] = useState(todayIso);
  const [amount, setAmount] = useState('');
  const [purchaseNav, setPurchaseNav] = useState('');
  const [gainLoss, setGainLoss] = useState('');
  const [currentValue, setCurrentValue] = useState('');
  const [notes, setNotes] = useState('');
  const [customizeSip, setCustomizeSip] = useState(false);
  const [customMonthlySip, setCustomMonthlySip] = useState('');
  const [saving, setSaving] = useState(false);
  const { isLocked: submitLocked, runLocked: runSaveLocked } = useSubmitLock();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const initGoalId = initialGoalId || goals[0]?._id || '';
    const initGoal = goals.find((g) => g._id === initGoalId);
    setGoalId(initGoalId);
    setAssetCategory('EQUITY');
    setSubCategory('Equity Mutual Fund');
    setFundName('');
    setFundHouse('');
    setFolioNumber('');
    setDate(todayIso);
    setAmount('');
    setPurchaseNav('');
    setGainLoss('');
    setCurrentValue('');
    setNotes('');
    setCustomizeSip(false);
    setCustomMonthlySip(
      initGoal
        ? String(initGoal.sipControl?.currentMonthlySip ?? initGoal.initialMonthlySip ?? 0)
        : ''
    );
    setError(null);
  }, [open, initialGoalId, goals, todayIso]);

  const goalHoldings = useMemo(
    () =>
      existingHoldings.filter(
        (h) => h.goalId === goalId && h.status === 'ACTIVE'
      ),
    [existingHoldings, goalId]
  );

  const matchedExisting = useMemo(() => {
    const q = fundName.trim().toLowerCase();
    if (!q) return null;
    const fQuery = folioNumber.trim().toLowerCase();
    return (
      goalHoldings.find(
        (h) =>
          h.schemeName.toLowerCase() === q &&
          (!fQuery || h.folioNumber.toLowerCase() === fQuery)
      ) ?? null
    );
  }, [goalHoldings, fundName, folioNumber]);

  const handleSelectFundName = (value: string) => {
    setFundName(value);
    const match = goalHoldings.find(
      (h) => h.schemeName.toLowerCase() === value.trim().toLowerCase()
    );
    if (match) {
      const cls: 'EQUITY' | 'DEBT' = match.assetClass === 'DEBT' ? 'DEBT' : 'EQUITY';
      const presetKey =
        (match.fundType in DEBT_SPECIAL_PRESETS ? match.fundType : null) ??
        findDebtPresetKeyByText(match.category || match.schemeName);
      setAssetCategory(cls);
      setSubCategory(
        presetKey ??
          (match.category || (cls === 'EQUITY' ? 'Equity Mutual Fund' : 'Debt Mutual Fund'))
      );
      setFundHouse(match.fundHouse);
      setFolioNumber(match.folioNumber);
      if (match.currentNav > 0 && !purchaseNav) {
        setPurchaseNav(String(match.currentNav));
      }
    } else {
      const matchedPresetKey = findDebtPresetKeyByText(value);
      if (matchedPresetKey) {
        setAssetCategory('DEBT');
        setSubCategory(matchedPresetKey);
      }
    }
  };

  const handleCategorySwitch = (next: 'EQUITY' | 'DEBT') => {
    setAssetCategory(next);
    if (
      (next === 'DEBT' && EQUITY_SUBCATEGORIES.includes(subCategory)) ||
      (next === 'EQUITY' && DEBT_SUBCATEGORIES.includes(subCategory)) ||
      !subCategory.trim()
    ) {
      setSubCategory(next === 'EQUITY' ? 'Equity Mutual Fund' : 'Debt Mutual Fund');
    }
    if (next === 'EQUITY' && DEBT_PRESET_DEFAULT_NAMES.has(fundName.trim())) {
      setFundName('');
    }
  };

  const handleSubCategoryChange = (nextSubCat: string) => {
    setSubCategory(nextSubCat);
    const nextPreset = DEBT_SPECIAL_PRESETS[nextSubCat];
    const trimmed = fundName.trim();
    if (nextPreset && (!trimmed || DEBT_PRESET_DEFAULT_NAMES.has(trimmed))) {
      setFundName(nextPreset.defaultFundName);
    } else if (!nextPreset && DEBT_PRESET_DEFAULT_NAMES.has(trimmed)) {
      setFundName('');
    }
  };

  const selectedGoal = useMemo(
    () => goals.find((g) => g._id === goalId) ?? null,
    [goals, goalId]
  );

  const selectedGoalSummary = useMemo(
    () => goalSummaries.find((s) => s.goalId === goalId),
    [goalSummaries, goalId]
  );

  const numAmount = Math.max(0, Number(amount) || 0);
  const numPurchaseNav = Number(purchaseNav) > 0 ? Number(purchaseNav) : 0;
  const numCurrentVal = Number(currentValue) > 0 ? Number(currentValue) : 0;

  const sipPreview = useMemo(() => {
    if (!open || !selectedGoal) return null;

    const hasLiveHoldings = (selectedGoalSummary?.currentValue ?? 0) > 0;
    const baseEq = hasLiveHoldings
      ? selectedGoalSummary!.equityValue
      : selectedGoal.startingEquityCorpus ??
        Math.round((selectedGoal.startingCorpus ?? 0) * 0.6);
    const baseDt = hasLiveHoldings
      ? selectedGoalSummary!.debtValue
      : selectedGoal.startingDebtCorpus ??
        Math.max(0, (selectedGoal.startingCorpus ?? 0) - baseEq);

    const lumpMarketVal = numCurrentVal > 0 ? numCurrentVal : numAmount;
    const nextEq = baseEq + (assetCategory === 'EQUITY' ? lumpMarketVal : 0);
    const nextDt = baseDt + (assetCategory === 'DEBT' ? lumpMarketVal : 0);

    const baseInflows = aggregateGoalAnnualInflows(selectedGoal, investments, selectedGoal._id);
    const lumpYear = Number(date.slice(0, 4)) || new Date().getFullYear();
    const nextInflows = {
      ...baseInflows,
      [lumpYear]: (baseInflows[lumpYear] ?? 0) + numAmount,
    };

    const solved = solveRequiredMonthlySipFromCurrentCorpus({
      goal: selectedGoal,
      actualAnnualInflowsByYear: nextInflows,
      actualEquityValue: nextEq,
      actualDebtValue: nextDt,
      effectiveDate: date || todayIso,
    });

    const baselineEff = getEffectiveGoalCoverage(solved.projectedWithCurrentSip);

    const parsedCustomSip =
      customMonthlySip === ''
        ? solved.currentPlannedMonthlySip
        : Math.max(0, Math.round(Number(customMonthlySip) || 0));

    let customProj = solved.projectedWithCurrentSip;
    if (customizeSip) {
      const trialGoal = applySipModificationToGoal(selectedGoal, {
        action: 'MODIFY',
        newMonthlySip: parsedCustomSip,
        effectiveDate: solved.effectiveDate,
        applyForwardYears: true,
      });
      customProj = calculateGoalProjection({
        goal: trialGoal,
        actualAnnualInflowsByYear: nextInflows,
        actualEquityValue: nextEq,
        actualDebtValue: nextDt,
      });
    }
    const customEff = getEffectiveGoalCoverage(customProj);

    const effYear = Number(solved.effectiveDate.slice(0, 4)) || new Date().getFullYear();
    const activeRow =
      customProj.rows.find((r) => r.year === effYear) ??
      customProj.rows.find((r) => r.year >= effYear) ??
      customProj.rows[0];
    const eqPct = activeRow?.targetEquityPercent ?? 0;
    const eqSip = Math.round((parsedCustomSip * eqPct) / 100);
    const dtSip = Math.max(0, parsedCustomSip - eqSip);

    return {
      constantTargetCorpus: baselineEff.targetCorpus,
      currentPortfolioValue: baseEq + baseDt,
      newPortfolioValue: nextEq + nextDt,
      currentPlannedMonthlySip: solved.currentPlannedMonthlySip,
      recommendedMonthlySip: solved.recommendedMonthlySip,
      effectiveDate: solved.effectiveDate,
      baselineCoveragePercent: baselineEff.coveragePercent,
      parsedCustomSip,
      customCoveragePercent: customEff.coveragePercent,
      customSurplusOrShortfall: customEff.surplusOrShortfall,
      customDepletionYear: customProj.depletionYear,
      eqPct,
      dtPct: 100 - eqPct,
      eqSip,
      dtSip,
    };
  }, [
    open,
    selectedGoal,
    selectedGoalSummary,
    investments,
    numAmount,
    numCurrentVal,
    assetCategory,
    date,
    todayIso,
    customizeSip,
    customMonthlySip,
  ]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedFund = fundName.trim();
    if (!goalId) {
      setError('Select a financial goal.');
      return;
    }
    if (!trimmedFund) {
      setError('Enter the fund / scheme name.');
      return;
    }
    if (!date) {
      setError('Select the lump sum investment date.');
      return;
    }
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Enter a valid lump sum amount greater than ₹0.');
      return;
    }

    const activeDebtPreset =
      assetCategory === 'DEBT' ? DEBT_SPECIAL_PRESETS[subCategory] : undefined;
    const resolvedFundType: FundType = activeDebtPreset?.fundType ?? assetCategory;
    const resolvedAmc =
      fundHouse.trim() || matchedExisting?.fundHouse || inferAmcName(trimmedFund, subCategory);
    const resolvedFolio =
      folioNumber.trim() ||
      matchedExisting?.folioNumber ||
      activeDebtPreset?.defaultFolio ||
      'LUMPSUM';
    const resolvedCategory =
      subCategory.trim() || (assetCategory === 'EQUITY' ? 'Equity Mutual Fund' : 'Debt Mutual Fund');

    // Keep unit & NAV accounting aligned with calculateFifoHoldings / CAMS portfolio import:
    // - If user gives Purchase NAV -> exact units = amount / purchaseNav
    // - Else if adding to an existing CAMS fund with currentNav -> use currentNav so existing units aren't multiplied
    // - Else assign clean Rs 10 par NAV so Current Market Value & unrealized gains compute accurately
    const resolvedPurchaseNav =
      numPurchaseNav > 0
        ? numPurchaseNav
        : matchedExisting && matchedExisting.currentNav > 1
          ? matchedExisting.currentNav
          : 10;
    const resolvedUnits = Number((numAmount / resolvedPurchaseNav).toFixed(4));
    const resolvedLatestNav =
      numCurrentVal > 0 && resolvedUnits > 0
        ? Number((numCurrentVal / resolvedUnits).toFixed(4))
        : matchedExisting && matchedExisting.currentNav > 0
          ? matchedExisting.currentNav
          : resolvedPurchaseNav;
    const resolvedMarketValue =
      numCurrentVal > 0
        ? Number(numCurrentVal.toFixed(2))
        : matchedExisting
          ? Number((matchedExisting.currentValue + numAmount).toFixed(2))
          : Number(numAmount.toFixed(2));
    const resolvedClosingUnits = matchedExisting
      ? Number((matchedExisting.remainingUnits + resolvedUnits).toFixed(4))
      : resolvedUnits;

    await runSaveLocked(async () => {
      setSaving(true);
      try {
        await api.importCamsRows({
          rows: [
            {
              date,
              goalId,
              fundHouse: resolvedAmc,
              fundType: resolvedFundType,
              category: resolvedCategory,
              schemeName: trimmedFund,
              folioNumber: resolvedFolio,
              isin: matchedExisting?.isin ?? '',
              transactionType: 'PURCHASE',
              targetCollection: 'investments',
              amount: Number(numAmount.toFixed(2)),
              units: resolvedUnits,
              nav: Number(resolvedPurchaseNav.toFixed(4)),
              description:
                notes.trim() ||
                activeDebtPreset?.defaultDescription ||
                `Lump Sum ${assetCategory} Portfolio Addition`,
            },
          ],
          portfolios: [
            {
              goalId,
              fundHouse: resolvedAmc,
              fundType: resolvedFundType,
              category: resolvedCategory,
              schemeName: trimmedFund,
              folioNumber: resolvedFolio,
              isin: matchedExisting?.isin ?? '',
              latestNav: Number(resolvedLatestNav.toFixed(4)),
              closingUnits: resolvedClosingUnits,
              marketValue: resolvedMarketValue,
            },
          ],
          rememberMappings: true,
        });

        if (customizeSip && sipPreview) {
          const nextSipValue = Math.max(0, Math.round(sipPreview.parsedCustomSip));
          try {
            await api.modifyGoalSip(goalId, {
              action: 'MODIFY',
              newMonthlySip: nextSipValue,
              effectiveDate: sipPreview.effectiveDate,
              applyForwardYears: true,
              reason: `Customised monthly SIP after ₹${Math.round(numAmount).toLocaleString('en-IN')} lump sum addition`,
              strategyChosen: 'CUSTOM',
            });
          } catch (sipErr) {
            await onImported();
            setError(
              sipErr instanceof Error
                ? `Lump sum was saved, but updating the SIP failed: ${sipErr.message}`
                : 'Lump sum was saved, but updating the monthly SIP failed.'
            );
            return;
          }
        }

        await onImported();
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save lump sum investment');
      } finally {
        setSaving(false);
      }
    });
  };

  const subCatOptions = assetCategory === 'EQUITY' ? EQUITY_SUBCATEGORIES : DEBT_SUBCATEGORIES;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/75 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Add Lump Sum to Goal"
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col border-[3px] border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)] overflow-hidden">
        {/* Header */}
        <div className="on-ink px-5 sm:px-6 py-4 bg-[var(--ink)] text-[var(--paper)] border-b-[3px] border-[var(--ink)] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--lime)]">
              IMPORTED AS GOAL PORTFOLIO · FIFO + REBALANCING SYNCED
            </p>
            <h2 className="poster-display text-2xl uppercase truncate">
              ADD LUMP SUM {selectedGoal ? `· ${selectedGoal.name}` : ''}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lump sum modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {error && (
            <div className="p-3 border-2 border-[var(--ink)] bg-[var(--yellow)] font-mono text-xs font-medium text-[var(--loss)]">
              ▼ {error}
            </div>
          )}

          {/* Goal & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-mono text-xs uppercase mb-1.5">GOAL *</label>
              <select
                value={goalId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setGoalId(nextId);
                  setCustomizeSip(false);
                  const nextGoal = goals.find((g) => g._id === nextId);
                  if (nextGoal) {
                    setCustomMonthlySip(
                      String(nextGoal.sipControl?.currentMonthlySip ?? nextGoal.initialMonthlySip ?? 0)
                    );
                  }
                }}
                required
                className="poster-input w-full px-3 py-2 text-sm font-mono"
              >
                {goals.map((g) => (
                  <option key={g._id} value={g._id}>
                    {g.name} ({g.targetYear})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-xs uppercase mb-1.5">INVESTMENT DATE *</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          {/* Equity / Debt Category Toggle + Sub-Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-mono text-xs uppercase mb-1.5">CATEGORY (ASSET) *</label>
              <div className="grid grid-cols-2 border-2 border-[var(--ink)] min-h-[44px]">
                {(['EQUITY', 'DEBT'] as const).map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => handleCategorySwitch(cls)}
                    className={`text-xs font-extrabold uppercase border-r-2 last:border-r-0 border-[var(--ink)] transition-colors ${
                      assetCategory === cls
                        ? cls === 'EQUITY'
                          ? 'bg-[var(--vermilion)] text-[var(--ink)]'
                          : 'bg-[var(--lilac)] text-[var(--ink)]'
                        : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                    }`}
                  >
                    {cls}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-mono text-xs uppercase mb-1.5">FUND CATEGORY</label>
              <select
                value={subCategory}
                onChange={(e) => handleSubCategoryChange(e.target.value)}
                className="poster-input w-full px-3 py-2 text-sm font-mono"
              >
                {subCatOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {DEBT_SPECIAL_PRESETS[opt]?.label ?? opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Fund Name + Lump Sum Amount */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
            <div className="sm:col-span-7">
              <label className="block font-mono text-xs uppercase mb-1.5">FUND NAME *</label>
              <input
                type="text"
                required
                list="goal-lumpsum-funds"
                value={fundName}
                onChange={(e) => handleSelectFundName(e.target.value)}
                placeholder={
                  assetCategory === 'DEBT'
                    ? DEBT_SPECIAL_PRESETS[subCategory]
                      ? `e.g. ${DEBT_SPECIAL_PRESETS[subCategory].defaultFundName}`
                      : 'e.g. HDFC Arbitrage Fund Direct Growth'
                    : 'e.g. Parag Parikh Flexi Cap Fund Direct Growth'
                }
                className="poster-input w-full px-3 py-2 text-sm"
              />
              <datalist id="goal-lumpsum-funds">
                {goalHoldings.map((h) => (
                  <option key={h.key} value={h.schemeName}>
                    {h.assetClass} · {h.folioNumber}
                  </option>
                ))}
                {assetCategory === 'DEBT' &&
                  Object.entries(DEBT_SPECIAL_PRESETS).map(([key, preset]) =>
                    !goalHoldings.some((h) => preset.matcher.test(h.schemeName)) ? (
                      <option key={key} value={preset.defaultFundName}>
                        DEBT · {key}
                      </option>
                    ) : null
                  )}
              </datalist>
            </div>

            <div className="sm:col-span-5">
              <label className="block font-mono text-xs uppercase mb-1.5">
                LUMP SUM AMOUNT (₹) *
              </label>
              <input
                type="number"
                required
                min={1}
                step="any"
                value={amount}
                onChange={(e) => {
                  const nextAmtStr = e.target.value;
                  setAmount(nextAmtStr);
                  const nextAmt = Math.max(0, Number(nextAmtStr) || 0);
                  if (gainLoss.trim() !== '') {
                    const g = Number(gainLoss) || 0;
                    setCurrentValue(String(Math.max(0, Number((nextAmt + g).toFixed(2)))));
                  } else if (currentValue.trim() !== '' && nextAmt > 0) {
                    const cv = Number(currentValue) || 0;
                    setGainLoss(String(Number((cv - nextAmt).toFixed(2))));
                  }
                }}
                placeholder="100000"
                className="poster-input w-full px-3 py-2 text-sm font-mono tabular-nums"
              />
              {numAmount > 0 && (
                <p className="font-mono text-[11px] mt-1 tabular-nums">
                  {formatINR(numAmount, currencyFormat)}
                </p>
              )}
            </div>
          </div>

          {/* Optional CAMS Portfolio Valuation Fields */}
          <div className="p-3.5 border-2 border-[var(--ink)] bg-[var(--mint)]/45 space-y-3">
            <span className="block font-mono text-[11px] font-bold uppercase">
              OPTIONAL PORTFOLIO DETAILS (LIKE CAMS IMPORT)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-mono text-[11px] uppercase mb-1">
                  AMC / FUND HOUSE
                </label>
                <input
                  type="text"
                  value={fundHouse}
                  onChange={(e) => setFundHouse(e.target.value)}
                  placeholder={fundName.trim() ? inferAmcName(fundName, subCategory) : 'Auto from Fund Name'}
                  className="poster-input w-full px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] uppercase mb-1">
                  FOLIO NO. (OPTIONAL)
                </label>
                <input
                  type="text"
                  value={folioNumber}
                  onChange={(e) => setFolioNumber(e.target.value)}
                  placeholder={
                    assetCategory === 'DEBT'
                      ? DEBT_SPECIAL_PRESETS[subCategory]?.defaultFolio ?? 'LUMPSUM'
                      : 'LUMPSUM'
                  }
                  className="poster-input w-full px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] uppercase mb-1">
                  PURCHASE NAV (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={purchaseNav}
                  onChange={(e) => setPurchaseNav(e.target.value)}
                  placeholder="Optional"
                  className="poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] uppercase mb-1">
                  GAIN / LOSS (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  value={gainLoss}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setGainLoss(raw);
                    if (raw.trim() === '') {
                      setCurrentValue('');
                    } else if (numAmount > 0) {
                      const g = Number(raw);
                      if (Number.isFinite(g)) {
                        setCurrentValue(String(Math.max(0, Number((numAmount + g).toFixed(2)))));
                      }
                    }
                  }}
                  placeholder="e.g. 25000 or -5000"
                  className="poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
                {gainLoss.trim() !== '' && numAmount > 0 && Number.isFinite(Number(gainLoss)) && (
                  <p
                    className={`font-mono text-[10px] mt-0.5 font-bold tabular-nums ${
                      Number(gainLoss) >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                    }`}
                  >
                    {Number(gainLoss) >= 0 ? '▲' : '▼'}{' '}
                    {((Number(gainLoss) / numAmount) * 100).toFixed(1)}%
                  </p>
                )}
              </div>
              <div>
                <label className="block font-mono text-[11px] uppercase mb-1">
                  CURRENT VALUE (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={currentValue}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setCurrentValue(raw);
                    if (raw.trim() === '') {
                      setGainLoss('');
                    } else if (numAmount > 0) {
                      const cv = Number(raw);
                      if (Number.isFinite(cv)) {
                        setGainLoss(String(Number((cv - numAmount).toFixed(2))));
                      }
                    }
                  }}
                  placeholder={numAmount > 0 ? String(numAmount) : 'Same as invested'}
                  className="poster-input w-full px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="block font-mono text-[11px] uppercase mb-1">NOTES</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Bonus lump sum deployment"
                className="poster-input w-full px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          {/* Optional Monthly SIP Customizer (Target Remains Constant) */}
          {sipPreview && (
            <div className="p-3.5 border-[3px] border-[var(--ink)] bg-[var(--yellow)]/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer font-mono text-xs font-extrabold uppercase">
                  <input
                    type="checkbox"
                    checked={customizeSip}
                    onChange={(e) => {
                      const nextChecked = e.target.checked;
                      setCustomizeSip(nextChecked);
                      if (nextChecked && customMonthlySip === '') {
                        setCustomMonthlySip(String(sipPreview.currentPlannedMonthlySip));
                      }
                    }}
                    className="w-4 h-4 accent-[var(--ink)]"
                  />
                  CUSTOMISE MONTHLY SIP (OPTIONAL)
                </label>
                <span className="font-mono text-[11px] uppercase px-2 py-0.5 border border-[var(--ink)] bg-[var(--paper)] tabular-nums">
                  TARGET LOCKED · {formatINR(sipPreview.constantTargetCorpus, currencyFormat)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-[11px] tabular-nums">
                <div className="p-2 border border-[var(--ink)] bg-[var(--paper)]">
                  <span className="block text-[10px] uppercase text-[var(--ink)]/70">
                    ADVANCE CORPUS
                  </span>
                  <strong>
                    {formatINR(sipPreview.currentPortfolioValue, currencyFormat)} →{' '}
                    {formatINR(sipPreview.newPortfolioValue, currencyFormat)}
                  </strong>
                </div>
                <div className="p-2 border border-[var(--ink)] bg-[var(--paper)]">
                  <span className="block text-[10px] uppercase text-[var(--ink)]/70">
                    CURRENT SIP ({sipPreview.baselineCoveragePercent.toFixed(0)}% COVER)
                  </span>
                  <strong>{formatINR(sipPreview.currentPlannedMonthlySip, 'FULL')}/MO</strong>
                </div>
                <div className="p-2 border border-[var(--ink)] bg-[var(--lime)] flex items-center justify-between gap-2">
                  <div>
                    <span className="block text-[10px] uppercase text-[var(--ink)]/80">
                      NEW MIN REQ SIP
                    </span>
                    <strong>{formatINR(sipPreview.recommendedMonthlySip, 'FULL')}/MO</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomizeSip(true);
                      setCustomMonthlySip(String(sipPreview.recommendedMonthlySip));
                    }}
                    className="px-2 py-1 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--ink)] hover:text-[var(--lime)] text-[10px] font-extrabold uppercase whitespace-nowrap"
                  >
                    APPLY MIN
                  </button>
                </div>
              </div>

              {sipPreview.recommendedMonthlySip < sipPreview.currentPlannedMonthlySip &&
                numAmount > 0 && (
                  <p className="font-mono text-[11px] uppercase text-[var(--gain)] font-bold tabular-nums">
                    ▲ THIS {formatINR(numAmount, currencyFormat)} LUMP SUM REDUCES REQUIRED SIP BY{' '}
                    {formatINR(
                      sipPreview.currentPlannedMonthlySip - sipPreview.recommendedMonthlySip,
                      'FULL'
                    )}
                    /MO WHILE KEEPING TARGET CONSTANT
                  </p>
                )}

              {customizeSip && (
                <div className="p-3 border-2 border-[var(--ink)] bg-[var(--paper)] space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div>
                      <label className="block font-mono text-[11px] uppercase mb-1">
                        NEW MONTHLY SIP (₹/MO)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        aria-label="New monthly SIP after lump sum"
                        value={customMonthlySip}
                        onChange={(e) => setCustomMonthlySip(e.target.value)}
                        className="poster-input w-full px-3 py-2 text-sm font-mono font-bold tabular-nums"
                      />
                    </div>
                    <div className="font-mono text-[11px] uppercase tabular-nums space-y-1">
                      <div>
                        EFFECTIVE: <strong>{formatDateShort(sipPreview.effectiveDate)}</strong> ·{' '}
                        {sipPreview.eqPct}E/{sipPreview.dtPct}D ({formatINR(sipPreview.eqSip, 'FULL')} EQ ·{' '}
                        {formatINR(sipPreview.dtSip, 'FULL')} DT)
                      </div>
                      <div
                        className={`font-extrabold ${
                          sipPreview.customDepletionYear === null &&
                          sipPreview.customCoveragePercent >= 95
                            ? 'text-[var(--gain)]'
                            : 'text-[var(--loss)]'
                        }`}
                      >
                        {sipPreview.customDepletionYear !== null
                          ? `▼ DEPLETES ${sipPreview.customDepletionYear}`
                          : sipPreview.customCoveragePercent >= 105
                            ? '▲ AHEAD'
                            : sipPreview.customCoveragePercent >= 95
                              ? '● ON TRACK'
                              : '▼ SHORTFALL'}{' '}
                        · {sipPreview.customCoveragePercent.toFixed(0)}% COVER (
                        {formatINR(sipPreview.customSurplusOrShortfall, currencyFormat, {
                          signed: true,
                        })}
                        )
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t-[3px] border-[var(--ink)]">
            <button
              type="button"
              onClick={onClose}
              className="poster-btn-secondary px-4 text-xs uppercase"
            >
              CANCEL
            </button>
            <button
              type="submit"
              disabled={saving || submitLocked}
              className="poster-btn-primary inline-flex items-center gap-1.5 px-5 text-xs uppercase"
            >
              <ActionButtonContent
                busy={saving || submitLocked}
                idleLabel={customizeSip ? 'IMPORT LUMP SUM & UPDATE SIP' : 'IMPORT LUMP SUM TO GOAL'}
                busyLabel="IMPORTING..."
                idleIcon={<Check className="w-4 h-4 stroke-[3]" />}
              />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
