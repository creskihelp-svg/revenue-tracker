import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { SUPPORTED_CHAINS, type ClientSummary } from '../types/tracker';
import {
  formatRelativeTime,
  formatSignedUsd,
  formatUsd,
  shortenAddress,
} from '../utils/format';
import {
  downloadClientsCsv,
  downloadFullBackupJson,
  importBackupFile,
} from '../utils/portability';

interface ClientListTableProps {
  clients: ClientSummary[];
  onSelectClient: (clientId: number) => void;
  onRegisterClick: () => void;
  onSyncClient?: (clientId: number) => Promise<void>;
  onDataImported?: () => void;
  loading?: boolean;
  title?: string;
}

export const ClientListTable: React.FC<ClientListTableProps> = ({
  clients,
  onSelectClient,
  onRegisterClick,
  onSyncClient,
  onDataImported,
  loading = false,
  title = 'Client List & PnL',
}) => {
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [exportingJson, setExportingJson] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleCopy = (e: React.MouseEvent, id: number, address: string) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(address);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleSync = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    if (!onSyncClient) return;
    setSyncingId(id);
    try {
      await onSyncClient(id);
    } finally {
      setSyncingId(null);
    }
  };

  const handleExportJson = async () => {
    setExportingJson(true);
    setNotice(null);
    try {
      await downloadFullBackupJson();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Export failed',
      });
    } finally {
      setExportingJson(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    setNotice(null);
    try {
      const result = await importBackupFile(file, 'merge');
      setNotice({
        type: 'success',
        message: `Imported ${result.importedClients} new client(s), updated ${result.updatedClients}, restored ${result.importedTrades} trade(s).`,
      });
      onDataImported?.();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Import failed',
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
      <div className="p-5 border-b border-[#1E222D] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-zinc-100">
            {title}
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Click any client row to inspect trade history, PnL curve, and token exposure
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv,application/json,text/csv"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => void handleExportJson()}
            disabled={exportingJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#12151C] hover:bg-[#191D27] border border-[#232836] text-zinc-200 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
            title="Export full workspace backup (.json)"
          >
            <Download className="w-3.5 h-3.5" />
            {exportingJson ? 'Exporting…' : 'Export Backup'}
          </button>

          <button
            type="button"
            onClick={() => downloadClientsCsv(clients)}
            disabled={clients.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#12151C] hover:bg-[#191D27] border border-[#232836] text-zinc-200 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
            title="Export client list & PnL summary (.csv)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#12151C] hover:bg-[#191D27] border border-[#232836] text-zinc-200 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
            title="Import JSON backup or CSV client list (merges with existing clients)"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'Importing…' : 'Import'}
          </button>

          <button
            type="button"
            onClick={onRegisterClick}
            className="px-3.5 py-1.5 text-xs font-medium bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors whitespace-nowrap shrink-0"
          >
            Add Client
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-5 py-2.5 border-b border-[#1E222D] flex items-center justify-between gap-3 text-xs ${
            notice.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-300'
              : 'bg-rose-500/10 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{notice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 opacity-75 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading && clients.length === 0 ? (
        <div className="p-5 space-y-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-11 bg-[#151821] rounded-md animate-pulse" />
          ))}
        </div>
      ) : clients.length === 0 ? (
        <div className="p-10 text-center">
          <p className="text-sm font-medium text-zinc-300">
            No registered clients
          </p>
          <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
            Add a client wallet address to start monitoring on-chain swaps, realized and unrealized PnL, and commission revenue.
          </p>
          <button
            type="button"
            onClick={onRegisterClick}
            className="mt-4 px-4 py-2 text-xs font-medium bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors"
          >
            Register Client
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                <th className="py-3 px-4 whitespace-nowrap">Client Name</th>
                <th className="py-3 px-4 whitespace-nowrap">Wallet Address</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Trades</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Trading Volume</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Realized PnL</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Unrealized PnL</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total PnL</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Revenue Generated</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Sync</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#181B24] text-xs">
              {clients.map((client) => {
                const chainMeta = SUPPORTED_CHAINS[client.chain];
                const isSyncing = syncingId === client.id || client.sync_status === 'syncing';
                return (
                  <tr
                    key={client.id}
                    onClick={() => onSelectClient(client.id)}
                    className="hover:bg-[#151821] cursor-pointer transition-colors group"
                  >
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-zinc-100 group-hover:text-emerald-400 transition-colors">
                          {client.name}
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {chainMeta?.name}
                        </span>
                      </div>
                      {client.sync_status === 'error' && client.sync_error && (
                        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-400 max-w-[260px] truncate">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span className="truncate">{client.sync_error}</span>
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 font-mono text-zinc-400">
                        <span>{shortenAddress(client.wallet_address, 6, 4)}</span>
                        <button
                          type="button"
                          onClick={(e) => handleCopy(e, client.id, client.wallet_address)}
                          className="p-1 text-zinc-500 hover:text-zinc-200 rounded transition-colors"
                          aria-label={`Copy address for ${client.name}`}
                        >
                          {copiedId === client.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-zinc-200 whitespace-nowrap">
                      {client.total_trades}
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-zinc-200 whitespace-nowrap">
                      {formatUsd(client.trading_volume_usd)}
                    </td>

                    <td
                      className={`py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        client.realized_pnl_usd > 0
                          ? 'text-emerald-400'
                          : client.realized_pnl_usd < 0
                            ? 'text-rose-400'
                            : 'text-zinc-400'
                      }`}
                    >
                      {formatSignedUsd(client.realized_pnl_usd)}
                    </td>

                    <td
                      className={`py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        client.unrealized_pnl_usd === null
                          ? 'text-zinc-500'
                          : client.unrealized_pnl_usd > 0
                            ? 'text-emerald-400'
                            : client.unrealized_pnl_usd < 0
                              ? 'text-rose-400'
                              : 'text-zinc-400'
                      }`}
                    >
                      {client.unrealized_pnl_usd === null
                        ? 'Unavailable'
                        : formatSignedUsd(client.unrealized_pnl_usd)}
                    </td>

                    <td
                      className={`py-3.5 px-4 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                        client.total_pnl_usd > 0
                          ? 'text-emerald-400'
                          : client.total_pnl_usd < 0
                            ? 'text-rose-400'
                            : 'text-zinc-300'
                      }`}
                    >
                      {formatSignedUsd(client.total_pnl_usd)}
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-zinc-100 whitespace-nowrap">
                      <div>{formatUsd(client.revenue_generated_usd)}</div>
                      <div className="text-[11px] text-zinc-500">
                        {client.revenue_method === 'final_pnl_cut'
                          ? `${client.commission_pct}% Final PnL`
                          : client.revenue_method === 'fixed_per_trade'
                            ? `${formatUsd(client.fixed_fee_usd)}/trade`
                            : client.revenue_method === 'profit_share'
                              ? `${client.commission_pct}% Profit`
                              : `${client.commission_pct}% Vol`}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <span className="text-[11px] font-mono text-zinc-500">
                          {formatRelativeTime(client.last_synced_at)}
                        </span>
                        {onSyncClient && (
                          <button
                            type="button"
                            onClick={(e) => void handleSync(e, client.id)}
                            disabled={isSyncing}
                            className="p-1 text-zinc-400 hover:text-zinc-100 rounded transition-colors disabled:opacity-50"
                            aria-label={`Sync ${client.name}`}
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                            />
                          </button>
                        )}
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 transition-colors" />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
