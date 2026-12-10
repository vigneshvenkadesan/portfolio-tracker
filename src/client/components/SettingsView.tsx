import React, { useState } from 'react';
import { Download, FileSpreadsheet, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { CurrencyFormat, FolioGoalMappingDoc, GoalDoc } from '../../shared/types.ts';
import { api, type SettingsResponse } from '../api.ts';

interface SettingsViewProps {
  settings: SettingsResponse;
  goals: GoalDoc[];
  folioMappings: FolioGoalMappingDoc[];
  onUpdateSettings: (patch: Partial<SettingsResponse>) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function SettingsView({
  settings,
  goals,
  folioMappings,
  onUpdateSettings,
  onRefresh,
}: SettingsViewProps) {
  const [folioNumber, setFolioNumber] = useState('');
  const [schemeName, setSchemeName] = useState('');
  const [isin, setIsin] = useState('');
  const [defaultGoalId, setDefaultGoalId] = useState(goals[0]?._id ?? '');
  const [resetting, setResetting] = useState(false);

  const goalMap = new Map(goals.map((g) => [g._id, g.name]));

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folioNumber.trim() || !schemeName.trim() || !defaultGoalId) return;
    await api.upsertFolioMapping({
      folioNumber: folioNumber.trim(),
      schemeName: schemeName.trim(),
      isin: isin.trim(),
      defaultGoalId,
      accountHolder: 'Primary',
    });
    setFolioNumber('');
    setSchemeName('');
    setIsin('');
    await onRefresh();
  };

  const handleDeleteMapping = async (id: string) => {
    await api.deleteFolioMapping(id);
    await onRefresh();
  };

  const handleResetSeed = async () => {
    setResetting(true);
    try {
      await api.resetSeedData();
      await onRefresh();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#14532D] dark:text-emerald-400">
          Workspace Configuration
        </p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-display font-semibold tracking-tight text-stone-900 dark:text-stone-50">
          Preferences & Data Portability
        </h1>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
          Configure INR display precision, rebalancing thresholds, CAMS folio-to-goal auto-mapping rules, and full Excel / JSON backups.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Display & Engine Settings */}
        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 space-y-5">
          <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
            Workspace Preferences
          </h2>

          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-stone-800">
              <div>
                <p className="font-medium text-stone-900 dark:text-stone-100">INR Formatting Mode</p>
                <p className="text-stone-500 dark:text-stone-400 mt-0.5">
                  Switch between Lakhs/Crores compact readability and full Indian comma digits.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl shrink-0">
                {(['COMPACT', 'FULL'] as CurrencyFormat[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onUpdateSettings({ currencyFormat: mode })}
                    className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      settings.currencyFormat === mode
                        ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-100 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    {mode === 'COMPACT' ? '₹ L / Cr' : '₹ Full'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-stone-800">
              <div>
                <p className="font-medium text-stone-900 dark:text-stone-100">Color Theme</p>
                <p className="text-stone-500 dark:text-stone-400 mt-0.5">
                  Warm editorial light or deep forest dark workspace surface.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl shrink-0">
                {(['light', 'dark'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onUpdateSettings({ theme: t })}
                    className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg capitalize transition-colors ${
                      settings.theme === t
                        ? 'bg-white dark:bg-[#18221E] text-stone-900 dark:text-stone-100 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-stone-800">
              <div>
                <p className="font-medium text-stone-900 dark:text-stone-100">
                  Default Rebalance Drift Threshold
                </p>
                <p className="text-stone-500 dark:text-stone-400 mt-0.5">
                  Alert threshold (%) when actual Equity drifts from the annual glide path.
                </p>
              </div>
              <input
                type="number"
                min={1}
                max={20}
                value={settings.defaultDriftThreshold}
                onChange={(e) =>
                  onUpdateSettings({ defaultDriftThreshold: Number(e.target.value) || 5 })
                }
                className="w-20 min-h-[38px] text-right rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-stone-900 dark:text-stone-100">
                  Default CAMS AI Extraction Model
                </p>
                <p className="text-stone-500 dark:text-stone-400 mt-0.5">
                  Server-side Gemini model used for structured CAS PDF parsing.
                </p>
              </div>
              <select
                value={settings.preferredModel}
                onChange={(e) => onUpdateSettings({ preferredModel: e.target.value })}
                className="min-h-[38px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#0E1412] px-2.5 py-1.5 text-xs"
              >
                <option value="gemini-4-hydrogen">Gemini Flash (Recommended)</option>
                <option value="gemini-3.5-flash-lite">Gemini Flash Lite (Fastest)</option>
              </select>
            </div>
          </div>
        </section>

        {/* Export & Data Management */}
        <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] p-6 space-y-5">
          <div>
            <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
              Export & Backup
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
              Download your complete goal-segregated ledger, glide paths, and annual audit snapshots.
            </p>
          </div>

          <div className="space-y-3">
            <a
              href="/api/export/xlsx"
              download
              className="flex items-center justify-between p-4 rounded-2xl border border-stone-200 dark:border-stone-800 hover:border-[#14532D] dark:hover:border-emerald-600 transition-colors"
            >
              <div>
                <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                  Export Multi-Sheet Excel Workbook (.xlsx)
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                  Includes Holdings, Goals, Investments, Redemptions, Annual Snapshots, and Folio Mappings.
                </p>
              </div>
              <FileSpreadsheet className="w-5 h-5 text-[#14532D] dark:text-emerald-400 shrink-0" />
            </a>

            <a
              href="/api/export/json"
              download
              className="flex items-center justify-between p-4 rounded-2xl border border-stone-200 dark:border-stone-800 hover:border-[#14532D] dark:hover:border-emerald-600 transition-colors"
            >
              <div>
                <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                  Export Full Collection JSON Backup (.json)
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                  Portable backup of all 7 MongoDB collections for archival or migration.
                </p>
              </div>
              <Download className="w-5 h-5 text-stone-500 dark:text-stone-400 shrink-0" />
            </a>
          </div>

          <div className="pt-4 border-t border-stone-200/80 dark:border-stone-800 flex items-center justify-between gap-4">
            <div className="text-xs text-stone-500 dark:text-stone-400">
              Restore the default sample wealth goals, folios, and annual snapshots.
            </div>
            <button
              type="button"
              disabled={resetting}
              onClick={handleResetSeed}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {resetting ? 'Resetting...' : 'Reset Sample Data'}
            </button>
          </div>
        </section>
      </div>

      {/* Folio-to-Goal Mapping Rules */}
      <section className="rounded-3xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#121916] overflow-hidden">
        <div className="p-6 border-b border-stone-200/80 dark:border-stone-800">
          <h2 className="text-base font-display font-semibold text-stone-900 dark:text-stone-50">
            Folio → Goal Auto-Mapping Rules
          </h2>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            Future CAMS AI imports automatically tag extracted transactions using these folio rules.
          </p>
        </div>

        <form
          onSubmit={handleAddMapping}
          className="p-4 sm:px-6 border-b border-stone-200/80 dark:border-stone-800 bg-[#FAF9F6] dark:bg-[#0E1412] grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs"
        >
          <input
            type="text"
            required
            value={folioNumber}
            onChange={(e) => setFolioNumber(e.target.value)}
            placeholder="Folio Number"
            className="sm:col-span-2 min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-3 py-1.5 font-mono"
          />
          <input
            type="text"
            required
            value={schemeName}
            onChange={(e) => setSchemeName(e.target.value)}
            placeholder="Scheme Name"
            className="sm:col-span-4 min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-3 py-1.5"
          />
          <input
            type="text"
            value={isin}
            onChange={(e) => setIsin(e.target.value)}
            placeholder="ISIN (Optional)"
            className="sm:col-span-2 min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-3 py-1.5 font-mono"
          />
          <select
            value={defaultGoalId}
            onChange={(e) => setDefaultGoalId(e.target.value)}
            className="sm:col-span-3 min-h-[40px] rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#121916] px-3 py-1.5"
          >
            {goals.map((g) => (
              <option key={g._id} value={g._id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="sm:col-span-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-[#14532D] hover:bg-[#0F3F22] dark:bg-emerald-600 text-white font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Folio Number</th>
                <th className="py-2.5 px-3 font-medium">Scheme Name</th>
                <th className="py-2.5 px-3 font-medium">ISIN</th>
                <th className="py-2.5 px-3 font-medium">Default Goal</th>
                <th className="py-2.5 px-4 font-medium text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {folioMappings.map((m) => (
                <tr key={m._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-slate-100">
                    {m.folioNumber}
                  </td>
                  <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200">{m.schemeName}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                    {m.isin || '—'}
                  </td>
                  <td className="py-2.5 px-3 font-medium text-teal-700 dark:text-teal-400">
                    {goalMap.get(m.defaultGoalId) ?? m.defaultGoalId}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteMapping(m._id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      aria-label="Remove folio mapping"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
