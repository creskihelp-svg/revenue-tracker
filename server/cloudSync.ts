import { db, getAppSettings, queryAll, queryOne, setSetting } from './db.js';
import { syncClientById } from './analytics.js';
import { validateWalletAddress } from './validation.js';
import type {
  ChainId,
  ClientRow,
  RevenueMethod,
} from '../src/types/tracker.js';

const CLOUD_STATE_KEY = 'vaultdesk:state:v1';

interface CloudClientSnapshot {
  name: string;
  wallet_address: string;
  normalized_address: string;
  chain: ChainId;
  contact: string | null;
  commission_pct: number;
  revenue_method: RevenueMethod;
  fixed_fee_usd: number;
  created_at: string;
}

interface CloudDeletedSnapshot {
  normalized_address: string;
  chain: ChainId;
  deleted_at: string;
}

interface CloudVaultState {
  version: number;
  updatedAt: string;
  clients: CloudClientSnapshot[];
  deleted: CloudDeletedSnapshot[];
  settings: {
    default_revenue_method: RevenueMethod;
    default_commission_pct: number;
    default_fixed_fee_usd: number;
    sync_interval_seconds: number;
  };
}

let lastSyncedCloudVersion = 0;
let lastPullCheckedAt = 0;
let pullPromise: Promise<void> | null = null;

function getKvConfig(): { url: string; token: string } | null {
  const url =
    process.env.KV_REST_API_URL?.trim() ||
    process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    '';
  const token =
    process.env.KV_REST_API_TOKEN?.trim() ||
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    '';
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

export function isCloudStoreConfigured(): boolean {
  return getKvConfig() !== null;
}

async function kvCommand<T>(args: unknown[]): Promise<T | null> {
  const cfg = getKvConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`KV store returned HTTP ${res.status}`);
  }
  const json = (await res.json()) as { result?: T; error?: string };
  if (json.error) {
    throw new Error(json.error);
  }
  return json.result ?? null;
}

function applyCloudStateToSqlite(state: CloudVaultState): number[] {
  const newlyInsertedIds: number[] = [];

  if (state.settings) {
    if (
      state.settings.default_revenue_method === 'final_pnl_cut' ||
      state.settings.default_revenue_method === 'volume_fee' ||
      state.settings.default_revenue_method === 'profit_share' ||
      state.settings.default_revenue_method === 'fixed_per_trade'
    ) {
      setSetting('default_revenue_method', state.settings.default_revenue_method);
    }
    if (Number.isFinite(state.settings.default_commission_pct)) {
      setSetting(
        'default_commission_pct',
        String(state.settings.default_commission_pct)
      );
    }
    if (Number.isFinite(state.settings.default_fixed_fee_usd)) {
      setSetting(
        'default_fixed_fee_usd',
        String(state.settings.default_fixed_fee_usd)
      );
    }
    if (Number.isFinite(state.settings.sync_interval_seconds)) {
      setSetting(
        'sync_interval_seconds',
        String(state.settings.sync_interval_seconds)
      );
    }
  }

  const remoteClients = Array.isArray(state.clients) ? state.clients : [];
  const remoteKeySet = new Set(
    remoteClients.map((c) => `${c.normalized_address}:${c.chain}`)
  );

  // Sync deleted tombstones and remove clients that were deleted remotely
  const delTombstoneStmt = db.prepare(
    `INSERT INTO deleted_clients (normalized_address, chain, deleted_at)
     VALUES (?, ?, ?)
     ON CONFLICT(normalized_address, chain) DO UPDATE SET deleted_at = excluded.deleted_at`
  );
  for (const del of state.deleted ?? []) {
    delTombstoneStmt.run(del.normalized_address, del.chain, del.deleted_at);
  }

  const localClients = queryAll<ClientRow>('SELECT * FROM clients');
  const localByKey = new Map(
    localClients.map((c) => [`${c.normalized_address}:${c.chain}`, c])
  );

  for (const local of localClients) {
    const key = `${local.normalized_address}:${local.chain}`;
    if (!remoteKeySet.has(key)) {
      db.prepare('DELETE FROM clients WHERE id = ?').run(local.id);
    }
  }

  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO clients (
      name, wallet_address, normalized_address, chain, contact,
      commission_pct, revenue_method, fixed_fee_usd, created_at, sync_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'syncing')`
  );

  const updateStmt = db.prepare(
    `UPDATE clients
     SET name = ?, contact = ?, commission_pct = ?, revenue_method = ?, fixed_fee_usd = ?
     WHERE id = ?`
  );

  for (const item of remoteClients) {
    const validation = validateWalletAddress(item.wallet_address, item.chain);
    if (!validation.valid) continue;

    db.prepare(
      'DELETE FROM deleted_clients WHERE normalized_address = ? AND chain = ?'
    ).run(validation.normalized, item.chain);

    const key = `${validation.normalized}:${item.chain}`;
    const existing = localByKey.get(key);
    if (existing) {
      if (
        existing.name !== item.name ||
        existing.contact !== item.contact ||
        existing.commission_pct !== item.commission_pct ||
        existing.revenue_method !== item.revenue_method ||
        existing.fixed_fee_usd !== item.fixed_fee_usd
      ) {
        updateStmt.run(
          item.name,
          item.contact ?? null,
          item.commission_pct,
          item.revenue_method,
          item.fixed_fee_usd,
          existing.id
        );
      }
    } else {
      const info = insertStmt.run(
        item.name,
        item.wallet_address,
        validation.normalized,
        item.chain,
        item.contact ?? null,
        item.commission_pct,
        item.revenue_method,
        item.fixed_fee_usd,
        item.created_at
      );
      if (Number(info.changes) > 0) {
        newlyInsertedIds.push(Number(info.lastInsertRowid));
      }
    }
  }

  return newlyInsertedIds;
}

export async function pullCloudStateToDb(force = false): Promise<void> {
  if (!isCloudStoreConfigured()) return;

  const now = Date.now();
  if (!force && now - lastPullCheckedAt < 2500) {
    return;
  }

  if (pullPromise) {
    await pullPromise;
    return;
  }

  pullPromise = (async () => {
    try {
      const raw = await kvCommand<string>(['GET', CLOUD_STATE_KEY]);
      lastPullCheckedAt = Date.now();
      if (!raw) return;

      const parsed = JSON.parse(raw) as CloudVaultState;
      if (!parsed || typeof parsed.version !== 'number') return;

      const localCount =
        queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM clients')?.cnt ?? 0;

      if (parsed.version > lastSyncedCloudVersion || (localCount === 0 && parsed.clients.length > 0)) {
        const insertedIds = applyCloudStateToSqlite(parsed);
        lastSyncedCloudVersion = parsed.version;
        if (insertedIds.length > 0) {
          await Promise.allSettled(insertedIds.map((id) => syncClientById(id)));
        }
      }
    } catch {
      // Never block local operations if remote KV temporarily errors
    } finally {
      pullPromise = null;
    }
  })();

  await pullPromise;
}

export async function pushDbStateToCloud(): Promise<void> {
  if (!isCloudStoreConfigured()) return;

  try {
    const clients = queryAll<ClientRow>(
      'SELECT * FROM clients ORDER BY created_at DESC'
    ).map((c) => ({
      name: c.name,
      wallet_address: c.wallet_address,
      normalized_address: c.normalized_address,
      chain: c.chain,
      contact: c.contact ?? null,
      commission_pct: c.commission_pct,
      revenue_method: c.revenue_method,
      fixed_fee_usd: c.fixed_fee_usd,
      created_at: c.created_at,
    }));

    const deleted = queryAll<CloudDeletedSnapshot>(
      'SELECT normalized_address, chain, deleted_at FROM deleted_clients ORDER BY deleted_at DESC LIMIT 200'
    );

    const version = Math.max(Date.now(), lastSyncedCloudVersion + 1);
    const payload: CloudVaultState = {
      version,
      updatedAt: new Date().toISOString(),
      clients,
      deleted,
      settings: getAppSettings(),
    };

    await kvCommand(['SET', CLOUD_STATE_KEY, JSON.stringify(payload)]);
    lastSyncedCloudVersion = version;
    lastPullCheckedAt = Date.now();
  } catch {
    // Never fail primary mutation if cloud KV sync encounters a transient error
  }
}
