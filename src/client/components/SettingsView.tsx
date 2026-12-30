import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Download, FileSpreadsheet, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { AuthUser, CurrencyFormat, FolioGoalMappingDoc, GoalDoc } from '../../shared/types.ts';
import { api, type SettingsResponse } from '../api.ts';
import { ActionButtonContent, useSubmitLock } from '../loadingUX.tsx';

interface SettingsViewProps {
  settings: SettingsResponse;
  goals: GoalDoc[];
  folioMappings: FolioGoalMappingDoc[];
  currentUser?: AuthUser | null;
  onUpdateSettings: (patch: Partial<SettingsResponse>) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function SettingsView({
  settings,
  goals,
  folioMappings,
  currentUser,
  onUpdateSettings,
  onRefresh,
}: SettingsViewProps) {
  const router = useRouter();
  const [folioNumber, setFolioNumber] = useState('');
  const [schemeName, setSchemeName] = useState('');
  const [isin, setIsin] = useState('');
  const [defaultGoalId, setDefaultGoalId] = useState(goals[0]?._id ?? '');
  const [resetting, setResetting] = useState(false);
  const { isLocked: resetLocked, runLocked: runResetLocked } = useSubmitLock();
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingProfile, setDeletingProfile] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { isLocked: deleteLocked, runLocked: runDeleteLocked } = useSubmitLock();

  const handleDeleteProfile = () =>
    runDeleteLocked(async () => {
      if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
      setDeleteError(null);
      setDeletingProfile(true);
      try {
        await api.deleteAccount();
        router.replace('/login');
        router.refresh();
      } catch (err) {
        setDeleteError(err instanceof Error ? err.message : 'Unable to delete profile');
        setDeletingProfile(false);
      }
    });

  useEffect(() => {
    setDefaultGoalId((prev) =>
      prev && goals.some((g) => g._id === prev) ? prev : goals[0]?._id ?? ''
    );
  }, [goals]);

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

  const handleResetSeed = () =>
    runResetLocked(async () => {
      setResetting(true);
      try {
        await api.resetSeedData();
        await onRefresh();
      } finally {
        setResetting(false);
      }
    });

  return (
    <div className="w-full">
      {/* BAND 1: HEADER (HERO) */}
      <section className="poster-band bg-[var(--hero)] text-[var(--ink)]">
        <p className="font-mono text-xs uppercase tracking-wider">
          WORKSPACE PREFERENCES · EXPORT ARCHIVES · AUTO-TAG RULES
        </p>
        <h1 className="mt-1 poster-display text-4xl sm:text-6xl uppercase leading-none">
          SETTINGS
        </h1>
      </section>

      {/* BAND 2: SPLIT — PREFERENCES (PAPER) BESIDE EXPORT & BACKUP (YELLOW) */}
      <section className="w-full grid grid-cols-1 lg:grid-cols-2 border-b-[3px] border-[var(--ink)]">
        {/* Left: Preferences (Paper) */}
        <div className="bg-[var(--paper)] text-[var(--ink)] px-4 py-5 sm:px-8 sm:py-6 space-y-5">
          <h2 className="poster-section-title">PREFERENCES</h2>

          <div className="border-t-[3px] border-[var(--ink)]">
            <div className="py-4 border-b-2 border-[var(--ink)] flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-extrabold text-sm uppercase">INR NUMBER FORMAT</p>
                <p className="font-mono text-xs">LAKHS / CRORES COMPACT VS FULL DIGITS</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {(['COMPACT', 'FULL'] as CurrencyFormat[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onUpdateSettings({ currencyFormat: mode })}
                    className={`min-h-[44px] px-3.5 text-xs font-extrabold uppercase border-2 border-[var(--ink)] whitespace-nowrap ${
                      settings.currencyFormat === mode
                        ? 'bg-[var(--ink)] text-[var(--lime)]'
                        : 'bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--yellow)]'
                    }`}
                  >
                    {mode === 'COMPACT' ? '₹ L / CR' : '₹ FULL'}
                  </button>
                ))}
              </div>
            </div>

            <div className="py-4 border-b-2 border-[var(--ink)] flex items-center justify-between gap-4">
              <div>
                <p className="font-extrabold text-sm uppercase">DEFAULT DRIFT BAND (±%)</p>
                <p className="font-mono text-xs">TRIGGERS ANNUAL REBALANCE ALERTS</p>
              </div>
              <input
                type="number"
                min={1}
                max={20}
                value={settings.defaultDriftThreshold}
                onChange={(e) =>
                  onUpdateSettings({ defaultDriftThreshold: Number(e.target.value) || 5 })
                }
                aria-label="Default drift threshold percent"
                className="poster-input w-24 text-right px-3 py-1.5 font-mono text-sm"
              />
            </div>

            <div className="py-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-extrabold text-sm uppercase">CAMS AI MODEL</p>
                <p className="font-mono text-xs">DEFAULT MODEL FOR CAS STATEMENT EXTRACTION</p>
              </div>
              <select
                aria-label="Preferred AI model"
                value={settings.preferredModel}
                onChange={(e) => onUpdateSettings({ preferredModel: e.target.value })}
                className="poster-input px-3 py-1.5 font-mono text-xs"
              >
                <option value="gemini-4-hydrogen">Gemini Flash</option>
                <option value="gemini-3.5-flash-lite">Gemini Flash Lite</option>
              </select>
            </div>
          </div>
        </div>

        {/* Right: Export & Backup (Yellow) */}
        <div className="bg-[var(--yellow)] text-[var(--ink)] px-4 py-5 sm:px-8 sm:py-6 border-t-[3px] lg:border-t-0 lg:border-l-[3px] border-[var(--ink)] flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <h2 className="poster-section-title">EXPORT &amp; BACKUP</h2>

            <div className="space-y-3 border-t-[3px] border-[var(--ink)] pt-4">
              <a
                href="/api/export/xlsx"
                download
                className="flex items-center justify-between p-4 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] transition-colors"
              >
                <div>
                  <p className="font-extrabold text-sm uppercase">EXCEL WORKBOOK (.XLSX)</p>
                  <p className="font-mono text-xs mt-0.5">
                    GOALS, HOLDINGS, LEDGER &amp; SNAPSHOTS
                  </p>
                </div>
                <FileSpreadsheet className="w-5 h-5 shrink-0" />
              </a>

              <a
                href="/api/export/json"
                download
                className="flex items-center justify-between p-4 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--lime)] transition-colors"
              >
                <div>
                  <p className="font-extrabold text-sm uppercase">JSON BACKUP (.JSON)</p>
                  <p className="font-mono text-xs mt-0.5">FULL DATABASE ARCHIVE</p>
                </div>
                <Download className="w-5 h-5 shrink-0" />
              </a>
            </div>
          </div>

          <div className="pt-4 border-t-[3px] border-[var(--ink)] flex items-center justify-between gap-4">
            <div>
              <p className="font-extrabold text-sm uppercase">CLEAR WORKSPACE</p>
              <p className="font-mono text-xs">REMOVE ALL GOALS, HOLDINGS &amp; LEDGER ENTRIES</p>
            </div>
            <button
              type="button"
              disabled={resetting || resetLocked}
              onClick={handleResetSeed}
              className="poster-btn-ink inline-flex items-center gap-1.5 px-4 text-xs uppercase whitespace-nowrap shrink-0"
            >
              <ActionButtonContent
                busy={resetting || resetLocked}
                idleLabel="CLEAR ALL"
                busyLabel="CLEARING..."
                idleIcon={<RotateCcw className="w-3.5 h-3.5" />}
              />
            </button>
          </div>
        </div>
      </section>

      {/* BAND 3: FOLIO-TO-GOAL MAPPING RULES (MINT) */}
      <section className="poster-band bg-[var(--mint)] text-[var(--ink)] space-y-5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="poster-section-title">FOLIO → GOAL RULES</h2>
          <span className="font-mono text-xs uppercase">{folioMappings.length} RULES</span>
        </div>

        <form
          onSubmit={handleAddMapping}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs p-4 bg-[var(--paper)] border-[3px] border-[var(--ink)]"
        >
          <input
            type="text"
            required
            value={folioNumber}
            onChange={(e) => setFolioNumber(e.target.value)}
            placeholder="Folio Number"
            className="sm:col-span-2 poster-input px-3 py-1.5 font-mono"
          />
          <input
            type="text"
            required
            value={schemeName}
            onChange={(e) => setSchemeName(e.target.value)}
            placeholder="Scheme Name"
            className="sm:col-span-4 poster-input px-3 py-1.5"
          />
          <input
            type="text"
            value={isin}
            onChange={(e) => setIsin(e.target.value)}
            placeholder="ISIN (Optional)"
            className="sm:col-span-2 poster-input px-3 py-1.5 font-mono"
          />
          <select
            value={defaultGoalId}
            onChange={(e) => setDefaultGoalId(e.target.value)}
            aria-label="Default goal for folio"
            className="sm:col-span-3 poster-input px-3 py-1.5"
          >
            {goals.map((g) => (
              <option key={g._id} value={g._id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="sm:col-span-1 poster-btn-primary inline-flex items-center justify-center gap-1 px-3 text-xs uppercase"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            ADD
          </button>
        </form>

        {/* Mobile Card Layout for Folio Rules */}
        <div className="md:hidden border-t-[3px] border-[var(--ink)] divide-y-2 divide-[var(--ink)]">
          {folioMappings.length === 0 ? (
            <div className="py-8 text-center font-mono text-xs uppercase">
              NO FOLIO RULES SAVED YET.
            </div>
          ) : (
            folioMappings.map((m) => (
              <div key={m._id} className="py-3.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-extrabold uppercase">
                    FOLIO {m.folioNumber} → {goalMap.get(m.defaultGoalId) ?? m.defaultGoalId}
                  </div>
                  <div className="font-extrabold text-sm mt-0.5 leading-snug">{m.schemeName}</div>
                  {m.isin && <div className="font-mono text-[11px] uppercase">{m.isin}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteMapping(m._id)}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] shrink-0"
                  aria-label="Remove folio mapping"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto border-t-[3px] border-[var(--ink)]">
          <table className="w-full text-left border-collapse text-xs min-w-[640px]">
            <thead>
              <tr className="border-b-[3px] border-[var(--ink)] font-mono uppercase">
                <th className="py-3 pr-3">FOLIO NUMBER</th>
                <th className="py-3 px-3">SCHEME NAME</th>
                <th className="py-3 px-3">ISIN</th>
                <th className="py-3 px-3">DEFAULT GOAL</th>
                <th className="py-3 pl-3 text-right">REMOVE</th>
              </tr>
            </thead>
            <tbody>
              {folioMappings.map((m) => (
                <tr key={m._id} className="border-b-2 border-[var(--ink)]">
                  <td className="py-3 pr-3 font-mono font-extrabold whitespace-nowrap">
                    {m.folioNumber}
                  </td>
                  <td className="py-3 px-3 font-extrabold">{m.schemeName}</td>
                  <td className="py-3 px-3 font-mono whitespace-nowrap">{m.isin || '—'}</td>
                  <td className="py-3 px-3 font-extrabold uppercase whitespace-nowrap">
                    {goalMap.get(m.defaultGoalId) ?? m.defaultGoalId}
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteMapping(m._id)}
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)]"
                      aria-label="Remove folio mapping"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* DANGER ZONE: DELETE PROFILE & ALL DATA */}
      <section className="poster-band bg-[var(--yellow)] text-[var(--ink)] space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 shrink-0 text-[var(--loss)] mt-0.5" />
          <div>
            <h2 className="poster-section-title text-[var(--loss)]">DELETE PROFILE</h2>
            <p className="mt-1 font-mono text-xs uppercase">
              {currentUser?.email ? `${currentUser.email} · ` : ''}
              PERMANENTLY DELETES YOUR ACCOUNT, GOALS, HOLDINGS, SIP SCHEDULES, TRANSACTIONS, SNAPSHOTS, AND SETTINGS. THIS CANNOT BE UNDONE.
            </p>
          </div>
        </div>

        {deleteError && (
          <div
            role="alert"
            className="p-3 bg-[var(--paper)] border-2 border-[var(--loss)] font-mono text-xs text-[var(--loss)] font-bold uppercase"
          >
            ▼ {deleteError}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-end gap-3 pt-2 border-t-[3px] border-[var(--ink)]">
          <label className="block flex-1 max-w-xs">
            <span className="block font-mono text-[11px] font-extrabold uppercase mb-1">
              TYPE <strong>DELETE</strong> TO CONFIRM
            </span>
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              className="poster-input w-full px-3 py-2 font-mono text-sm uppercase"
            />
          </label>
          <button
            type="button"
            disabled={
              deleteConfirmText.trim().toUpperCase() !== 'DELETE' ||
              deletingProfile ||
              deleteLocked
            }
            onClick={handleDeleteProfile}
            className="min-h-[44px] px-5 border-[3px] border-[var(--ink)] bg-[var(--loss)] text-[var(--paper)] font-mono text-xs font-extrabold uppercase inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <ActionButtonContent
              busy={deletingProfile || deleteLocked}
              idleLabel="DELETE PROFILE & ALL DATA"
              busyLabel="DELETING..."
              idleIcon={<Trash2 className="w-4 h-4" />}
            />
          </button>
        </div>
      </section>
    </div>
  );
}
