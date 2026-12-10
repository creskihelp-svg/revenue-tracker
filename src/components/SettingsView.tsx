import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Save,
  Upload,
} from 'lucide-react';
import type {
  ClientSummary,
  ProviderHealthStatus,
  RevenueMethod,
  SettingsConfig,
} from '../types/tracker';
import { saveSettingsSnapshot } from '../utils/persistence';
import {
  downloadClientsCsv,
  downloadFullBackupJson,
  importBackupFile,
  type ImportSummaryResult,
} from '../utils/portability';

interface SettingsViewProps {
  clients: ClientSummary[];
  providers: ProviderHealthStatus[];
  onSettingsSaved: () => void;
  onDataImported: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  clients,
  providers,
  onSettingsSaved,
  onDataImported,
}) => {
  const [settings, setSettings] = useState<SettingsConfig | null>(null);
  const [method, setMethod] = useState<RevenueMethod>('volume_fee');
  const [commissionPct, setCommissionPct] = useState('0.5');
  const [fixedFeeUsd, setFixedFeeUsd] = useState('5');
  const [intervalSec, setIntervalSec] = useState('45');
  const [applyToExisting, setApplyToExisting] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const [exportingJson, setExportingJson] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [portabilityError, setPortabilityError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportSummaryResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const json = (await res.json()) as SettingsConfig;
        setSettings(json);
        setMethod(json.default_revenue_method);
        setCommissionPct(String(json.default_commission_pct));
        setFixedFeeUsd(String(json.default_fixed_fee_usd));
        setIntervalSec(String(json.sync_interval_seconds));
      }
    })();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          default_revenue_method: method,
          default_commission_pct: Number(commissionPct),
          default_fixed_fee_usd: Number(fixedFeeUsd),
          sync_interval_seconds: Number(intervalSec),
          apply_to_existing_clients: applyToExisting,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as SettingsConfig;
        setSettings(json);
        saveSettingsSnapshot(json);
        setSavedNotice(true);
        setApplyToExisting(false);
        onSettingsSaved();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExportJson = async () => {
    setExportingJson(true);
    setPortabilityError(null);
    try {
      await downloadFullBackupJson();
    } catch (err) {
      setPortabilityError(
        err instanceof Error ? err.message : 'Failed to export backup file'
      );
    } finally {
      setExportingJson(false);
    }
  };

  const handleImportFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    setPortabilityError(null);
    setImportResult(null);
    try {
      const result = await importBackupFile(file, importMode);
      setImportResult(result);
      if (result.settings) {
        setMethod(result.settings.default_revenue_method);
        setCommissionPct(String(result.settings.default_commission_pct));
        setFixedFeeUsd(String(result.settings.default_fixed_fee_usd));
        setIntervalSec(String(result.settings.sync_interval_seconds));
      }
      onDataImported();
    } catch (err) {
      setPortabilityError(
        err instanceof Error ? err.message : 'Failed to import file'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="font-display text-xl font-semibold text-zinc-100">
          Settings &amp; Provider Configuration
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Configure global revenue calculation defaults, automatic sync cadence, and inspect server-side blockchain provider status.
        </p>
      </div>

      {/* Revenue & Sync Configuration Form */}
      <form
        onSubmit={handleSave}
        className="bg-[#101217] border border-[#1E222D] rounded-xl p-6 space-y-5"
      >
        <h2 className="font-display text-base font-semibold text-zinc-100">
          Default Revenue &amp; Sync Behavior
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Default Revenue Calculation Method
            </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as RevenueMethod)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
              >
                <option value="final_pnl_cut">Final PnL Cut (% of Net Final PnL)</option>
                <option value="volume_fee">Volume Commission (% of Trade Value)</option>
                <option value="profit_share">Per-Trade Profit Share (% of Winning Trades)</option>
                <option value="fixed_per_trade">Fixed Fee Per Trade (USD)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Automatic Wallet Sync Interval
              </label>
              <select
                value={intervalSec}
                onChange={(e) => setIntervalSec(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
              >
                <option value="15">Every 15 seconds</option>
                <option value="30">Every 30 seconds</option>
                <option value="45">Every 45 seconds</option>
                <option value="60">Every 1 minute</option>
                <option value="120">Every 2 minutes</option>
                <option value="300">Every 5 minutes</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                {method === 'final_pnl_cut'
                  ? 'Default Cut on Final PnL (%)'
                  : 'Default Commission / Profit Share (%)'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={commissionPct}
                onChange={(e) => setCommissionPct(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
              />
            </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Default Fixed Fee Per Trade (USD)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={fixedFeeUsd}
              onChange={(e) => setFixedFeeUsd(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={applyToExisting}
            onChange={(e) => setApplyToExisting(e.target.checked)}
            className="rounded border-[#2A3040] bg-[#090A0D]"
          />
          Apply these default revenue settings to all currently registered clients and recalculate historical revenue
        </label>

        <div className="flex items-center justify-between pt-2">
          <div>
            {savedNotice && (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Settings saved and applied
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save Configuration'}
          </button>
        </div>
      </form>

      {/* Data Backup, Export & Import */}
      <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
        <div className="p-5 border-b border-[#1E222D]">
          <h2 className="font-display text-base font-semibold text-zinc-100">
            Data Backup, Export &amp; Import
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Download all registered clients, historical trades, PnL &amp; revenue calculations, and settings as a portable backup file, or import a backup or CSV client list.
          </p>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 bg-[#090A0D] border border-[#1E222D] rounded-lg flex flex-col justify-between gap-4">
              <div>
                <h3 className="text-xs font-semibold text-zinc-100">
                  Full Workspace Backup (.json)
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Includes every client wallet, commission config, complete trade history, revenue ledgers, and app settings.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleExportJson()}
                disabled={exportingJson}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingJson ? 'Preparing Backup…' : 'Export Full Backup (.json)'}
              </button>
            </div>

            <div className="p-4 bg-[#090A0D] border border-[#1E222D] rounded-lg flex flex-col justify-between gap-4">
              <div>
                <h3 className="text-xs font-semibold text-zinc-100">
                  Client Summary Sheet (.csv)
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Spreadsheet-ready export of client names, networks, wallet addresses, volume, PnL, and generated revenue.
                </p>
              </div>
              <button
                type="button"
                onClick={() => downloadClientsCsv(clients)}
                disabled={clients.length === 0}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#12151C] hover:bg-[#191D27] border border-[#232836] text-zinc-200 rounded-lg transition-colors disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export Clients CSV ({clients.length})
              </button>
            </div>
          </div>

          <div className="p-4 bg-[#090A0D] border border-[#1E222D] rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-zinc-100">
                  Import Backup or Client List (.json / .csv)
                </h3>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Restore a VaultDesk JSON backup with full trade history or bulk-import client wallets from JSON or CSV.
                </p>
              </div>

              <div className="inline-flex rounded-lg border border-[#232836] bg-[#101217] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    importMode === 'merge'
                      ? 'bg-[#1D2230] text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Merge with Existing
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    importMode === 'replace'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Replace All
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-zinc-500">
                {importMode === 'merge'
                  ? 'Merge adds new clients & trades and updates matching wallets without removing other existing clients.'
                  : 'Replace clears current workspace clients, trades, and ledgers before restoring the selected file.'}
              </span>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.csv,application/json,text/csv"
                onChange={(e) => void handleImportFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#12151C] hover:bg-[#191D27] border border-[#232836] text-zinc-100 rounded-lg transition-colors disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing ? 'Importing…' : 'Choose File & Import'}
              </button>
            </div>

            {portabilityError && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg flex items-start gap-2 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{portabilityError}</span>
              </div>
            )}

            {importResult && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg space-y-1 text-xs text-emerald-300">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Import complete: {importResult.importedClients} added,{' '}
                    {importResult.updatedClients} updated,{' '}
                    {importResult.importedTrades} trade(s) restored
                    {importResult.skipped > 0
                      ? `, ${importResult.skipped} skipped`
                      : ''}
                    .
                  </span>
                </div>
                {importResult.errors.length > 0 && (
                  <ul className="pl-6 list-disc text-[11px] text-amber-300 space-y-0.5">
                    {importResult.errors.map((errMsg, idx) => (
                      <li key={idx}>{errMsg}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Blockchain Provider & Environment Key Status */}
      <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
        <div className="p-5 border-b border-[#1E222D]">
          <h2 className="font-display text-base font-semibold text-zinc-100">
            Blockchain Data Provider Status
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Private API keys are read strictly on the server via environment variables (<code className="font-mono text-zinc-300">.env</code> / AI Studio Secrets) and never exposed to the browser.
          </p>
        </div>

        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 border-b border-[#1E222D] text-xs">
          <div className="p-3 bg-[#090A0D] border border-[#1E222D] rounded-lg flex items-center justify-between">
            <span className="font-mono text-zinc-300">ETHERSCAN_API_KEY</span>
            <span
              className={
                settings?.env_status.hasEtherscanKey
                  ? 'text-emerald-400'
                  : 'text-zinc-500'
              }
            >
              {settings?.env_status.hasEtherscanKey ? 'Configured' : 'Optional (Not set)'}
            </span>
          </div>
          <div className="p-3 bg-[#090A0D] border border-[#1E222D] rounded-lg flex items-center justify-between">
            <span className="font-mono text-zinc-300">HELIUS_API_KEY</span>
            <span
              className={
                settings?.env_status.hasHeliusKey
                  ? 'text-emerald-400'
                  : 'text-zinc-500'
              }
            >
              {settings?.env_status.hasHeliusKey ? 'Configured' : 'Optional (Not set)'}
            </span>
          </div>
          <div className="p-3 bg-[#090A0D] border border-[#1E222D] rounded-lg flex items-center justify-between">
            <span className="font-mono text-zinc-300">ALCHEMY_API_KEY</span>
            <span
              className={
                settings?.env_status.hasAlchemyKey
                  ? 'text-emerald-400'
                  : 'text-zinc-500'
              }
            >
              {settings?.env_status.hasAlchemyKey ? 'Configured' : 'Optional (Not set)'}
            </span>
          </div>
          <div className="p-3 bg-[#090A0D] border border-[#1E222D] rounded-lg flex items-center justify-between">
            <span className="font-mono text-zinc-300">SOLANA_RPC_URL</span>
            <span
              className={
                settings?.env_status.hasCustomSolanaRpc
                  ? 'text-emerald-400'
                  : 'text-zinc-500'
              }
            >
              {settings?.env_status.hasCustomSolanaRpc
                ? 'Custom RPC Set'
                : 'Using Mainnet Public RPC'}
            </span>
          </div>
          <div className="p-3 bg-[#090A0D] border border-[#1E222D] rounded-lg flex items-center justify-between sm:col-span-2">
            <span className="font-mono text-zinc-300">KV_REST_API_URL (Cross-Device Sync)</span>
            <span
              className={
                settings?.env_status.hasCloudKvSync
                  ? 'text-emerald-400'
                  : 'text-zinc-500'
              }
            >
              {settings?.env_status.hasCloudKvSync
                ? 'Active across all browsers & devices'
                : 'Optional (Add Vercel KV / Upstash Redis for cross-device Vercel sync)'}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                <th className="py-3 px-4">Network</th>
                <th className="py-3 px-4">Active Provider</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Connection Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#181B24] text-xs">
              {providers.map((p) => (
                <tr key={p.chain}>
                  <td className="py-3 px-4 font-medium text-zinc-100 whitespace-nowrap">
                    {p.chainName}
                  </td>
                  <td className="py-3 px-4 font-mono text-zinc-300 whitespace-nowrap">
                    {p.provider}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={
                        p.status === 'operational'
                          ? 'text-emerald-400'
                          : p.status === 'requires_key' || p.status === 'rate_limited'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                      }
                    >
                      {p.status === 'operational'
                        ? 'Operational'
                        : p.status === 'requires_key'
                          ? 'Key Required'
                          : p.status === 'rate_limited'
                            ? 'Rate Limited'
                            : 'Degraded'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-zinc-400">{p.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
