import express, { type NextFunction, type Request, type Response } from 'express';
import { db, getAppSettings, queryAll, queryOne, setSetting } from './db.js';
import { validateWalletAddress } from './validation.js';
import {
  isCloudStoreConfigured,
  pullCloudStateToDb,
  pushDbStateToCloud,
} from './cloudSync.js';
import {
  buildRevenueSeries,
  getAllClientSummaries,
  getClientAnalyticsById,
  getProviderStatuses,
  recomputeClientLedger,
  syncClientById,
} from './analytics.js';
import type {
  ChainId,
  ClientRow,
  RevenueMethod,
  RevenueRecord,
  TradeRecord,
} from '../src/types/tracker.js';

export const app = express();
app.use(express.json());

// Server-Sent Events (SSE) clients for real-time dashboard updates
const sseClients = new Set<Response>();
let lastGlobalSyncAt: string | null = null;
let isSyncLoopRunning = false;
let syncTimer: ReturnType<typeof setInterval> | null = null;

function broadcastEvent(event: string, payload: unknown): void {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

export async function runGlobalSync(trigger = 'scheduled'): Promise<{
  syncedClients: number;
  newTrades: number;
}> {
  if (isSyncLoopRunning) {
    return { syncedClients: 0, newTrades: 0 };
  }
  isSyncLoopRunning = true;
  let newTrades = 0;
  let syncedClients = 0;

  try {
    const clients = queryAll<{ id: number }>(
      'SELECT id FROM clients ORDER BY last_synced_at ASC'
    );

    for (const c of clients) {
      const res = await syncClientById(c.id);
      syncedClients++;
      newTrades += res.inserted;
      // Polite pause between wallets to avoid hitting public RPC rate limits
      await new Promise((r) => setTimeout(r, 250));
    }

    lastGlobalSyncAt = new Date().toISOString();
    broadcastEvent('sync_complete', {
      trigger,
      syncedClients,
      newTrades,
      lastGlobalSyncAt,
    });
  } finally {
    isSyncLoopRunning = false;
  }

  return { syncedClients, newTrades };
}

export function restartSyncScheduler(): void {
  if (process.env.VERCEL) return;
  if (syncTimer) {
    clearInterval(syncTimer);
  }
  const { sync_interval_seconds } = getAppSettings();
  syncTimer = setInterval(() => {
    void runGlobalSync('scheduled');
  }, sync_interval_seconds * 1000);
}

// SSE stream endpoint
app.get('/api/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(
    `event: connected\ndata: ${JSON.stringify({ lastGlobalSyncAt, isSyncing: isSyncLoopRunning })}\n\n`
  );

  // On serverless platforms (Vercel), avoid holding an infinite open connection
  if (process.env.VERCEL) {
    res.write('retry: 20000\n\n');
    res.end();
    return;
  }

  sseClients.add(res);
  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// Health & provider connection statuses
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    lastGlobalSyncAt,
    isSyncing: isSyncLoopRunning,
    providers: getProviderStatuses(),
  });
});

// Dashboard overview endpoint
app.get('/api/dashboard', async (req: Request, res: Response) => {
  try {
    await pullCloudStateToDb();
    const periodParam = String(req.query.period || 'monthly');
    const period =
      periodParam === 'weekly' || periodParam === 'yearly'
        ? periodParam
        : 'monthly';

    const clients = await getAllClientSummaries();
    const deletedRows = queryAll<{ normalized_address: string; chain: string }>(
      'SELECT normalized_address, chain FROM deleted_clients'
    );
    const deletedKeys = deletedRows.map(
      (d) => `${d.normalized_address}:${d.chain}`
    );
    const currentMonthKey = new Date().toISOString().slice(0, 7);
    const prevDate = new Date();
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevMonthKey = prevDate.toISOString().slice(0, 7);

    const revTotals = queryOne<{
      all_time: number;
      current_month: number;
      prev_month: number;
    }>(
      `SELECT
        COALESCE(SUM(revenue_usd), 0) as all_time,
        COALESCE(SUM(CASE WHEN month_key = ? THEN revenue_usd ELSE 0 END), 0) as current_month,
        COALESCE(SUM(CASE WHEN month_key = ? THEN revenue_usd ELSE 0 END), 0) as prev_month
      FROM revenue_records`,
      currentMonthKey,
      prevMonthKey
    )!;

    const recentTrades = queryAll<TradeRecord>(
      `SELECT t.*, c.name as client_name, c.wallet_address, r.revenue_usd
       FROM trades t
       JOIN clients c ON c.id = t.client_id
       LEFT JOIN revenue_records r ON r.trade_id = t.id
       ORDER BY t.timestamp_ms DESC, t.id DESC
       LIMIT 50`
    );

    const totalAllTimeRevenueUsd = clients.reduce(
      (sum, c) => sum + c.revenue_generated_usd,
      0
    );
    const totalMonthlyRevenueUsd = clients.reduce(
      (sum, c) => sum + c.monthly_revenue_usd,
      0
    );

    const overview = {
      totalClients: clients.length,
      totalVolumeUsd: clients.reduce((sum, c) => sum + c.trading_volume_usd, 0),
      combinedPnlUsd: clients.reduce((sum, c) => sum + c.total_pnl_usd, 0),
      totalMonthlyRevenueUsd,
      previousMonthlyRevenueUsd: revTotals.prev_month,
      totalAllTimeRevenueUsd,
      totalTrades: clients.reduce((sum, c) => sum + c.total_trades, 0),
    };

    const revenueSeries = buildRevenueSeries(period);

    res.json({
      overview,
      clients,
      deletedKeys,
      recentTrades,
      revenueSeries,
      providers: getProviderStatuses(),
      lastGlobalSyncAt,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load dashboard',
    });
  }
});

// List all clients
app.get('/api/clients', async (_req: Request, res: Response) => {
  try {
    await pullCloudStateToDb();
    const clients = await getAllClientSummaries();
    res.json({ clients });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load clients',
    });
  }
});

// Register a new client + start immediate on-chain sync
app.post('/api/clients', async (req: Request, res: Response) => {
  try {
    const {
      name,
      wallet_address,
      chain,
      contact,
      commission_pct,
      revenue_method,
      fixed_fee_usd,
    } = req.body as {
      name?: string;
      wallet_address?: string;
      chain?: ChainId;
      contact?: string;
      commission_pct?: number | string;
      revenue_method?: RevenueMethod;
      fixed_fee_usd?: number | string;
    };

    const cleanName = (name ?? '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Client name is required.' });
      return;
    }

    const selectedChain = (chain ?? 'ethereum') as ChainId;
    const validation = validateWalletAddress(wallet_address ?? '', selectedChain);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    // Prevent duplicate wallet registrations on the same network
    const existing = queryOne<{ id: number; name: string }>(
      'SELECT id, name FROM clients WHERE normalized_address = ? AND chain = ?',
      validation.normalized,
      selectedChain
    );

    if (existing) {
      res.status(409).json({
        error: `Wallet address is already registered to "${existing.name}" on ${selectedChain}.`,
      });
      return;
    }

    const defaults = getAppSettings();
    const parsedCommission =
      commission_pct !== undefined && commission_pct !== ''
        ? Number(commission_pct)
        : defaults.default_commission_pct;

    if (!Number.isFinite(parsedCommission) || parsedCommission < 0 || parsedCommission > 100) {
      res.status(400).json({ error: 'Commission percentage must be between 0 and 100.' });
      return;
    }

    const parsedMethod: RevenueMethod =
      revenue_method === 'final_pnl_cut' ||
      revenue_method === 'profit_share' ||
      revenue_method === 'fixed_per_trade' ||
      revenue_method === 'volume_fee'
        ? revenue_method
        : defaults.default_revenue_method;

    const parsedFixed =
      fixed_fee_usd !== undefined && fixed_fee_usd !== ''
        ? Number(fixed_fee_usd)
        : defaults.default_fixed_fee_usd;

    const createdAt = new Date().toISOString();

    // Clear any prior deletion tombstone if the user is intentionally re-adding this wallet
    db.prepare(
      'DELETE FROM deleted_clients WHERE normalized_address = ? AND chain = ?'
    ).run(validation.normalized, selectedChain);

    const insertRes = db
      .prepare(
        `INSERT INTO clients (
          name, wallet_address, normalized_address, chain, contact,
          commission_pct, revenue_method, fixed_fee_usd, created_at, sync_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'syncing')`
      )
      .run(
        cleanName,
        (wallet_address ?? '').trim(),
        validation.normalized,
        selectedChain,
        contact?.trim() || null,
        parsedCommission,
        parsedMethod,
        Number.isFinite(parsedFixed) && parsedFixed >= 0 ? parsedFixed : 0,
        createdAt
      );

    const clientId = Number(insertRes.lastInsertRowid);

    // Immediately fetch historical on-chain activity for this wallet
    const syncResult = await syncClientById(clientId);
    const analytics = await getClientAnalyticsById(clientId);
    await pushDbStateToCloud();

    broadcastEvent('client_registered', { clientId, syncResult });

    res.status(201).json({
      client: analytics?.client,
      syncResult,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to register client',
    });
  }
});

// Idempotently restore saved clients & settings (e.g. across sessions or serverless cold starts)
app.post('/api/clients/hydrate', async (req: Request, res: Response) => {
  try {
    await pullCloudStateToDb();
    const { clients: savedClients, settings: savedSettings } = req.body as {
      clients?: Array<{
        name?: string;
        wallet_address?: string;
        chain?: ChainId;
        contact?: string | null;
        commission_pct?: number;
        revenue_method?: RevenueMethod;
        fixed_fee_usd?: number;
        created_at?: string;
      }>;
      settings?: {
        default_revenue_method?: RevenueMethod;
        default_commission_pct?: number;
        default_fixed_fee_usd?: number;
        sync_interval_seconds?: number;
      } | null;
    };

    const existingCountRow = queryOne<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM clients'
    );
    const wasEmpty = (existingCountRow?.cnt ?? 0) === 0;

    if (wasEmpty && savedSettings) {
      if (
        savedSettings.default_revenue_method === 'final_pnl_cut' ||
        savedSettings.default_revenue_method === 'volume_fee' ||
        savedSettings.default_revenue_method === 'profit_share' ||
        savedSettings.default_revenue_method === 'fixed_per_trade'
      ) {
        setSetting('default_revenue_method', savedSettings.default_revenue_method);
      }
      if (
        typeof savedSettings.default_commission_pct === 'number' &&
        Number.isFinite(savedSettings.default_commission_pct) &&
        savedSettings.default_commission_pct >= 0 &&
        savedSettings.default_commission_pct <= 100
      ) {
        setSetting('default_commission_pct', String(savedSettings.default_commission_pct));
      }
      if (
        typeof savedSettings.default_fixed_fee_usd === 'number' &&
        Number.isFinite(savedSettings.default_fixed_fee_usd) &&
        savedSettings.default_fixed_fee_usd >= 0
      ) {
        setSetting('default_fixed_fee_usd', String(savedSettings.default_fixed_fee_usd));
      }
      if (
        typeof savedSettings.sync_interval_seconds === 'number' &&
        Number.isFinite(savedSettings.sync_interval_seconds)
      ) {
        const interval = Math.max(15, Math.min(3600, savedSettings.sync_interval_seconds));
        setSetting('sync_interval_seconds', String(interval));
      }
    }

    const list = Array.isArray(savedClients) ? savedClients.slice(0, 50) : [];
    const defaults = getAppSettings();
    const insertedIds: number[] = [];

    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO clients (
        name, wallet_address, normalized_address, chain, contact,
        commission_pct, revenue_method, fixed_fee_usd, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'syncing')`
    );

    for (const item of list) {
      const cleanName = (item.name ?? '').trim();
      const rawAddress = (item.wallet_address ?? '').trim();
      const selectedChain = (item.chain ?? 'ethereum') as ChainId;
      if (!cleanName || !rawAddress) continue;

      const validation = validateWalletAddress(rawAddress, selectedChain);
      if (!validation.valid) continue;

      const existing = queryOne<{ id: number }>(
        'SELECT id FROM clients WHERE normalized_address = ? AND chain = ?',
        validation.normalized,
        selectedChain
      );
      if (existing) continue;

      const wasDeleted = queryOne<{ normalized_address: string }>(
        'SELECT normalized_address FROM deleted_clients WHERE normalized_address = ? AND chain = ?',
        validation.normalized,
        selectedChain
      );
      if (wasDeleted) continue;

      const parsedCommission =
        typeof item.commission_pct === 'number' &&
        Number.isFinite(item.commission_pct) &&
        item.commission_pct >= 0 &&
        item.commission_pct <= 100
          ? item.commission_pct
          : defaults.default_commission_pct;

      const parsedMethod: RevenueMethod =
        item.revenue_method === 'final_pnl_cut' ||
        item.revenue_method === 'profit_share' ||
        item.revenue_method === 'fixed_per_trade' ||
        item.revenue_method === 'volume_fee'
          ? item.revenue_method
          : defaults.default_revenue_method;

      const parsedFixed =
        typeof item.fixed_fee_usd === 'number' &&
        Number.isFinite(item.fixed_fee_usd) &&
        item.fixed_fee_usd >= 0
          ? item.fixed_fee_usd
          : defaults.default_fixed_fee_usd;

      const createdAt =
        item.created_at && !Number.isNaN(Date.parse(item.created_at))
          ? item.created_at
          : new Date().toISOString();

      const info = insertStmt.run(
        cleanName,
        rawAddress,
        validation.normalized,
        selectedChain,
        item.contact?.trim() || null,
        parsedCommission,
        parsedMethod,
        parsedFixed,
        createdAt
      );

      if (Number(info.changes) > 0) {
        insertedIds.push(Number(info.lastInsertRowid));
      }
    }

    if (insertedIds.length > 0) {
      await Promise.allSettled(insertedIds.map((id) => syncClientById(id)));
      await pushDbStateToCloud();
    }

    const clients = await getAllClientSummaries();
    res.json({ hydrated: insertedIds.length, clients });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to hydrate clients',
    });
  }
});

// Get individual client analytics
app.get('/api/clients/:id', async (req: Request, res: Response) => {
  const clientId = Number.parseInt(String(req.params.id), 10);
  if (!Number.isFinite(clientId)) {
    res.status(400).json({ error: 'Invalid client ID' });
    return;
  }

  try {
    const analytics = await getClientAnalyticsById(clientId);
    if (!analytics) {
      res.status(404).json({ error: 'Client not found' });
      return;
    }
    res.json(analytics);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load client analytics',
    });
  }
});

// Update client details or revenue/commission settings
app.patch('/api/clients/:id', async (req: Request, res: Response) => {
  const clientId = Number.parseInt(String(req.params.id), 10);
  if (!Number.isFinite(clientId)) {
    res.status(400).json({ error: 'Invalid client ID' });
    return;
  }

  const existing = queryOne<ClientRow>(
    'SELECT * FROM clients WHERE id = ?',
    clientId
  );
  if (!existing) {
    res.status(404).json({ error: 'Client not found' });
    return;
  }

  const { name, contact, commission_pct, revenue_method, fixed_fee_usd } = req.body as {
    name?: string;
    contact?: string | null;
    commission_pct?: number;
    revenue_method?: RevenueMethod;
    fixed_fee_usd?: number;
  };

  const nextName = name !== undefined ? name.trim() : existing.name;
  if (!nextName) {
    res.status(400).json({ error: 'Client name cannot be empty.' });
    return;
  }

  const nextCommission =
    commission_pct !== undefined ? Number(commission_pct) : existing.commission_pct;
  if (!Number.isFinite(nextCommission) || nextCommission < 0 || nextCommission > 100) {
    res.status(400).json({ error: 'Commission percentage must be between 0 and 100.' });
    return;
  }

  const nextMethod: RevenueMethod =
    revenue_method === 'final_pnl_cut' ||
    revenue_method === 'profit_share' ||
    revenue_method === 'fixed_per_trade' ||
    revenue_method === 'volume_fee'
      ? revenue_method
      : existing.revenue_method;

  const nextFixed =
    fixed_fee_usd !== undefined ? Math.max(0, Number(fixed_fee_usd) || 0) : existing.fixed_fee_usd;

  db.prepare(
    `UPDATE clients
     SET name = ?, contact = ?, commission_pct = ?, revenue_method = ?, fixed_fee_usd = ?
     WHERE id = ?`
  ).run(
    nextName,
    contact !== undefined ? (contact?.trim() || null) : existing.contact,
    nextCommission,
    nextMethod,
    nextFixed,
    clientId
  );

  recomputeClientLedger(clientId);
  const analytics = await getClientAnalyticsById(clientId);
  await pushDbStateToCloud();
  broadcastEvent('client_updated', { clientId });

  res.json({ client: analytics?.client });
});

// Delete client
app.delete('/api/clients/:id', async (req: Request, res: Response) => {
  const clientId = Number.parseInt(String(req.params.id), 10);
  if (!Number.isFinite(clientId)) {
    res.status(400).json({ error: 'Invalid client ID' });
    return;
  }

  const target = queryOne<{ normalized_address: string; chain: string }>(
    'SELECT normalized_address, chain FROM clients WHERE id = ?',
    clientId
  );

  const info = db.prepare('DELETE FROM clients WHERE id = ?').run(clientId);
  if (Number(info.changes) === 0) {
    res.status(404).json({ error: 'Client not found' });
    return;
  }

  if (target) {
    db.prepare(
      `INSERT INTO deleted_clients (normalized_address, chain, deleted_at)
       VALUES (?, ?, ?)
       ON CONFLICT(normalized_address, chain) DO UPDATE SET deleted_at = excluded.deleted_at`
    ).run(target.normalized_address, target.chain, new Date().toISOString());
  }

  await pushDbStateToCloud();
  broadcastEvent('client_deleted', { clientId });
  res.json({ ok: true });
});

// Manual sync for a single client
app.post('/api/clients/:id/sync', async (req: Request, res: Response) => {
  const clientId = Number.parseInt(String(req.params.id), 10);
  if (!Number.isFinite(clientId)) {
    res.status(400).json({ error: 'Invalid client ID' });
    return;
  }

  const result = await syncClientById(clientId);
  const analytics = await getClientAnalyticsById(clientId);
  broadcastEvent('sync_complete', { clientId, newTrades: result.inserted });
  res.json({ syncResult: result, analytics });
});

// Manual sync across all clients
app.post('/api/sync-all', async (_req: Request, res: Response) => {
  const result = await runGlobalSync('manual');
  res.json({
    ...result,
    lastGlobalSyncAt,
    providers: getProviderStatuses(),
  });
});

// Filterable Live Trades feed
app.get('/api/trades', (req: Request, res: Response) => {
  const side = String(req.query.side || 'ALL').toUpperCase();
  const clientIdParam = req.query.clientId ? Number(req.query.clientId) : null;
  const chainParam = String(req.query.chain || 'ALL');
  const timeframe = String(req.query.timeframe || 'all');
  const search = String(req.query.search || '').trim().toLowerCase();
  const limit = Math.min(250, Math.max(10, Number(req.query.limit) || 100));

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (side === 'BUY' || side === 'SELL') {
    conditions.push('t.side = ?');
    params.push(side);
  }
  if (clientIdParam && Number.isFinite(clientIdParam)) {
    conditions.push('t.client_id = ?');
    params.push(clientIdParam);
  }
  if (chainParam !== 'ALL') {
    conditions.push('t.chain = ?');
    params.push(chainParam);
  }

  const now = Date.now();
  if (timeframe === '24h') {
    conditions.push('t.timestamp_ms >= ?');
    params.push(now - 24 * 60 * 60 * 1000);
  } else if (timeframe === '7d') {
    conditions.push('t.timestamp_ms >= ?');
    params.push(now - 7 * 24 * 60 * 60 * 1000);
  } else if (timeframe === '30d') {
    conditions.push('t.timestamp_ms >= ?');
    params.push(now - 30 * 24 * 60 * 60 * 1000);
  }

  if (search) {
    conditions.push(
      '(LOWER(t.token_symbol) LIKE ? OR LOWER(t.token_name) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(t.tx_hash) LIKE ? OR LOWER(c.wallet_address) LIKE ?)'
    );
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT t.*, c.name as client_name, c.wallet_address, r.revenue_usd
    FROM trades t
    JOIN clients c ON c.id = t.client_id
    LEFT JOIN revenue_records r ON r.trade_id = t.id
    ${whereClause}
    ORDER BY t.timestamp_ms DESC, t.id DESC
    LIMIT ?
  `;
  params.push(limit);

  const trades = queryAll<TradeRecord>(sql, ...params);
  res.json({ trades });
});

// Revenue analytics endpoint
app.get('/api/revenue', async (req: Request, res: Response) => {
  try {
    const periodParam = String(req.query.period || 'monthly');
    const period =
      periodParam === 'weekly' || periodParam === 'yearly'
        ? periodParam
        : 'monthly';
    const clientIdParam = req.query.clientId ? Number(req.query.clientId) : undefined;

    const series = buildRevenueSeries(
      period,
      clientIdParam && Number.isFinite(clientIdParam) ? clientIdParam : undefined
    );

    const clients = await getAllClientSummaries();
    const records = queryAll<RevenueRecord>(
      `SELECT r.*, c.name as client_name, c.wallet_address, c.chain, t.token_symbol, t.side
       FROM revenue_records r
       JOIN clients c ON c.id = r.client_id
       JOIN trades t ON t.id = r.trade_id
       ${clientIdParam && Number.isFinite(clientIdParam) ? 'WHERE r.client_id = ?' : ''}
       ORDER BY r.timestamp DESC, r.id DESC
       LIMIT 200`,
      ...(clientIdParam && Number.isFinite(clientIdParam) ? [clientIdParam] : [])
    );

    const prevDate = new Date();
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevMonthKey = prevDate.toISOString().slice(0, 7);

    const scopedClients =
      clientIdParam && Number.isFinite(clientIdParam)
        ? clients.filter((c) => c.id === clientIdParam)
        : clients;

    const prevSummary = clientIdParam && Number.isFinite(clientIdParam)
      ? queryOne<{ prev_month: number }>(
          'SELECT COALESCE(SUM(revenue_usd), 0) as prev_month FROM revenue_records WHERE client_id = ? AND month_key = ?',
          clientIdParam,
          prevMonthKey
        )
      : queryOne<{ prev_month: number }>(
          'SELECT COALESCE(SUM(revenue_usd), 0) as prev_month FROM revenue_records WHERE month_key = ?',
          prevMonthKey
        );

    const summary = {
      totalRevenueUsd: scopedClients.reduce(
        (sum, c) => sum + c.revenue_generated_usd,
        0
      ),
      currentMonthRevenueUsd: scopedClients.reduce(
        (sum, c) => sum + c.monthly_revenue_usd,
        0
      ),
      previousMonthRevenueUsd: prevSummary?.prev_month ?? 0,
    };

    res.json({
      summary,
      series,
      clients,
      records,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load revenue analytics',
    });
  }
});

// Full data backup export (clients, trades, revenue records, and settings)
app.get('/api/export', async (_req: Request, res: Response) => {
  try {
    await pullCloudStateToDb();
    const clients = queryAll<ClientRow>('SELECT * FROM clients ORDER BY created_at DESC');
    const summaries = await getAllClientSummaries();
    const summaryById = new Map(summaries.map((s) => [s.id, s]));

    const exportedClients = clients.map((c) => {
      const trades = queryAll<TradeRecord>(
        `SELECT tx_hash, log_index, chain, side, token_address, token_symbol, token_name,
                amount, price_usd, value_usd, realized_pnl_usd, timestamp, timestamp_ms,
                explorer_url, counterparty, method
         FROM trades
         WHERE client_id = ?
         ORDER BY timestamp_ms ASC, id ASC`,
        c.id
      );

      const summary = summaryById.get(c.id);
      return {
        name: c.name,
        wallet_address: c.wallet_address,
        normalized_address: c.normalized_address,
        chain: c.chain,
        contact: c.contact ?? null,
        commission_pct: c.commission_pct,
        revenue_method: c.revenue_method,
        fixed_fee_usd: c.fixed_fee_usd,
        created_at: c.created_at,
        last_synced_at: c.last_synced_at,
        sync_status: c.sync_status,
        sync_error: c.sync_error,
        summary: summary
          ? {
              total_trades: summary.total_trades,
              buy_volume_usd: summary.buy_volume_usd,
              sell_volume_usd: summary.sell_volume_usd,
              trading_volume_usd: summary.trading_volume_usd,
              realized_pnl_usd: summary.realized_pnl_usd,
              unrealized_pnl_usd: summary.unrealized_pnl_usd,
              total_pnl_usd: summary.total_pnl_usd,
              revenue_generated_usd: summary.revenue_generated_usd,
              monthly_revenue_usd: summary.monthly_revenue_usd,
            }
          : undefined,
        trades,
      };
    });

    const payload = {
      format: 'vaultdesk-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: getAppSettings(),
      clients: exportedClients,
    };

    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="vaultdesk-backup-${dateTag}.json"`
    );
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to export backup data',
    });
  }
});

// Import full backup or client list JSON (supports merge or replace mode)
app.post('/api/import', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      mode?: 'merge' | 'replace';
      syncOnChain?: boolean;
      data?: unknown;
    };

    const mode = body.mode === 'replace' ? 'replace' : 'merge';
    const rawData = body.data !== undefined ? body.data : body;

    let incomingClients: Array<Record<string, unknown>> = [];
    let incomingSettings: Record<string, unknown> | null = null;

    if (Array.isArray(rawData)) {
      incomingClients = rawData.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object'
      );
    } else if (rawData && typeof rawData === 'object') {
      const obj = rawData as Record<string, unknown>;
      if (Array.isArray(obj.clients)) {
        incomingClients = obj.clients.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object'
        );
      }
      if (obj.settings && typeof obj.settings === 'object') {
        incomingSettings = obj.settings as Record<string, unknown>;
      }
    }

    if (incomingClients.length === 0 && !incomingSettings) {
      res.status(400).json({
        error:
          'No valid clients or settings found in the imported file. Expected a VaultDesk backup JSON or client list.',
      });
      return;
    }

    if (mode === 'replace') {
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM revenue_records');
        db.exec('DELETE FROM trades');
        db.exec('DELETE FROM clients');
        db.exec('DELETE FROM deleted_clients');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }

    if (incomingSettings) {
      const m = incomingSettings.default_revenue_method;
      if (
        m === 'final_pnl_cut' ||
        m === 'volume_fee' ||
        m === 'profit_share' ||
        m === 'fixed_per_trade'
      ) {
        setSetting('default_revenue_method', m);
      }
      const pct = Number(incomingSettings.default_commission_pct);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        setSetting('default_commission_pct', String(pct));
      }
      const fee = Number(incomingSettings.default_fixed_fee_usd);
      if (Number.isFinite(fee) && fee >= 0) {
        setSetting('default_fixed_fee_usd', String(fee));
      }
      const interval = Number(incomingSettings.sync_interval_seconds);
      if (Number.isFinite(interval) && interval >= 15) {
        setSetting(
          'sync_interval_seconds',
          String(Math.max(15, Math.min(3600, interval)))
        );
        restartSyncScheduler();
      }
    }

    const defaults = getAppSettings();
    let importedClients = 0;
    let updatedClients = 0;
    let importedTrades = 0;
    let skipped = 0;
    const errors: string[] = [];
    const clientIdsNeedingSync: number[] = [];

    const insertClientStmt = db.prepare(
      `INSERT INTO clients (
        name, wallet_address, normalized_address, chain, contact,
        commission_pct, revenue_method, fixed_fee_usd, created_at,
        last_synced_at, sync_status, sync_error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const updateClientStmt = db.prepare(
      `UPDATE clients
       SET name = ?, contact = ?, commission_pct = ?, revenue_method = ?, fixed_fee_usd = ?
       WHERE id = ?`
    );

    const insertTradeStmt = db.prepare(
      `INSERT OR IGNORE INTO trades (
        client_id, tx_hash, log_index, chain, side, token_address, token_symbol, token_name,
        amount, price_usd, value_usd, realized_pnl_usd, timestamp, timestamp_ms,
        explorer_url, counterparty, method
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const item of incomingClients.slice(0, 200)) {
      const cleanName = String(item.name ?? '').trim();
      const rawAddress = String(item.wallet_address ?? '').trim();
      const selectedChain = String(item.chain ?? 'ethereum').toLowerCase() as ChainId;

      if (!cleanName || !rawAddress) {
        skipped++;
        errors.push('Skipped row missing client name or wallet address.');
        continue;
      }

      const validation = validateWalletAddress(rawAddress, selectedChain);
      if (!validation.valid) {
        skipped++;
        errors.push(`Skipped "${cleanName}": ${validation.error}`);
        continue;
      }

      db.prepare(
        'DELETE FROM deleted_clients WHERE normalized_address = ? AND chain = ?'
      ).run(validation.normalized, selectedChain);

      const rawPct = Number(item.commission_pct);
      const parsedCommission =
        Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 100
          ? rawPct
          : defaults.default_commission_pct;

      const rawMethod = item.revenue_method;
      const parsedMethod: RevenueMethod =
        rawMethod === 'final_pnl_cut' ||
        rawMethod === 'profit_share' ||
        rawMethod === 'fixed_per_trade' ||
        rawMethod === 'volume_fee'
          ? rawMethod
          : defaults.default_revenue_method;

      const rawFixed = Number(item.fixed_fee_usd);
      const parsedFixed =
        Number.isFinite(rawFixed) && rawFixed >= 0
          ? rawFixed
          : defaults.default_fixed_fee_usd;

      const contact =
        typeof item.contact === 'string' && item.contact.trim()
          ? item.contact.trim()
          : null;

      const createdAt =
        typeof item.created_at === 'string' && !Number.isNaN(Date.parse(item.created_at))
          ? item.created_at
          : new Date().toISOString();

      const existing = queryOne<{ id: number }>(
        'SELECT id FROM clients WHERE normalized_address = ? AND chain = ?',
        validation.normalized,
        selectedChain
      );

      let clientId: number;
      if (existing) {
        clientId = existing.id;
        updateClientStmt.run(
          cleanName,
          contact,
          parsedCommission,
          parsedMethod,
          parsedFixed,
          clientId
        );
        updatedClients++;
      } else {
        const lastSyncedAt =
          typeof item.last_synced_at === 'string' &&
          !Number.isNaN(Date.parse(item.last_synced_at))
            ? item.last_synced_at
            : null;
        const syncStatus =
          item.sync_status === 'synced' ||
          item.sync_status === 'error' ||
          item.sync_status === 'pending'
            ? item.sync_status
            : 'pending';
        const syncError =
          typeof item.sync_error === 'string' ? item.sync_error : null;

        const info = insertClientStmt.run(
          cleanName,
          rawAddress,
          validation.normalized,
          selectedChain,
          contact,
          parsedCommission,
          parsedMethod,
          parsedFixed,
          createdAt,
          lastSyncedAt,
          syncStatus,
          syncError
        );
        clientId = Number(info.lastInsertRowid);
        importedClients++;
      }

      const rawTrades = Array.isArray(item.trades) ? item.trades : [];
      if (rawTrades.length > 0) {
        let addedForClient = 0;
        db.exec('BEGIN');
        try {
          for (const t of rawTrades) {
            if (!t || typeof t !== 'object') continue;
            const tr = t as Record<string, unknown>;
            const txHash = String(tr.tx_hash ?? '').trim();
            if (!txHash) continue;

            const side = String(tr.side ?? '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
            const amount = Number(tr.amount);
            if (!Number.isFinite(amount) || amount <= 0) continue;

            const priceUsd =
              tr.price_usd === null || tr.price_usd === undefined
                ? null
                : Number.isFinite(Number(tr.price_usd))
                  ? Number(tr.price_usd)
                  : null;
            const valueUsd =
              tr.value_usd === null || tr.value_usd === undefined
                ? null
                : Number.isFinite(Number(tr.value_usd))
                  ? Number(tr.value_usd)
                  : null;
            const realizedPnl = Number.isFinite(Number(tr.realized_pnl_usd))
              ? Number(tr.realized_pnl_usd)
              : 0;

            const tsIso =
              typeof tr.timestamp === 'string' && !Number.isNaN(Date.parse(tr.timestamp))
                ? tr.timestamp
                : new Date().toISOString();
            const tsMs = Number.isFinite(Number(tr.timestamp_ms))
              ? Number(tr.timestamp_ms)
              : Date.parse(tsIso);

            const tInfo = insertTradeStmt.run(
              clientId,
              txHash,
              String(tr.log_index ?? '0'),
              (tr.chain as ChainId) || selectedChain,
              side,
              String(tr.token_address ?? 'native'),
              String(tr.token_symbol ?? 'TOKEN'),
              String(tr.token_name ?? tr.token_symbol ?? 'Token'),
              amount,
              priceUsd,
              valueUsd,
              realizedPnl,
              tsIso,
              tsMs,
              String(tr.explorer_url ?? ''),
              typeof tr.counterparty === 'string' ? tr.counterparty : null,
              typeof tr.method === 'string' ? tr.method : null
            );
            if (Number(tInfo.changes) > 0) {
              importedTrades++;
              addedForClient++;
            }
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        if (addedForClient > 0 || existing) {
          recomputeClientLedger(clientId);
        }
      } else {
        if (existing) {
          recomputeClientLedger(clientId);
        } else if (body.syncOnChain !== false) {
          clientIdsNeedingSync.push(clientId);
        }
      }
    }

    if (clientIdsNeedingSync.length > 0) {
      await Promise.allSettled(
        clientIdsNeedingSync.map((id) => syncClientById(id))
      );
    }

    await pushDbStateToCloud();
    const summaries = await getAllClientSummaries();
    const updatedSettings = getAppSettings();

    broadcastEvent('client_registered', {
      importedClients,
      updatedClients,
      importedTrades,
    });

    res.json({
      ok: true,
      importedClients,
      updatedClients,
      importedTrades,
      skipped,
      errors: errors.slice(0, 10),
      clients: summaries,
      settings: updatedSettings,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to import backup data',
    });
  }
});

// Settings endpoints
app.get('/api/settings', async (_req: Request, res: Response) => {
  await pullCloudStateToDb();
  const appSettings = getAppSettings();
  res.json({
    ...appSettings,
    env_status: {
      hasEtherscanKey: Boolean(process.env.ETHERSCAN_API_KEY?.trim()),
      hasAlchemyKey: Boolean(process.env.ALCHEMY_API_KEY?.trim()),
      hasHeliusKey: Boolean(process.env.HELIUS_API_KEY?.trim()),
      hasCustomSolanaRpc: Boolean(process.env.SOLANA_RPC_URL?.trim()),
      hasCloudKvSync: isCloudStoreConfigured(),
    },
  });
});

app.put('/api/settings', async (req: Request, res: Response) => {
  const {
    default_revenue_method,
    default_commission_pct,
    default_fixed_fee_usd,
    sync_interval_seconds,
    apply_to_existing_clients,
  } = req.body as {
    default_revenue_method?: RevenueMethod;
    default_commission_pct?: number;
    default_fixed_fee_usd?: number;
    sync_interval_seconds?: number;
    apply_to_existing_clients?: boolean;
  };

  if (
    default_revenue_method === 'final_pnl_cut' ||
    default_revenue_method === 'volume_fee' ||
    default_revenue_method === 'profit_share' ||
    default_revenue_method === 'fixed_per_trade'
  ) {
    setSetting('default_revenue_method', default_revenue_method);
  }

  if (default_commission_pct !== undefined) {
    const pct = Number(default_commission_pct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      res.status(400).json({ error: 'Default commission must be between 0 and 100.' });
      return;
    }
    setSetting('default_commission_pct', String(pct));
  }

  if (default_fixed_fee_usd !== undefined) {
    const fee = Math.max(0, Number(default_fixed_fee_usd) || 0);
    setSetting('default_fixed_fee_usd', String(fee));
  }

  if (sync_interval_seconds !== undefined) {
    const interval = Math.max(15, Math.min(3600, Number(sync_interval_seconds) || 45));
    setSetting('sync_interval_seconds', String(interval));
    restartSyncScheduler();
  }

  if (apply_to_existing_clients) {
    const updated = getAppSettings();
    db.prepare(
      'UPDATE clients SET revenue_method = ?, commission_pct = ?, fixed_fee_usd = ?'
    ).run(
      updated.default_revenue_method,
      updated.default_commission_pct,
      updated.default_fixed_fee_usd
    );
    const clients = queryAll<{ id: number }>('SELECT id FROM clients');
    for (const c of clients) {
      recomputeClientLedger(c.id);
    }
  }

  await pushDbStateToCloud();
  broadcastEvent('settings_updated', getAppSettings());
  res.json({
    ...getAppSettings(),
    env_status: {
      hasEtherscanKey: Boolean(process.env.ETHERSCAN_API_KEY?.trim()),
      hasAlchemyKey: Boolean(process.env.ALCHEMY_API_KEY?.trim()),
      hasHeliusKey: Boolean(process.env.HELIUS_API_KEY?.trim()),
      hasCustomSolanaRpc: Boolean(process.env.SOLANA_RPC_URL?.trim()),
      hasCloudKvSync: isCloudStoreConfigured(),
    },
  });
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({
    error: err instanceof Error ? err.message : 'Internal server error',
  });
});

export default app;
