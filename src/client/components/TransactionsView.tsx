import React, { useMemo, useState } from 'react';
import { Check, Edit3, Plus, Search, SkipForward, Trash2, X } from 'lucide-react';
import { isExecutedInvestment } from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  FundType,
  GoalDoc,
  InvestmentDoc,
  InvestmentTransactionType,
  RedemptionDoc,
  RedemptionTransactionType,
  TransactionExecutionStatus,
} from '../../shared/types.ts';
import { api } from '../api.ts';

interface TransactionsViewProps {
  goals: GoalDoc[];
  investments: InvestmentDoc[];
  redemptions: RedemptionDoc[];
  currencyFormat: CurrencyFormat;
  onRefresh: () => Promise<void>;
  externalAddTrigger?: number;
}

export function TransactionsView({
  goals,
  investments,
  redemptions,
  currencyFormat,
  onRefresh,
  externalAddTrigger,
}: TransactionsViewProps) {
  const [ledgerTab, setLedgerTab] = useState<'investments' | 'redemptions'>('investments');
  const [goalFilter, setGoalFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionExecutionStatus>('ALL');
  const [search, setSearch] = useState('');
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalKind, setModalKind] = useState<'investment' | 'redemption'>('investment');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [goalId, setGoalId] = useState(goals[0]?._id ?? '');
  const [fundHouse, setFundHouse] = useState('');
  const [fundType, setFundType] = useState<FundType>('EQUITY');
  const [category, setCategory] = useState('Index');
  const [schemeName, setSchemeName] = useState('');
  const [folioNumber, setFolioNumber] = useState('');
  const [isin, setIsin] = useState('');
  const [invTxType, setInvTxType] = useState<InvestmentTransactionType>('SIP');
  const [redTxType, setRedTxType] = useState<RedemptionTransactionType>('REDEMPTION');
  const [amount, setAmount] = useState('');
  const [units, setUnits] = useState('');
  const [nav, setNav] = useState('');
  const [realizedGains, setRealizedGains] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const lastTriggerRef = React.useRef(externalAddTrigger ?? 0);
  React.useEffect(() => {
    if (externalAddTrigger && externalAddTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = externalAddTrigger;
      openCreateModal(ledgerTab === 'investments' ? 'investment' : 'redemption');
    }
  }, [externalAddTrigger]);

  const goalNameMap = useMemo(() => new Map(goals.map((g) => [g._id, g.name])), [goals]);

  const openCreateModal = (kind: 'investment' | 'redemption') => {
    setModalKind(kind);
    setEditingId(null);
    setDate(new Date().toISOString().slice(0, 10));
    setGoalId(goals[0]?._id ?? '');
    setFundHouse('');
    setFundType('EQUITY');
    setCategory('Index');
    setSchemeName('');
    setFolioNumber('');
    setIsin('');
    setInvTxType('SIP');
    setRedTxType('REDEMPTION');
    setAmount('');
    setUnits('');
    setNav('');
    setRealizedGains('0');
    setNotes('');
    setModalOpen(true);
  };

  const openEditInvestment = (inv: InvestmentDoc) => {
    setModalKind('investment');
    setEditingId(inv._id);
    setDate(inv.date);
    setGoalId(inv.goalId);
    setFundHouse(inv.fundHouse);
    setFundType(inv.fundType);
    setCategory(inv.category);
    setSchemeName(inv.schemeName);
    setFolioNumber(inv.folioNumber);
    setIsin(inv.isin);
    setInvTxType(inv.transactionType);
    setAmount(String(inv.amount));
    setUnits(String(inv.units));
    setNav(String(inv.nav));
    setNotes(inv.notes);
    setModalOpen(true);
  };

  const openEditRedemption = (red: RedemptionDoc) => {
    setModalKind('redemption');
    setEditingId(red._id);
    setDate(red.date);
    setGoalId(red.goalId);
    setFundHouse(red.fundHouse);
    setFundType(red.fundType);
    setCategory(red.category);
    setSchemeName(red.schemeName);
    setFolioNumber(red.folioNumber);
    setIsin(red.isin);
    setRedTxType(red.transactionType);
    setAmount(String(red.amount));
    setUnits(String(red.units));
    setNav(String(red.nav));
    setRealizedGains(String(red.realizedGains));
    setNotes(red.reason);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const amtNum = Number(amount) || 0;
      const navNum = Number(nav) || 0;
      const unitsNum = Number(units) || (navNum > 0 ? Number((amtNum / navNum).toFixed(4)) : 0);

      if (modalKind === 'investment') {
        const payload = {
          date,
          goalId,
          fundHouse: fundHouse.trim() || 'Unknown AMC',
          fundType,
          category: category.trim() || 'General',
          schemeName: schemeName.trim(),
          folioNumber: folioNumber.trim() || 'MANUAL',
          isin: isin.trim(),
          transactionType: invTxType,
          amount: amtNum,
          units: unitsNum,
          nav: navNum,
          accountHolder: 'Primary',
          notes: notes.trim(),
          source: 'MANUAL' as const,
        };
        if (editingId) {
          await api.updateInvestment(editingId, payload);
        } else {
          await api.createInvestment(payload);
        }
      } else {
        const payload = {
          date,
          goalId,
          fundHouse: fundHouse.trim() || 'Unknown AMC',
          fundType,
          category: category.trim() || 'General',
          schemeName: schemeName.trim(),
          folioNumber: folioNumber.trim() || 'MANUAL',
          isin: isin.trim(),
          transactionType: redTxType,
          amount: amtNum,
          units: unitsNum,
          nav: navNum,
          realizedGains: Number(realizedGains) || 0,
          reason: notes.trim(),
          source: 'MANUAL' as const,
        };
        if (editingId) {
          await api.updateRedemption(editingId, payload);
        } else {
          await api.createRedemption(payload);
        }
      }

      setModalOpen(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteInvestment = async (id: string) => {
    await api.deleteInvestment(id);
    await onRefresh();
  };

  const handleDeleteRedemption = async (id: string) => {
    await api.deleteRedemption(id);
    await onRefresh();
  };

  const handleUpdateExecutionStatus = async (
    inv: InvestmentDoc,
    status: TransactionExecutionStatus
  ) => {
    setUpdatingStatusId(inv._id);
    try {
      await api.updateInvestmentStatus(inv._id, {
        status,
        note: `Updated from Ledger to ${status}`,
      });
      await onRefresh();
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const filteredInvestments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return investments.filter((i) => {
      if (goalFilter !== 'ALL' && i.goalId !== goalFilter) return false;
      const execStatus: TransactionExecutionStatus = i.executionStatus ?? 'EXECUTED';
      if (statusFilter !== 'ALL' && execStatus !== statusFilter) return false;
      if (q) {
        const hay =
          `${i.schemeName} ${i.fundHouse} ${i.folioNumber} ${i.category} ${i.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [investments, goalFilter, statusFilter, search]);

  const filteredRedemptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return redemptions.filter((r) => {
      if (goalFilter !== 'ALL' && r.goalId !== goalFilter) return false;
      if (q) {
        const hay = `${r.schemeName} ${r.fundHouse} ${r.folioNumber} ${r.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [redemptions, goalFilter, search]);

  const executedFilteredInvestments = useMemo(
    () => filteredInvestments.filter((i) => isExecutedInvestment(i)),
    [filteredInvestments]
  );
  const pendingFilteredCount = useMemo(
    () => filteredInvestments.filter((i) => (i.executionStatus ?? 'EXECUTED') === 'PENDING').length,
    [filteredInvestments]
  );
  const totalInvAmount = executedFilteredInvestments.reduce((s, i) => s + i.amount, 0);
  const totalRedAmount = filteredRedemptions.reduce((s, r) => s + r.amount, 0);

  return (
    <div className="w-full">
      {/* BAND 1: LEDGER HEADER + TOTALS */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 sm:gap-4">
          <div>
            <p className="font-mono text-[10px] sm:text-xs uppercase tracking-wider">
              {investments.length} INFLOWS · {redemptions.length} OUTFLOWS
            </p>
            <h1 className="mt-0.5 sm:mt-1 poster-display text-2xl sm:text-6xl uppercase leading-none">
              LEDGER
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openCreateModal('investment')}
              className="poster-btn-primary inline-flex items-center gap-1 px-3 sm:px-4 text-[11px] sm:text-sm uppercase whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
              <span className="sm:hidden">BUY</span>
              <span className="hidden sm:inline">INVESTMENT</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('redemption')}
              className="poster-btn-secondary inline-flex items-center gap-1 px-3 sm:px-4 text-[11px] sm:text-sm uppercase whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" />
              <span className="sm:hidden">SELL</span>
              <span className="hidden sm:inline">REDEMPTION</span>
            </button>
          </div>
        </div>

        <div className="mt-4 sm:mt-7 grid grid-cols-3 gap-x-2 sm:gap-x-8 gap-y-2 sm:gap-y-4">
          <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2 sm:pt-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[9px] sm:text-xs uppercase">
              <span className="sm:hidden">IN ({executedFilteredInvestments.length})</span>
              <span className="hidden sm:inline">
                EXECUTED INFLOWS ({executedFilteredInvestments.length})
              </span>
            </span>
            <span className="poster-stat-value text-base sm:text-[36px]">{formatINR(totalInvAmount, currencyFormat)}</span>
          </div>
          <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2 sm:pt-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[9px] sm:text-xs uppercase">
              <span className="sm:hidden">PENDING</span>
              <span className="hidden sm:inline">PENDING SCHEDULED</span>
            </span>
            <span className="poster-stat-value text-base sm:text-[36px]">{pendingFilteredCount}</span>
          </div>
          <div className="border-t-[2px] sm:border-t-[3px] border-[var(--ink)] pt-2 sm:pt-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-3">
            <span className="font-mono text-[9px] sm:text-xs uppercase">
              <span className="sm:hidden">OUT ({filteredRedemptions.length})</span>
              <span className="hidden sm:inline">
                FILTERED OUTFLOWS ({filteredRedemptions.length})
              </span>
            </span>
            <span className="poster-stat-value text-base sm:text-[36px]">{formatINR(totalRedAmount, currencyFormat)}</span>
          </div>
        </div>
      </section>

      {/* BAND 2: TRANSACTIONS TABLE (MINT) */}
      <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLedgerTab('investments')}
              className={`min-h-[44px] px-4 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                ledgerTab === 'investments'
                  ? 'bg-[var(--ink)] text-[var(--lime)]'
                  : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
              }`}
            >
              INVESTMENTS ({filteredInvestments.length})
            </button>
            <button
              type="button"
              onClick={() => setLedgerTab('redemptions')}
              className={`min-h-[44px] px-4 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                ledgerTab === 'redemptions'
                  ? 'bg-[var(--ink)] text-[var(--lime)]'
                  : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
              }`}
            >
              REDEMPTIONS ({filteredRedemptions.length})
            </button>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 w-full lg:w-auto">
            <div className="relative col-span-2 sm:col-span-1 sm:flex-initial">
              <Search className="w-4 h-4 text-[var(--ink)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search scheme, folio..."
                aria-label="Search transactions"
                className="poster-input w-full sm:w-52 pl-9 pr-3 py-1.5 text-xs"
              />
            </div>

            <select
              aria-label="Filter transactions by goal"
              value={goalFilter}
              onChange={(e) => setGoalFilter(e.target.value)}
              className="poster-input px-3 py-1.5 text-xs font-mono uppercase w-full sm:w-auto"
            >
              <option value="ALL">ALL GOALS</option>
              {goals.map((g) => (
                <option key={g._id} value={g._id}>
                  {g.name}
                </option>
              ))}
            </select>
            {ledgerTab === 'investments' && (
              <select
                aria-label="Filter transactions by execution status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'ALL' | TransactionExecutionStatus)
                }
                className="poster-input px-3 py-1.5 text-xs font-mono uppercase w-full sm:w-auto"
              >
                <option value="ALL">ALL STATUSES</option>
                <option value="EXECUTED">● EXECUTED</option>
                <option value="PENDING">▲ PENDING</option>
                <option value="MISSED">▼ MISSED</option>
                <option value="SKIPPED">○ SKIPPED</option>
              </select>
            )}
          </div>
        </div>

        {/* Mobile Card Layout for Ledger Entries */}
        <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)]">
          {ledgerTab === 'investments' ? (
            filteredInvestments.length === 0 ? (
              <div className="py-10 text-center font-mono text-sm uppercase">
                NO INVESTMENT TRANSACTIONS FOUND.
              </div>
            ) : (
              filteredInvestments.map((inv) => {
                const execStatus: TransactionExecutionStatus = inv.executionStatus ?? 'EXECUTED';
                const isPending = execStatus === 'PENDING';
                const isBusy = updatingStatusId === inv._id;
                return (
                  <div
                    key={inv._id}
                    className={`py-4 space-y-2.5 px-1 ${isPending ? 'bg-[var(--yellow)]/60' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] uppercase tabular-nums">
                          {formatDateShort(inv.date)} · {goalNameMap.get(inv.goalId) ?? 'UNASSIGNED'}
                        </div>
                        <div className="font-extrabold text-sm leading-snug mt-0.5">
                          {inv.schemeName}
                        </div>
                        <div className="font-mono text-[11px] uppercase truncate">
                          {inv.fundType} · {inv.transactionType} · {inv.folioNumber}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-extrabold text-sm tabular-nums">
                          {formatINR(inv.amount, currencyFormat)}
                        </div>
                        <div
                          className={`font-mono text-[10px] font-extrabold uppercase ${
                            execStatus === 'EXECUTED'
                              ? 'text-[var(--gain)]'
                              : execStatus === 'MISSED'
                                ? 'text-[var(--loss)]'
                                : 'text-[var(--ink)]'
                          }`}
                        >
                          {execStatus}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ink)]/25 font-mono text-[11px] tabular-nums">
                      <span>
                        {inv.units.toFixed(3)} UNITS @ ₹{inv.nav.toFixed(2)}
                      </span>
                      <div className="inline-flex items-center gap-1.5">
                        {isPending && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleUpdateExecutionStatus(inv, 'EXECUTED')}
                              className="min-h-[44px] px-3 inline-flex items-center gap-1 border-2 border-[var(--ink)] bg-[var(--lime)] text-[var(--ink)] text-xs font-extrabold uppercase"
                            >
                              <Check className="w-3.5 h-3.5" />
                              CONFIRM
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleUpdateExecutionStatus(inv, 'SKIPPED')}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lilac)]"
                              aria-label="Skip scheduled SIP"
                            >
                              <SkipForward className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditInvestment(inv)}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)]"
                          aria-label="Edit investment"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteInvestment(inv._id)}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                          aria-label="Delete investment"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )
          ) : filteredRedemptions.length === 0 ? (
            <div className="py-10 text-center font-mono text-sm uppercase">
              NO REDEMPTION OR SWITCH-OUT TRANSACTIONS RECORDED.
            </div>
          ) : (
            filteredRedemptions.map((red) => (
              <div key={red._id} className="py-4 space-y-2.5 px-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] uppercase tabular-nums">
                      {formatDateShort(red.date)} · {goalNameMap.get(red.goalId) ?? 'UNASSIGNED'}
                    </div>
                    <div className="font-extrabold text-sm leading-snug mt-0.5">
                      {red.schemeName}
                    </div>
                    <div className="font-mono text-[11px] uppercase text-[var(--loss)] font-extrabold">
                      ▼ {red.transactionType} · {red.folioNumber}
                    </div>
                  </div>
                  <div className="font-mono font-extrabold text-sm tabular-nums shrink-0">
                    {formatINR(red.amount, currencyFormat)}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ink)]/25 font-mono text-[11px] tabular-nums">
                  <span className="truncate">
                    {red.units.toFixed(3)} UNITS @ ₹{red.nav.toFixed(2)}
                  </span>
                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditRedemption(red)}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)]"
                      aria-label="Edit redemption"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRedemption(red._id)}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                      aria-label="Delete redemption"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table Box */}
        <div className="hidden md:block overflow-x-auto border-t-[3px] border-[var(--ink)]">
          {ledgerTab === 'investments' ? (
            <table className="w-full text-left border-collapse text-xs min-w-[880px]">
              <thead>
                <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                  <th className="py-3 pr-3">DATE</th>
                  <th className="py-3 px-3">GOAL</th>
                  <th className="py-3 px-3">SCHEME &amp; FOLIO</th>
                  <th className="py-3 px-3">STATUS</th>
                  <th className="py-3 px-3">TYPE · TX</th>
                  <th className="py-3 px-3 text-right">AMOUNT</th>
                  <th className="py-3 px-3 text-right">UNITS</th>
                  <th className="py-3 px-3 text-right">NAV</th>
                  <th className="py-3 px-3">SOURCE</th>
                  <th className="py-3 pl-3 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvestments.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center font-mono text-sm uppercase">
                      NO INVESTMENT TRANSACTIONS FOUND.
                    </td>
                  </tr>
                ) : (
                  filteredInvestments.map((inv) => {
                    const execStatus: TransactionExecutionStatus =
                      inv.executionStatus ?? 'EXECUTED';
                    const isPending = execStatus === 'PENDING';
                    const isBusy = updatingStatusId === inv._id;
                    return (
                      <tr
                        key={inv._id}
                        className={`border-b-2 border-[var(--ink)] ${
                          isPending ? 'bg-[var(--yellow)]' : ''
                        }`}
                      >
                        <td className="py-3 pr-3 font-mono tabular-nums whitespace-nowrap">
                          {formatDateShort(inv.date)}
                        </td>
                        <td className="py-3 px-3 font-extrabold whitespace-nowrap">
                          {goalNameMap.get(inv.goalId) ?? 'UNASSIGNED'}
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-extrabold text-sm truncate">{inv.schemeName}</div>
                          <div className="font-mono text-[11px] truncate">
                            {inv.fundHouse} · {inv.folioNumber}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono uppercase font-extrabold whitespace-nowrap">
                          <span
                            className={
                              execStatus === 'EXECUTED'
                                ? 'text-[var(--gain)]'
                                : execStatus === 'MISSED'
                                  ? 'text-[var(--loss)]'
                                  : 'text-[var(--ink)]'
                            }
                          >
                            {execStatus === 'EXECUTED'
                              ? '● EXECUTED'
                              : execStatus === 'PENDING'
                                ? '▲ PENDING'
                                : execStatus === 'MISSED'
                                  ? '▼ MISSED'
                                  : '○ SKIPPED'}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-mono uppercase whitespace-nowrap">
                          {inv.fundType} · {inv.transactionType}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-sm tabular-nums whitespace-nowrap">
                          {formatINR(inv.amount, currencyFormat)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {inv.units.toFixed(4)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          ₹{inv.nav.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 font-mono uppercase whitespace-nowrap">
                          {inv.source === 'CAMS_AI'
                            ? 'CAMS AI'
                            : inv.source === 'SIP_SCHEDULER'
                              ? 'AUTO SIP'
                              : 'MANUAL'}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isPending && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleUpdateExecutionStatus(inv, 'EXECUTED')}
                                  className="min-h-[38px] px-2.5 inline-flex items-center gap-1 border-2 border-[var(--ink)] bg-[var(--lime)] text-[var(--ink)] text-[11px] font-extrabold uppercase"
                                  title="Confirm executed"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  CONFIRM
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleUpdateExecutionStatus(inv, 'SKIPPED')}
                                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lilac)]"
                                  aria-label="Skip scheduled SIP"
                                  title="Skip"
                                >
                                  <SkipForward className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditInvestment(inv)}
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)]"
                              aria-label="Edit investment"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteInvestment(inv._id)}
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                              aria-label="Delete investment"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-xs min-w-[780px]">
              <thead>
                <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                  <th className="py-3 pr-3">DATE</th>
                  <th className="py-3 px-3">GOAL</th>
                  <th className="py-3 px-3">SCHEME &amp; FOLIO</th>
                  <th className="py-3 px-3">TX TYPE</th>
                  <th className="py-3 px-3 text-right">PROCEEDS</th>
                  <th className="py-3 px-3 text-right">UNITS</th>
                  <th className="py-3 px-3 text-right">NAV</th>
                  <th className="py-3 px-3">REASON</th>
                  <th className="py-3 pl-3 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filteredRedemptions.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center font-mono text-sm uppercase">
                      NO REDEMPTION OR SWITCH-OUT TRANSACTIONS RECORDED.
                    </td>
                  </tr>
                ) : (
                  filteredRedemptions.map((red) => (
                    <tr key={red._id} className="border-b-2 border-[var(--ink)]">
                      <td className="py-3 pr-3 font-mono tabular-nums whitespace-nowrap">
                        {formatDateShort(red.date)}
                      </td>
                      <td className="py-3 px-3 font-extrabold whitespace-nowrap">
                        {goalNameMap.get(red.goalId) ?? 'UNASSIGNED'}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        <div className="font-extrabold text-sm truncate">{red.schemeName}</div>
                        <div className="font-mono text-[11px] truncate">
                          {red.fundHouse} · {red.folioNumber}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono uppercase font-extrabold text-[var(--loss)] whitespace-nowrap">
                        ▼ {red.transactionType}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-extrabold text-sm tabular-nums whitespace-nowrap">
                        {formatINR(red.amount, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {red.units.toFixed(4)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        ₹{red.nav.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 max-w-[200px] truncate">{red.reason || '—'}</td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditRedemption(red)}
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)]"
                            aria-label="Edit redemption"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRedemption(red._id)}
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                            aria-label="Delete redemption"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Add / Edit Modal (Poster Style: Paper bg, 2px Ink border, Square, Lime submit) */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[var(--ink)]/75 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Transaction entry modal"
        >
          <div className="w-full max-w-lg border-[3px] border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)] max-h-[92vh] overflow-y-auto pb-safe">
            <div className="on-ink bg-[var(--ink)] text-[var(--paper)] px-5 py-4 flex items-center justify-between border-b-2 border-[var(--ink)]">
              <h3 className="poster-display text-xl uppercase">
                {editingId ? 'EDIT' : 'ADD'}{' '}
                {modalKind === 'investment' ? 'INVESTMENT INFLOW' : 'REDEMPTION / SWITCH OUT'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono uppercase mb-1">DATE</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="poster-input w-full px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">GOAL</label>
                  <select
                    value={goalId}
                    onChange={(e) => setGoalId(e.target.value)}
                    className="poster-input w-full px-2.5 py-2 text-sm"
                  >
                    {goals.map((g) => (
                      <option key={g._id} value={g._id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-mono uppercase mb-1">SCHEME / INSTRUMENT NAME</label>
                <input
                  type="text"
                  required
                  value={schemeName}
                  onChange={(e) => setSchemeName(e.target.value)}
                  placeholder="e.g., UTI Nifty 50 Index Fund - Direct Plan - Growth"
                  className="poster-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono uppercase mb-1">FUND HOUSE / INSTITUTION</label>
                  <input
                    type="text"
                    required
                    value={fundHouse}
                    onChange={(e) => setFundHouse(e.target.value)}
                    placeholder="e.g., UTI Mutual Fund"
                    className="poster-input w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">FOLIO / ACCOUNT NUMBER</label>
                  <input
                    type="text"
                    required
                    value={folioNumber}
                    onChange={(e) => setFolioNumber(e.target.value)}
                    placeholder="e.g., 5091847291"
                    className="poster-input w-full px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-mono uppercase mb-1">ASSET TYPE</label>
                  <select
                    value={fundType}
                    onChange={(e) => setFundType(e.target.value as FundType)}
                    className="poster-input w-full px-2 py-2 text-sm font-mono"
                  >
                    {(['EQUITY', 'DEBT', 'LIQUID', 'FD', 'RD', 'EPF', 'PPF'] as FundType[]).map((ft) => (
                      <option key={ft} value={ft}>
                        {ft}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">CATEGORY</label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Index, Flexi Cap..."
                    className="poster-input w-full px-2.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">TX TYPE</label>
                  {modalKind === 'investment' ? (
                    <select
                      value={invTxType}
                      onChange={(e) => setInvTxType(e.target.value as InvestmentTransactionType)}
                      className="poster-input w-full px-2 py-2 text-sm font-mono"
                    >
                      <option value="SIP">SIP</option>
                      <option value="PURCHASE">PURCHASE</option>
                      <option value="SWITCH_IN">SWITCH IN</option>
                      <option value="OPENING_BALANCE">OPENING BAL</option>
                    </select>
                  ) : (
                    <select
                      value={redTxType}
                      onChange={(e) => setRedTxType(e.target.value as RedemptionTransactionType)}
                      className="poster-input w-full px-2 py-2 text-sm font-mono"
                    >
                      <option value="REDEMPTION">REDEMPTION</option>
                      <option value="SWITCH_OUT">SWITCH OUT</option>
                    </select>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-mono uppercase mb-1">AMOUNT (₹)</label>
                  <input
                    type="number"
                    required
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="poster-input w-full px-2.5 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">NAV (₹)</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={nav}
                    onChange={(e) => setNav(e.target.value)}
                    className="poster-input w-full px-2.5 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-mono uppercase mb-1">UNITS</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={units}
                    onChange={(e) => setUnits(e.target.value)}
                    placeholder="Auto"
                    className="poster-input w-full px-2.5 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-mono uppercase mb-1">
                  {modalKind === 'investment' ? 'NOTES' : 'REASON FOR REDEMPTION / SWITCH'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional annotation"
                  className="poster-input w-full px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="poster-btn-secondary px-4 text-xs uppercase"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="poster-btn-primary px-5 text-xs uppercase"
                >
                  {saving ? 'SAVING...' : editingId ? 'UPDATE ROW' : 'SAVE ROW'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
