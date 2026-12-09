import { db, queryAll, queryOne } from './db.js';
import {
  fetchCurrentPricesForTokens,
  fetchWalletActivity,
} from './blockchain.js';
import {
  SUPPORTED_CHAINS,
  type ChainId,
  type ClientAnalytics,
  type ClientRow,
  type ClientSummary,
  type PnlCurvePoint,
  type ProviderHealthStatus,
  type RevenueChartPoint,
  type RevenueRecord,
  type TokenFrequencyItem,
  type TradeRecord,
} from '../src/types/tracker.js';

interface RawTradeRow {
  id: number;
  client_id: number;
  tx_hash: string;
  log_index: string;
  chain: ChainId;
  side: 'BUY' | 'SELL';
  token_address: string;
  token_symbol: string;
  token_name: string;
  amount: number;
  price_usd: number | null;
  value_usd: number | null;
  realized_pnl_usd: number;
  timestamp: string;
  timestamp_ms: number;
  explorer_url: string;
  counterparty: string | null;
  method: string | null;
}

const providerStatusCache = new Map<ChainId, ProviderHealthStatus>();

export function getProviderStatuses(): ProviderHealthStatus[] {
  const chains = Object.keys(SUPPORTED_CHAINS) as ChainId[];
  return chains.map((chain) => {
    const cached = providerStatusCache.get(chain);
    if (cached) return cached;

    const hasEtherscan = Boolean(process.env.ETHERSCAN_API_KEY?.trim());
    const hasHelius = Boolean(process.env.HELIUS_API_KEY?.trim());

    if (chain === 'bsc' && !hasEtherscan) {
      return {
        chain,
        chainName: SUPPORTED_CHAINS[chain].name,
        status: 'requires_key',
        provider: 'Etherscan V2',
        message: 'Requires ETHERSCAN_API_KEY in server environment variables.',
        lastCheckedAt: null,
      };
    }

    return {
      chain,
      chainName: SUPPORTED_CHAINS[chain].name,
      status: 'operational',
      provider:
        chain === 'solana'
          ? hasHelius
            ? 'Helius Solana API'
            : 'Solana Mainnet RPC'
          : chain === 'usdt'
            ? 'Tether (USDT) Indexer'
            : hasEtherscan
              ? 'Blockscout v2 / Etherscan V2'
              : 'Blockscout v2',
      message: SUPPORTED_CHAINS[chain].providerNote,
      lastCheckedAt: null,
    };
  });
}

function recordProviderStatus(
  chain: ChainId,
  status: ProviderHealthStatus['status'],
  provider: string,
  message: string
): void {
  providerStatusCache.set(chain, {
    chain,
    chainName: SUPPORTED_CHAINS[chain].name,
    status,
    provider,
    message,
    lastCheckedAt: new Date().toISOString(),
  });
}

export function recomputeClientLedger(clientId: number): void {
  const client = queryOne<ClientRow>(
    'SELECT * FROM clients WHERE id = ?',
    clientId
  );
  if (!client) return;

  const trades = queryAll<RawTradeRow>(
    'SELECT * FROM trades WHERE client_id = ? ORDER BY timestamp_ms ASC, id ASC',
    clientId
  );

  const positions = new Map<string, { amount: number; costUsd: number }>();

  const updatePnlStmt = db.prepare(
    'UPDATE trades SET realized_pnl_usd = ? WHERE id = ?'
  );
  const upsertRevenueStmt = db.prepare(`
    INSERT INTO revenue_records (
      client_id, trade_id, tx_hash, method, commission_pct, basis_usd, revenue_usd, timestamp, month_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(trade_id) DO UPDATE SET
      method = excluded.method,
      commission_pct = excluded.commission_pct,
      basis_usd = excluded.basis_usd,
      revenue_usd = excluded.revenue_usd,
      timestamp = excluded.timestamp,
      month_key = excluded.month_key
  `);

  let cumulativeRealizedPnl = 0;

  db.exec('BEGIN');
  try {
    for (const trade of trades) {
      const tokenKey = trade.token_address.toLowerCase();
      const pos = positions.get(tokenKey) ?? { amount: 0, costUsd: 0 };
      let realizedPnl = 0;

      if (trade.side === 'BUY') {
        if (trade.value_usd !== null && trade.value_usd >= 0) {
          pos.amount += trade.amount;
          pos.costUsd += trade.value_usd;
        }
      } else if (trade.side === 'SELL') {
        if (trade.value_usd !== null && pos.amount > 1e-12 && trade.amount > 0) {
          const avgCost = pos.costUsd / pos.amount;
          const matchedQty = Math.min(trade.amount, pos.amount);
          const matchedCost = matchedQty * avgCost;
          const proceeds = trade.value_usd * (matchedQty / trade.amount);
          realizedPnl = proceeds - matchedCost;
          pos.amount = Math.max(0, pos.amount - matchedQty);
          pos.costUsd = Math.max(0, pos.costUsd - matchedCost);
        }
      }

      const prevCumulativeRealized = cumulativeRealizedPnl;
      cumulativeRealizedPnl += realizedPnl;

      positions.set(tokenKey, pos);
      updatePnlStmt.run(realizedPnl, trade.id);

      // Revenue calculation kept strictly separate from client trading PnL
      let basisUsd = 0;
      let revenueUsd = 0;

      if (client.revenue_method === 'final_pnl_cut') {
        basisUsd = realizedPnl;
        const prevCut =
          Math.max(0, prevCumulativeRealized) * (client.commission_pct / 100);
        const nextCut =
          Math.max(0, cumulativeRealizedPnl) * (client.commission_pct / 100);
        revenueUsd = nextCut - prevCut;
      } else if (client.revenue_method === 'volume_fee') {
        basisUsd = trade.value_usd ?? 0;
        revenueUsd = Math.max(0, basisUsd * (client.commission_pct / 100));
      } else if (client.revenue_method === 'profit_share') {
        basisUsd = Math.max(0, realizedPnl);
        revenueUsd = Math.max(0, basisUsd * (client.commission_pct / 100));
      } else if (client.revenue_method === 'fixed_per_trade') {
        basisUsd = trade.value_usd ?? 0;
        revenueUsd = Math.max(0, client.fixed_fee_usd);
      }

      const monthKey = trade.timestamp.slice(0, 7);
      upsertRevenueStmt.run(
        clientId,
        trade.id,
        trade.tx_hash,
        client.revenue_method,
        client.commission_pct,
        basisUsd,
        revenueUsd,
        trade.timestamp,
        monthKey
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function syncClientById(clientId: number): Promise<{
  inserted: number;
  status: string;
  error?: string;
}> {
  const client = queryOne<ClientRow>(
    'SELECT * FROM clients WHERE id = ?',
    clientId
  );
  if (!client) {
    return { inserted: 0, status: 'error', error: 'Client not found' };
  }

  db.prepare("UPDATE clients SET sync_status = 'syncing', sync_error = NULL WHERE id = ?").run(
    clientId
  );

  const result = await fetchWalletActivity(client.wallet_address, client.chain);
  recordProviderStatus(client.chain, result.status, result.provider, result.message);

  if (result.status !== 'operational') {
    db.prepare(
      "UPDATE clients SET sync_status = 'error', sync_error = ?, last_synced_at = ? WHERE id = ?"
    ).run(result.message, new Date().toISOString(), clientId);
    return { inserted: 0, status: 'error', error: result.message };
  }

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO trades (
      client_id, tx_hash, log_index, chain, side, token_address, token_symbol, token_name,
      amount, price_usd, value_usd, realized_pnl_usd, timestamp, timestamp_ms,
      explorer_url, counterparty, method
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  db.exec('BEGIN');
  try {
    for (const t of result.trades) {
      if (!t.tx_hash) continue;
      const info = insertStmt.run(
        clientId,
        t.tx_hash,
        t.log_index ?? '0',
        t.chain,
        t.side,
        t.token_address,
        t.token_symbol,
        t.token_name,
        t.amount,
        t.price_usd ?? null,
        t.value_usd ?? null,
        t.timestamp,
        t.timestamp_ms,
        t.explorer_url,
        t.counterparty ?? null,
        t.method ?? null
      );
      if (Number(info.changes) > 0) inserted++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  if (inserted > 0) {
    recomputeClientLedger(clientId);
  }

  db.prepare(
    "UPDATE clients SET sync_status = 'synced', sync_error = NULL, last_synced_at = ? WHERE id = ?"
  ).run(new Date().toISOString(), clientId);

  return { inserted, status: 'synced' };
}

function computeHoldingsForClient(clientId: number): Array<{
  chain: ChainId;
  tokenAddress: string;
  symbol: string;
  amount: number;
  costUsd: number;
}> {
  const client = queryOne<{ chain: ChainId }>(
    'SELECT chain FROM clients WHERE id = ?',
    clientId
  );
  if (!client) return [];

  const trades = queryAll<RawTradeRow>(
    'SELECT * FROM trades WHERE client_id = ? ORDER BY timestamp_ms ASC, id ASC',
    clientId
  );

  const posMap = new Map<
    string,
    { tokenAddress: string; symbol: string; amount: number; costUsd: number }
  >();

  for (const t of trades) {
    const key = t.token_address.toLowerCase();
    const entry = posMap.get(key) ?? {
      tokenAddress: t.token_address,
      symbol: t.token_symbol,
      amount: 0,
      costUsd: 0,
    };

    if (t.side === 'BUY') {
      if (t.value_usd !== null && t.value_usd >= 0) {
        entry.amount += t.amount;
        entry.costUsd += t.value_usd;
      }
    } else if (t.side === 'SELL' && entry.amount > 1e-12 && t.amount > 0) {
      const avgCost = entry.costUsd / entry.amount;
      const matched = Math.min(t.amount, entry.amount);
      entry.amount = Math.max(0, entry.amount - matched);
      entry.costUsd = Math.max(0, entry.costUsd - matched * avgCost);
    }

    posMap.set(key, entry);
  }

  return Array.from(posMap.values())
    .filter((p) => p.amount > 1e-6 && p.costUsd > 0.01)
    .map((p) => ({
      chain: client.chain,
      tokenAddress: p.tokenAddress,
      symbol: p.symbol,
      amount: p.amount,
      costUsd: p.costUsd,
    }));
}

export async function getAllClientSummaries(): Promise<ClientSummary[]> {
  const clients = queryAll<ClientRow>('SELECT * FROM clients ORDER BY created_at DESC');

  if (clients.length === 0) return [];

  const currentMonthKey = new Date().toISOString().slice(0, 7);

  // Gather all open holdings across all clients to batch-fetch live prices once
  const holdingsByClient = new Map<
    number,
    ReturnType<typeof computeHoldingsForClient>
  >();
  const priceTargets: Array<{ chain: ChainId; tokenAddress: string; symbol?: string }> =
    [];

  for (const c of clients) {
    const holdings = computeHoldingsForClient(c.id);
    holdingsByClient.set(c.id, holdings);
    for (const h of holdings) {
      priceTargets.push({
        chain: h.chain,
        tokenAddress: h.tokenAddress,
        symbol: h.symbol,
      });
    }
  }

  const priceMap =
    priceTargets.length > 0
      ? await fetchCurrentPricesForTokens(priceTargets)
      : new Map<string, number | null>();

  const aggTradeStmt = db.prepare(`
    SELECT
      COUNT(*) as total_trades,
      COALESCE(SUM(CASE WHEN side = 'BUY' THEN COALESCE(value_usd, 0) ELSE 0 END), 0) as buy_volume_usd,
      COALESCE(SUM(CASE WHEN side = 'SELL' THEN COALESCE(value_usd, 0) ELSE 0 END), 0) as sell_volume_usd,
      COALESCE(SUM(COALESCE(value_usd, 0)), 0) as trading_volume_usd,
      COALESCE(SUM(realized_pnl_usd), 0) as realized_pnl_usd
    FROM trades WHERE client_id = ?
  `);

  const aggRevStmt = db.prepare(`
    SELECT
      COALESCE(SUM(revenue_usd), 0) as total_revenue,
      COALESCE(SUM(CASE WHEN month_key = ? THEN revenue_usd ELSE 0 END), 0) as monthly_revenue
    FROM revenue_records WHERE client_id = ?
  `);

  return clients.map((c) => {
    const tradeAgg = aggTradeStmt.get(c.id) as unknown as {
      total_trades: number;
      buy_volume_usd: number;
      sell_volume_usd: number;
      trading_volume_usd: number;
      realized_pnl_usd: number;
    };

    const revAgg = aggRevStmt.get(currentMonthKey, c.id) as unknown as {
      total_revenue: number;
      monthly_revenue: number;
    };

    const holdings = holdingsByClient.get(c.id) ?? [];
    let unrealizedPnl: number | null = holdings.length === 0 ? 0 : null;
    let pricedHoldingsSum = 0;
    let hasAnyPricedHolding = false;

    for (const h of holdings) {
      const curPrice = priceMap.get(`${h.chain}:${h.tokenAddress.toLowerCase()}`) ?? null;
      if (curPrice !== null) {
        hasAnyPricedHolding = true;
        pricedHoldingsSum += h.amount * curPrice - h.costUsd;
      }
    }

    if (hasAnyPricedHolding) {
      unrealizedPnl = pricedHoldingsSum;
    }

    const totalPnl = tradeAgg.realized_pnl_usd + (unrealizedPnl ?? 0);

    let totalRevenue = revAgg.total_revenue;
    let monthlyRevenue = revAgg.monthly_revenue;

    if (c.revenue_method === 'final_pnl_cut') {
      totalRevenue = Math.max(0, totalPnl) * (c.commission_pct / 100);
      const unrealizedAdjustment = totalRevenue - revAgg.total_revenue;
      monthlyRevenue = Math.max(0, revAgg.monthly_revenue + unrealizedAdjustment);
    }

    return {
      ...c,
      total_trades: tradeAgg.total_trades,
      buy_volume_usd: tradeAgg.buy_volume_usd,
      sell_volume_usd: tradeAgg.sell_volume_usd,
      trading_volume_usd: tradeAgg.trading_volume_usd,
      realized_pnl_usd: tradeAgg.realized_pnl_usd,
      unrealized_pnl_usd: unrealizedPnl,
      total_pnl_usd: totalPnl,
      revenue_generated_usd: totalRevenue,
      monthly_revenue_usd: monthlyRevenue,
    };
  });
}

export async function getClientAnalyticsById(
  clientId: number
): Promise<ClientAnalytics | null> {
  const summaries = await getAllClientSummaries();
  const client = summaries.find((c) => c.id === clientId);
  if (!client) return null;

  const trades = queryAll<TradeRecord>(
    `SELECT t.*, r.revenue_usd
     FROM trades t
     LEFT JOIN revenue_records r ON r.trade_id = t.id
     WHERE t.client_id = ?
     ORDER BY t.timestamp_ms DESC, t.id DESC`,
    clientId
  );

  const revenueRecords = queryAll<RevenueRecord>(
    `SELECT r.*, t.token_symbol, t.side
     FROM revenue_records r
     JOIN trades t ON t.id = r.trade_id
     WHERE r.client_id = ?
     ORDER BY r.timestamp DESC, r.id DESC`,
    clientId
  );

  // Chronological PnL curve
  const chronoTrades = [...trades].reverse();
  let cumPnl = 0;
  const pnlCurve: PnlCurvePoint[] = chronoTrades.map((t) => {
    cumPnl += t.realized_pnl_usd;
    return {
      timestamp: t.timestamp,
      label: new Date(t.timestamp_ms).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      }),
      tradePnlUsd: t.realized_pnl_usd,
      cumulativeRealizedPnlUsd: cumPnl,
      tx_hash: t.tx_hash,
      token_symbol: t.token_symbol,
      side: t.side,
    };
  });

  // Token frequency & open holdings breakdown
  const tokenMap = new Map<
    string,
    {
      token_symbol: string;
      token_name: string;
      token_address: string;
      trade_count: number;
      buy_count: number;
      sell_count: number;
      volume_usd: number;
      realized_pnl_usd: number;
      net_holding: number;
      cost_basis: number;
    }
  >();

  for (const t of chronoTrades) {
    const key = t.token_address.toLowerCase();
    const cur = tokenMap.get(key) ?? {
      token_symbol: t.token_symbol,
      token_name: t.token_name,
      token_address: t.token_address,
      trade_count: 0,
      buy_count: 0,
      sell_count: 0,
      volume_usd: 0,
      realized_pnl_usd: 0,
      net_holding: 0,
      cost_basis: 0,
    };

    cur.trade_count += 1;
    cur.volume_usd += t.value_usd ?? 0;
    cur.realized_pnl_usd += t.realized_pnl_usd;

    if (t.side === 'BUY') {
      cur.buy_count += 1;
      if (t.value_usd !== null && t.value_usd >= 0) {
        cur.net_holding += t.amount;
        cur.cost_basis += t.value_usd;
      }
    } else {
      cur.sell_count += 1;
      if (cur.net_holding > 1e-12 && t.amount > 0) {
        const avgCost = cur.cost_basis / cur.net_holding;
        const matched = Math.min(t.amount, cur.net_holding);
        cur.net_holding = Math.max(0, cur.net_holding - matched);
        cur.cost_basis = Math.max(0, cur.cost_basis - matched * avgCost);
      }
    }

    tokenMap.set(key, cur);
  }

  const tokenList = Array.from(tokenMap.values());
  const priceMap = await fetchCurrentPricesForTokens(
    tokenList.map((t) => ({
      chain: client.chain,
      tokenAddress: t.token_address,
      symbol: t.token_symbol,
    }))
  );

  const topTokens: TokenFrequencyItem[] = tokenList
    .map((t) => {
      const curPrice =
        priceMap.get(`${client.chain}:${t.token_address.toLowerCase()}`) ?? null;
      const unrealized =
        curPrice !== null && t.net_holding > 1e-6 && t.cost_basis > 0.01
          ? t.net_holding * curPrice - t.cost_basis
          : null;

      return {
        token_symbol: t.token_symbol,
        token_name: t.token_name,
        token_address: t.token_address,
        trade_count: t.trade_count,
        buy_count: t.buy_count,
        sell_count: t.sell_count,
        volume_usd: t.volume_usd,
        realized_pnl_usd: t.realized_pnl_usd,
        net_holding: t.net_holding,
        current_price_usd: curPrice,
        unrealized_pnl_usd: unrealized,
      };
    })
    .sort((a, b) => b.trade_count - a.trade_count || b.volume_usd - a.volume_usd);

  return {
    client,
    trades,
    pnlCurve,
    topTokens,
    revenueRecords,
  };
}

function getIsoWeekKey(date: Date): { key: string; label: string } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const key = `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  const label = `W${weekNo} '${String(d.getUTCFullYear()).slice(2)}`;
  return { key, label };
}

export function buildRevenueSeries(
  period: 'weekly' | 'monthly' | 'yearly',
  clientId?: number
): RevenueChartPoint[] {
  const rows = clientId
    ? queryAll<{ revenue_usd: number; basis_usd: number; timestamp: string }>(
        'SELECT revenue_usd, basis_usd, timestamp FROM revenue_records WHERE client_id = ?',
        clientId
      )
    : queryAll<{ revenue_usd: number; basis_usd: number; timestamp: string }>(
        'SELECT revenue_usd, basis_usd, timestamp FROM revenue_records'
      );

  const now = new Date();
  const buckets = new Map<
    string,
    { label: string; revenueUsd: number; tradeCount: number; volumeUsd: number }
  >();
  const orderedKeys: string[] = [];

  if (period === 'monthly') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      });
      orderedKeys.push(key);
      buckets.set(key, { label, revenueUsd: 0, tradeCount: 0, volumeUsd: 0 });
    }

    for (const r of rows) {
      const key = r.timestamp.slice(0, 7);
      const b = buckets.get(key);
      if (b) {
        b.revenueUsd += r.revenue_usd;
        b.tradeCount += 1;
        b.volumeUsd += r.basis_usd;
      }
    }
  } else if (period === 'weekly') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 7 * 86400000);
      const { key, label } = getIsoWeekKey(d);
      if (!buckets.has(key)) {
        orderedKeys.push(key);
        buckets.set(key, { label, revenueUsd: 0, tradeCount: 0, volumeUsd: 0 });
      }
    }

    for (const r of rows) {
      const { key } = getIsoWeekKey(new Date(r.timestamp));
      const b = buckets.get(key);
      if (b) {
        b.revenueUsd += r.revenue_usd;
        b.tradeCount += 1;
        b.volumeUsd += r.basis_usd;
      }
    }
  } else {
    const startYear = now.getUTCFullYear() - 4;
    for (let y = startYear; y <= now.getUTCFullYear(); y++) {
      const key = String(y);
      orderedKeys.push(key);
      buckets.set(key, { label: key, revenueUsd: 0, tradeCount: 0, volumeUsd: 0 });
    }

    for (const r of rows) {
      const key = r.timestamp.slice(0, 4);
      const b = buckets.get(key);
      if (b) {
        b.revenueUsd += r.revenue_usd;
        b.tradeCount += 1;
        b.volumeUsd += r.basis_usd;
      }
    }
  }

  return orderedKeys.map((key, idx) => {
    const cur = buckets.get(key)!;
    const prev = idx > 0 ? buckets.get(orderedKeys[idx - 1])?.revenueUsd ?? 0 : 0;
    return {
      periodKey: key,
      label: cur.label,
      revenueUsd: cur.revenueUsd,
      previousRevenueUsd: prev,
      tradeCount: cur.tradeCount,
      volumeUsd: cur.volumeUsd,
    };
  });
}
