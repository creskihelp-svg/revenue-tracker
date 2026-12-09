import { db, queryOne } from './db.js';
import type { ChainId } from '../src/types/tracker.js';

const LLAMA_CHAIN_PREFIX: Record<ChainId, string> = {
  ethereum: 'ethereum',
  arbitrum: 'arbitrum',
  base: 'base',
  optimism: 'optimism',
  polygon: 'polygon',
  bsc: 'bsc',
  solana: 'solana',
  usdt: 'ethereum',
};

const STABLE_SYMBOLS = new Set([
  'USDC',
  'USDT',
  'DAI',
  'USDS',
  'FDUSD',
  'TUSD',
  'PYUSD',
  'USDE',
  'FRAX',
  'LUSD',
  'GHO',
  'CRVUSD',
  'USDC.E',
  'USDCE',
]);

const NATIVE_COINGECKO_ID: Record<ChainId, string> = {
  ethereum: 'coingecko:ethereum',
  arbitrum: 'coingecko:ethereum',
  base: 'coingecko:ethereum',
  optimism: 'coingecko:ethereum',
  polygon: 'coingecko:matic-network',
  bsc: 'coingecko:binancecoin',
  solana: 'coingecko:solana',
  usdt: 'coingecko:tether',
};

export function isStablecoinSymbol(symbol: string): boolean {
  return STABLE_SYMBOLS.has(symbol.trim().toUpperCase());
}

export function buildLlamaKey(chain: ChainId, tokenAddress: string): string {
  const addr = tokenAddress.trim();
  if (addr === 'native' || addr === '0x0000000000000000000000000000000000000000') {
    return NATIVE_COINGECKO_ID[chain];
  }
  const normalizedAddr =
    chain === 'solana' || chain === 'usdt' ? addr : addr.toLowerCase();
  return `${LLAMA_CHAIN_PREFIX[chain]}:${normalizedAddr}`;
}

function getCachedPrice(cacheKey: string, maxAgeMs: number): number | null | undefined {
  const row = queryOne<{ price_usd: number | null; updated_at: number }>(
    'SELECT price_usd, updated_at FROM token_prices WHERE cache_key = ?',
    cacheKey
  );

  if (!row) return undefined;
  if (Date.now() - row.updated_at > maxAgeMs) return undefined;
  return row.price_usd;
}

function setCachedPrice(cacheKey: string, priceUsd: number | null): void {
  db.prepare(
    'INSERT INTO token_prices (cache_key, price_usd, updated_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET price_usd = excluded.price_usd, updated_at = excluded.updated_at'
  ).run(cacheKey, priceUsd, Date.now());
}

export async function fetchCurrentPricesBatch(
  items: Array<{ chain: ChainId; tokenAddress: string; symbol?: string }>
): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>();
  const toFetch: string[] = [];
  const keyToOriginal = new Map<string, string>();

  for (const item of items) {
    const llamaKey = buildLlamaKey(item.chain, item.tokenAddress);
    if (item.symbol && isStablecoinSymbol(item.symbol)) {
      result.set(llamaKey, 1);
      continue;
    }
    const cacheKey = `cur:${llamaKey}`;
    const cached = getCachedPrice(cacheKey, 5 * 60 * 1000); // 5 min TTL
    if (cached !== undefined) {
      result.set(llamaKey, cached);
    } else if (!keyToOriginal.has(llamaKey)) {
      keyToOriginal.set(llamaKey, cacheKey);
      toFetch.push(llamaKey);
    }
  }

  // Batch up to 35 keys per DeFiLlama call
  for (let i = 0; i < toFetch.length; i += 35) {
    const chunk = toFetch.slice(i, i + 35);
    try {
      const url = `https://coins.llama.fi/prices/current/${chunk.map(encodeURIComponent).join(',')}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          coins?: Record<string, { price?: number }>;
        };
        for (const k of chunk) {
          const price = data.coins?.[k]?.price;
          const val = typeof price === 'number' && Number.isFinite(price) ? price : null;
          result.set(k, val);
          setCachedPrice(`cur:${k}`, val);
        }
      }
    } catch {
      for (const k of chunk) {
        if (!result.has(k)) result.set(k, null);
      }
    }
  }

  return result;
}

export async function fetchHistoricalPrice(
  chain: ChainId,
  tokenAddress: string,
  timestampMs: number,
  symbol?: string
): Promise<number | null> {
  if (symbol && isStablecoinSymbol(symbol)) return 1;

  const llamaKey = buildLlamaKey(chain, tokenAddress);
  // Bucket historical prices to 15-minute intervals for fast caching
  const tsSeconds = Math.floor(timestampMs / 1000);
  const bucketTs = Math.floor(tsSeconds / 900) * 900;
  const cacheKey = `hist:${bucketTs}:${llamaKey}`;

  const cached = getCachedPrice(cacheKey, 30 * 24 * 60 * 60 * 1000); // 30 days cache
  if (cached !== undefined) {
    return cached;
  }

  try {
    const url = `https://coins.llama.fi/prices/historical/${tsSeconds}/${encodeURIComponent(llamaKey)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        coins?: Record<string, { price?: number }>;
      };
      const price = data.coins?.[llamaKey]?.price;
      const val = typeof price === 'number' && Number.isFinite(price) ? price : null;
      setCachedPrice(cacheKey, val);
      return val;
    }
  } catch {
    // Graceful fallback
  }

  setCachedPrice(cacheKey, null);
  return null;
}
