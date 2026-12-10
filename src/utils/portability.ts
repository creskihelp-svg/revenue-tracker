import {
  SUPPORTED_CHAINS,
  type ChainId,
  type ClientSummary,
  type RevenueMethod,
  type SettingsConfig,
} from '../types/tracker';
import {
  saveClientsSnapshot,
  saveSettingsSnapshot,
  notifyOtherWindows,
} from './persistence';

export interface ImportSummaryResult {
  ok: boolean;
  importedClients: number;
  updatedClients: number;
  importedTrades: number;
  skipped: number;
  errors: string[];
  clients: ClientSummary[];
  settings: SettingsConfig;
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadFullBackupJson(): Promise<void> {
  const res = await fetch('/api/export');
  if (!res.ok) {
    throw new Error(`Export failed (HTTP ${res.status})`);
  }
  const text = await res.text();
  const dateTag = new Date().toISOString().slice(0, 10);
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  triggerFileDownload(blob, `vaultdesk-backup-${dateTag}.json`);
}

function csvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadClientsCsv(clients: ClientSummary[]): void {
  const headers = [
    'Client Name',
    'Chain ID',
    'Network',
    'Wallet Address',
    'Contact',
    'Total Trades',
    'Buy Volume (USD)',
    'Sell Volume (USD)',
    'Trading Volume (USD)',
    'Realized PnL (USD)',
    'Unrealized PnL (USD)',
    'Total PnL (USD)',
    'Revenue Method',
    'Commission / Cut (%)',
    'Fixed Fee (USD)',
    'Revenue Generated (USD)',
    'Monthly Revenue (USD)',
    'Registered At',
  ];

  const rows = clients.map((c) => [
    csvCell(c.name),
    csvCell(c.chain),
    csvCell(SUPPORTED_CHAINS[c.chain]?.name ?? c.chain),
    csvCell(c.wallet_address),
    csvCell(c.contact ?? ''),
    csvCell(c.total_trades),
    csvCell(c.buy_volume_usd.toFixed(2)),
    csvCell(c.sell_volume_usd.toFixed(2)),
    csvCell(c.trading_volume_usd.toFixed(2)),
    csvCell(c.realized_pnl_usd.toFixed(2)),
    csvCell(c.unrealized_pnl_usd === null ? '' : c.unrealized_pnl_usd.toFixed(2)),
    csvCell(c.total_pnl_usd.toFixed(2)),
    csvCell(c.revenue_method),
    csvCell(c.commission_pct),
    csvCell(c.fixed_fee_usd),
    csvCell(c.revenue_generated_usd.toFixed(2)),
    csvCell(c.monthly_revenue_usd.toFixed(2)),
    csvCell(c.created_at),
  ]);

  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const dateTag = new Date().toISOString().slice(0, 10);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerFileDownload(blob, `vaultdesk-clients-${dateTag}.csv`);
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

function parseCsvClients(text: string): Array<Record<string, unknown>> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (names: string[]) =>
    headers.findIndex((h) => names.some((n) => h === n));

  const nameIdx = idx(['client name', 'name']);
  const chainIdx = idx(['chain id', 'chain']);
  const networkIdx = idx(['network']);
  const addrIdx = idx(['wallet address', 'wallet_address', 'address']);
  const contactIdx = idx(['contact', 'contact information']);
  const methodIdx = idx(['revenue method', 'revenue_method', 'method']);
  const pctIdx = idx(['commission / cut (%)', 'commission_pct', 'commission', 'cut']);
  const fixedIdx = idx(['fixed fee (usd)', 'fixed_fee_usd', 'fixed_fee']);
  const createdIdx = idx(['registered at', 'created_at']);

  const chainIds = Object.keys(SUPPORTED_CHAINS) as ChainId[];
  const resolveChain = (rawChain: string, rawNetwork: string): ChainId => {
    const c = rawChain.trim().toLowerCase();
    if (chainIds.includes(c as ChainId)) return c as ChainId;
    const n = rawNetwork.trim().toLowerCase();
    const matched = chainIds.find(
      (id) =>
        SUPPORTED_CHAINS[id].name.toLowerCase() === n ||
        SUPPORTED_CHAINS[id].shortName.toLowerCase() === n
    );
    return matched ?? 'ethereum';
  };

  const resolveMethod = (raw: string): RevenueMethod | undefined => {
    const clean = raw.trim().toLowerCase();
    if (
      clean === 'final_pnl_cut' ||
      clean === 'volume_fee' ||
      clean === 'profit_share' ||
      clean === 'fixed_per_trade'
    ) {
      return clean;
    }
    return undefined;
  };

  const out: Array<Record<string, unknown>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const name = nameIdx >= 0 ? cols[nameIdx]?.trim() : '';
    const walletAddress = addrIdx >= 0 ? cols[addrIdx]?.trim() : '';
    if (!name || !walletAddress) continue;

    out.push({
      name,
      wallet_address: walletAddress,
      chain: resolveChain(
        chainIdx >= 0 ? cols[chainIdx] ?? '' : '',
        networkIdx >= 0 ? cols[networkIdx] ?? '' : ''
      ),
      contact: contactIdx >= 0 ? cols[contactIdx]?.trim() || null : null,
      revenue_method: methodIdx >= 0 ? resolveMethod(cols[methodIdx] ?? '') : undefined,
      commission_pct:
        pctIdx >= 0 && cols[pctIdx] !== '' ? Number(cols[pctIdx]) : undefined,
      fixed_fee_usd:
        fixedIdx >= 0 && cols[fixedIdx] !== '' ? Number(cols[fixedIdx]) : undefined,
      created_at:
        createdIdx >= 0 && cols[createdIdx]?.trim()
          ? cols[createdIdx].trim()
          : undefined,
    });
  }
  return out;
}

export async function importBackupFile(
  file: File,
  mode: 'merge' | 'replace'
): Promise<ImportSummaryResult> {
  const rawText = await file.text();
  let parsedData: unknown;

  if (file.name.toLowerCase().endsWith('.csv') || rawText.trimStart().startsWith('Client Name,')) {
    const clients = parseCsvClients(rawText);
    if (clients.length === 0) {
      throw new Error('Could not parse any client rows from that CSV file.');
    }
    parsedData = { clients };
  } else {
    try {
      parsedData = JSON.parse(rawText);
    } catch {
      throw new Error('Selected file is not valid JSON or CSV.');
    }
  }

  const res = await fetch('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, data: parsedData }),
  });

  const text = await res.text();
  let json: Partial<ImportSummaryResult> & { error?: string } = {};
  try {
    json = JSON.parse(text) as Partial<ImportSummaryResult> & { error?: string };
  } catch {
    throw new Error(`Import failed with HTTP ${res.status}`);
  }

  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Import failed (HTTP ${res.status})`);
  }

  if (Array.isArray(json.clients)) {
    saveClientsSnapshot(json.clients);
  }
  if (json.settings) {
    saveSettingsSnapshot(json.settings);
  }
  notifyOtherWindows('import_complete');

  return json as ImportSummaryResult;
}
