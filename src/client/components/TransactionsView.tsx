import React, { useMemo, useState } from 'react';
import { Edit3, Plus, Search, Trash2, X } from 'lucide-react';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type {
  CurrencyFormat,
  FundType,
  GoalDoc,
  InvestmentDoc,
  InvestmentTransactionType,
  RedemptionDoc,
  RedemptionTransactionType,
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
  const [search, setSearch] = useState('');

  // Modal state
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

  const filteredInvestments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return investments.filter((i) => {
      if (goalFilter !== 'ALL' && i.goalId !== goalFilter) return false;
      if (q) {
        const hay = `${i.schemeName} ${i.fundHouse} ${i.folioNumber} ${i.category} ${i.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [investments, goalFilter, search]);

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

  const totalInvAmount = filteredInvestments.reduce((s, i) => s + i.amount, 0);
  const totalRedAmount = filteredRedemptions.reduce((s, r) => s + r.amount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#14532D] dark:text-emerald-400">
            Activity & Cost Basis
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Transactions Ledger
          </h1>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
            Goal-tagged investment inflows and redemptions powering exact FIFO cost-basis tracking.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openCreateModal('investment')}
            className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Investment
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('redemption')}
            className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Redemption
          </button>
        </div>
      </div>

      {/* Controls */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] overflow-hidden">
        <div className="p-4 sm:px-6 border-b border-stone-200/80 dark:border-stone-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setLedgerTab('investments')}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                ledgerTab === 'investments'
                  ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Investments ({filteredInvestments.length})
            </button>
            <button
              type="button"
              onClick={() => setLedgerTab('redemptions')}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                ledgerTab === 'redemptions'
                  ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-100 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
            >
              Redemptions ({filteredRedemptions.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="text-stone-500 dark:text-stone-400 font-mono tabular-nums mr-1">
              Total: {formatINR(ledgerTab === 'investments' ? totalInvAmount : totalRedAmount, currencyFormat)}
            </span>

            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search scheme, folio..."
                className="w-full sm:w-44 min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] text-xs"
              />
            </div>

            <select
              aria-label="Filter transactions by goal"
              value={goalFilter}
              onChange={(e) => setGoalFilter(e.target.value)}
              className="min-h-[38px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-3 py-1.5 text-xs"
            >
              <option value="ALL">All Goals</option>
              {goals.map((g) => (
                <option key={g._id} value={g._id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-stone-200/80 dark:divide-stone-800">
          {ledgerTab === 'investments' ? (
            filteredInvestments.length === 0 ? (
              <p className="py-10 text-center text-sm text-stone-500">No investment transactions found.</p>
            ) : (
              filteredInvestments.map((inv) => (
                <div key={inv._id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                        {inv.schemeName}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        {formatDateShort(inv.date)} · {goalNameMap.get(inv.goalId) ?? 'Unassigned'} · {inv.transactionType}
                      </p>
                    </div>
                    <p className="text-sm font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100 shrink-0">
                      {formatINR(inv.amount, currencyFormat)}
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    <span>
                      {inv.units.toFixed(3)} units @ ₹{inv.nav.toFixed(2)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditInvestment(inv)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
                        aria-label="Edit investment"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteInvestment(inv._id)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500 hover:text-rose-600"
                        aria-label="Delete investment"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )
          ) : filteredRedemptions.length === 0 ? (
            <p className="py-10 text-center text-sm text-stone-500">
              No redemption or switch-out transactions recorded.
            </p>
          ) : (
            filteredRedemptions.map((red) => (
              <div key={red._id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                      {red.schemeName}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                      {formatDateShort(red.date)} · {goalNameMap.get(red.goalId) ?? 'Unassigned'} ·{' '}
                      <span className="text-amber-700 dark:text-amber-400">{red.transactionType}</span>
                    </p>
                  </div>
                  <p className="text-sm font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100 shrink-0">
                    {formatINR(red.amount, currencyFormat)}
                  </p>
                </div>
                <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
                  <span className="truncate pr-3">{red.reason || `${red.units.toFixed(3)} units`}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditRedemption(red)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
                      aria-label="Edit redemption"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRedemption(red._id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500 hover:text-rose-600"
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

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          {ledgerTab === 'investments' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] text-stone-500 dark:text-stone-400">
                  <th className="py-3 px-5 font-medium">Date</th>
                  <th className="py-3 px-3 font-medium">Goal</th>
                  <th className="py-3 px-3 font-medium">Scheme & Folio</th>
                  <th className="py-3 px-3 font-medium">Type · Tx</th>
                  <th className="py-3 px-3 font-medium text-right">Amount</th>
                  <th className="py-3 px-3 font-medium text-right">Units</th>
                  <th className="py-3 px-3 font-medium text-right">NAV</th>
                  <th className="py-3 px-3 font-medium">Source</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                {filteredInvestments.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-stone-500">
                      No investment transactions found.
                    </td>
                  </tr>
                ) : (
                  filteredInvestments.map((inv) => (
                    <tr key={inv._id} className="hover:bg-stone-50/70 dark:hover:bg-stone-900/30">
                      <td className="py-3 px-5 font-mono tabular-nums whitespace-nowrap text-stone-900 dark:text-stone-100">
                        {formatDateShort(inv.date)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-stone-700 dark:text-stone-300">
                        {goalNameMap.get(inv.goalId) ?? 'Unassigned'}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        <div className="font-medium text-stone-900 dark:text-stone-100 truncate">
                          {inv.schemeName}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400">
                          {inv.fundHouse} · Folio {inv.folioNumber}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-stone-600 dark:text-stone-400">
                        {inv.fundType} · {inv.transactionType}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-100">
                        {formatINR(inv.amount, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                        {inv.units.toFixed(4)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                        ₹{inv.nav.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-stone-500 dark:text-stone-400">
                        {inv.source === 'CAMS_AI' ? 'CAMS AI' : 'Manual'}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditInvestment(inv)}
                          className="p-1.5 text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
                          aria-label="Edit investment"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteInvestment(inv._id)}
                          className="p-1.5 text-stone-500 hover:text-rose-600"
                          aria-label="Delete investment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-stone-200 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] text-stone-500 dark:text-stone-400">
                  <th className="py-3 px-5 font-medium">Date</th>
                  <th className="py-3 px-3 font-medium">Goal</th>
                  <th className="py-3 px-3 font-medium">Scheme & Folio</th>
                  <th className="py-3 px-3 font-medium">Tx Type</th>
                  <th className="py-3 px-3 font-medium text-right">Proceeds</th>
                  <th className="py-3 px-3 font-medium text-right">Units</th>
                  <th className="py-3 px-3 font-medium text-right">NAV</th>
                  <th className="py-3 px-3 font-medium">Reason</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800/80">
                {filteredRedemptions.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-stone-500">
                      No redemption or switch-out transactions recorded.
                    </td>
                  </tr>
                ) : (
                  filteredRedemptions.map((red) => (
                    <tr key={red._id} className="hover:bg-stone-50/70 dark:hover:bg-stone-900/30">
                      <td className="py-3 px-5 font-mono tabular-nums whitespace-nowrap text-stone-900 dark:text-stone-100">
                        {formatDateShort(red.date)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-stone-700 dark:text-stone-300">
                        {goalNameMap.get(red.goalId) ?? 'Unassigned'}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        <div className="font-medium text-stone-900 dark:text-stone-100 truncate">
                          {red.schemeName}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400">
                          {red.fundHouse} · Folio {red.folioNumber}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-amber-700 dark:text-amber-400 font-medium">
                        {red.transactionType}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-100">
                        {formatINR(red.amount, currencyFormat)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                        {red.units.toFixed(4)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                        ₹{red.nav.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 max-w-[200px] truncate text-stone-500 dark:text-stone-400">
                        {red.reason || '—'}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditRedemption(red)}
                          className="p-1.5 text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
                          aria-label="Edit redemption"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRedemption(red._id)}
                          className="p-1.5 text-stone-500 hover:text-rose-600"
                          aria-label="Delete redemption"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingId ? 'Edit' : 'Add'}{' '}
                {modalKind === 'investment' ? 'Investment Inflow' : 'Redemption / Switch Out'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Goal
                  </label>
                  <select
                    value={goalId}
                    onChange={(e) => setGoalId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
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
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Scheme / Instrument Name
                </label>
                <input
                  type="text"
                  required
                  value={schemeName}
                  onChange={(e) => setSchemeName(e.target.value)}
                  placeholder="e.g., UTI Nifty 50 Index Fund - Direct Plan - Growth"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fund House / Institution
                  </label>
                  <input
                    type="text"
                    required
                    value={fundHouse}
                    onChange={(e) => setFundHouse(e.target.value)}
                    placeholder="e.g., UTI Mutual Fund"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Folio / Account Number
                  </label>
                  <input
                    type="text"
                    required
                    value={folioNumber}
                    onChange={(e) => setFolioNumber(e.target.value)}
                    placeholder="e.g., 5091847291"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Asset Type
                  </label>
                  <select
                    value={fundType}
                    onChange={(e) => setFundType(e.target.value as FundType)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-sm"
                  >
                    {(['EQUITY', 'DEBT', 'LIQUID', 'FD', 'EPF', 'PPF'] as FundType[]).map((ft) => (
                      <option key={ft} value={ft}>
                        {ft}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Index, Flexi Cap..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tx Type
                  </label>
                  {modalKind === 'investment' ? (
                    <select
                      value={invTxType}
                      onChange={(e) => setInvTxType(e.target.value as InvestmentTransactionType)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-sm"
                    >
                      <option value="SIP">SIP</option>
                      <option value="PURCHASE">Purchase</option>
                      <option value="SWITCH_IN">Switch In</option>
                      <option value="OPENING_BALANCE">Opening Balance</option>
                    </select>
                  ) : (
                    <select
                      value={redTxType}
                      onChange={(e) => setRedTxType(e.target.value as RedemptionTransactionType)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-sm"
                    >
                      <option value="REDEMPTION">Redemption</option>
                      <option value="SWITCH_OUT">Switch Out</option>
                    </select>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount (₹)
                  </label>
                  <input
                    type="number"
                    required
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    NAV (₹)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={nav}
                    onChange={(e) => setNav(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Units
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={units}
                    onChange={(e) => setUnits(e.target.value)}
                    placeholder="Auto from NAV"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {modalKind === 'investment' ? 'Notes' : 'Reason for Redemption / Switch'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional annotation"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 hover:bg-teal-800 text-white disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingId ? 'Update Row' : 'Save Row'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
