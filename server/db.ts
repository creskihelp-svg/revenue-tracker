import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RevenueMethod } from '../src/types/tracker.js';

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'vaultdesk-data')
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'vaultdesk.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    wallet_address TEXT NOT NULL,
    normalized_address TEXT NOT NULL,
    chain TEXT NOT NULL,
    contact TEXT,
    commission_pct REAL NOT NULL DEFAULT 0.5,
    revenue_method TEXT NOT NULL DEFAULT 'volume_fee',
    fixed_fee_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_synced_at TEXT,
    sync_status TEXT NOT NULL DEFAULT 'pending',
    sync_error TEXT,
    UNIQUE(normalized_address, chain)
  );

  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    tx_hash TEXT NOT NULL,
    log_index TEXT NOT NULL DEFAULT '0',
    chain TEXT NOT NULL,
    side TEXT NOT NULL CHECK(side IN ('BUY', 'SELL')),
    token_address TEXT NOT NULL,
    token_symbol TEXT NOT NULL,
    token_name TEXT NOT NULL,
    amount REAL NOT NULL,
    price_usd REAL,
    value_usd REAL,
    realized_pnl_usd REAL NOT NULL DEFAULT 0,
    timestamp TEXT NOT NULL,
    timestamp_ms INTEGER NOT NULL,
    explorer_url TEXT NOT NULL,
    counterparty TEXT,
    method TEXT,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    UNIQUE(client_id, tx_hash, log_index)
  );

  CREATE INDEX IF NOT EXISTS idx_trades_client_ts ON trades(client_id, timestamp_ms DESC);
  CREATE INDEX IF NOT EXISTS idx_trades_ts ON trades(timestamp_ms DESC);

  CREATE TABLE IF NOT EXISTS revenue_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    trade_id INTEGER NOT NULL,
    tx_hash TEXT NOT NULL,
    method TEXT NOT NULL,
    commission_pct REAL NOT NULL,
    basis_usd REAL NOT NULL,
    revenue_usd REAL NOT NULL,
    timestamp TEXT NOT NULL,
    month_key TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (trade_id) REFERENCES trades(id) ON DELETE CASCADE,
    UNIQUE(trade_id)
  );

  CREATE INDEX IF NOT EXISTS idx_revenue_month ON revenue_records(month_key);
  CREATE INDEX IF NOT EXISTS idx_revenue_client ON revenue_records(client_id);

  CREATE TABLE IF NOT EXISTS token_prices (
    cache_key TEXT PRIMARY KEY,
    price_usd REAL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS deleted_clients (
    normalized_address TEXT NOT NULL,
    chain TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (normalized_address, chain)
  );
`);

const defaultSettings: Record<string, string> = {
  default_revenue_method: 'volume_fee',
  default_commission_pct: '0.5',
  default_fixed_fee_usd: '5',
  sync_interval_seconds: '45',
};

const insertSettingStmt = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);

for (const [k, v] of Object.entries(defaultSettings)) {
  insertSettingStmt.run(k, v);
}

export function queryOne<T>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...(params as never[])) as unknown as T | undefined;
}

export function queryAll<T>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...(params as never[])) as unknown as T[];
}

export function getSetting(key: string): string {
  const row = queryOne<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    key
  );
  return row?.value ?? defaultSettings[key] ?? '';
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function getAppSettings(): {
  default_revenue_method: RevenueMethod;
  default_commission_pct: number;
  default_fixed_fee_usd: number;
  sync_interval_seconds: number;
} {
  const method = getSetting('default_revenue_method') as RevenueMethod;
  const parsedPct = Number.parseFloat(getSetting('default_commission_pct'));
  const pct = Number.isFinite(parsedPct) ? parsedPct : 0.5;
  const parsedFixed = Number.parseFloat(getSetting('default_fixed_fee_usd'));
  const fixed = Number.isFinite(parsedFixed) ? parsedFixed : 0;
  const interval = Math.max(
    15,
    Number.parseInt(getSetting('sync_interval_seconds'), 10) || 45
  );
  return {
    default_revenue_method:
      method === 'final_pnl_cut' ||
      method === 'profit_share' ||
      method === 'fixed_per_trade'
        ? method
        : 'volume_fee',
    default_commission_pct: pct,
    default_fixed_fee_usd: fixed,
    sync_interval_seconds: interval,
  };
}
