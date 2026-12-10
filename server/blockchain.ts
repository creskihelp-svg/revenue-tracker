import {
  SUPPORTED_CHAINS,
  type ChainId,
  type ProviderHealthStatus,
  type TradeSide,
} from '../src/types/tracker.js';
import {
  buildLlamaKey,
  fetchCurrentPricesBatch,
  fetchHistoricalPrice,
  isStablecoinSymbol,
} from './pricing.js';

export interface NormalizedOnChainTrade {
  tx_hash: string;
  log_index: string;
  chain: ChainId;
  side: TradeSide;
  token_address: string;
  token_symbol: string;
  token_name: string;
  amount: number;
  price_usd: number | null;
  value_usd: number | null;
  timestamp: string;
  timestamp_ms: number;
  explorer_url: string;
  counterparty: string | null;
  method: string | null;
}

export interface ChainFetchResult {
  trades: NormalizedOnChainTrade[];
  provider: string;
  status: ProviderHealthStatus['status'];
  message: string;
}

const BLOCKSCOUT_BASES: Partial<Record<ChainId, string>> = {
  ethereum: 'https://eth.blockscout.com',
  base: 'https://base.blockscout.com',
  arbitrum: 'https://arbitrum.blockscout.com',
  optimism: 'https://optimism.blockscout.com',
  polygon: 'https://polygon.blockscout.com',
};

const ETHERSCAN_CHAIN_IDS: Partial<Record<ChainId, number>> = {
  ethereum: 1,
  optimism: 10,
  bsc: 56,
  polygon: 137,
  base: 8453,
  arbitrum: 42161,
};

const QUOTE_SYMBOLS = new Set([
  'USDC',
  'USDT',
  'DAI',
  'USDS',
  'FDUSD',
  'TUSD',
  'PYUSD',
  'USDE',
  'FRAX',
  'WETH',
  'ETH',
  'SOL',
  'WSOL',
  'POL',
  'MATIC',
  'WMATIC',
  'WPOL',
  'BNB',
  'WBNB',
]);

const SPAM_PATTERNS = [
  /https?:\/\//i,
  /\.com\b/i,
  /\.org\b/i,
  /\.net\b/i,
  /\.io\b/i,
  /\.xyz\b/i,
  /t\.me\//i,
  /\bclaim\b/i,
  /\bairdrop\b/i,
  /\bvoucher\b/i,
  /\breward\b/i,
  /\bvisit\b/i,
];

function isLikelySpamToken(symbol: string, name: string): boolean {
  if (!symbol || symbol.length > 20) return true;
  const combined = `${symbol} ${name}`;
  return SPAM_PATTERNS.some((re) => re.test(combined));
}

function formatUnits(rawValue: string, decimals: number): number {
  try {
    const clean = rawValue.replace(/^0+/, '') || '0';
    if (clean === '0') return 0;
    const d = Math.max(0, Math.min(36, decimals));
    if (d === 0) return Number(clean);
    const padded = clean.padStart(d + 1, '0');
    const whole = padded.slice(0, padded.length - d);
    const frac = padded.slice(padded.length - d, padded.length - d + 8);
    const num = Number(`${whole}.${frac}`);
    return Number.isFinite(num) ? num : 0;
  } catch {
    return 0;
  }
}

interface RawLeg {
  txHash: string;
  logIndex: string;
  direction: 'IN' | 'OUT';
  tokenAddress: string;
  tokenSymbol: string;
  tokenName: string;
  amount: number;
  exchangeRateUsd: number | null;
  timestampMs: number;
  counterparty: string | null;
  method: string | null;
}

async function resolveLegsToTrades(
  legs: RawLeg[],
  chain: ChainId,
  explorerBaseOverride?: string
): Promise<NormalizedOnChainTrade[]> {
  const explorerBase = explorerBaseOverride ?? SUPPORTED_CHAINS[chain].explorerTxBase;

  // Group legs by txHash to detect swaps vs simple transfers
  const byTx = new Map<string, RawLeg[]>();
  for (const leg of legs) {
    if (leg.amount <= 0) continue;
    if (isLikelySpamToken(leg.tokenSymbol, leg.tokenName)) continue;
    const arr = byTx.get(leg.txHash) ?? [];
    arr.push(leg);
    byTx.set(leg.txHash, arr);
  }

  const trades: NormalizedOnChainTrade[] = [];

  for (const [txHash, txLegs] of byTx.entries()) {
    const incoming = txLegs.filter((l) => l.direction === 'IN');
    const outgoing = txLegs.filter((l) => l.direction === 'OUT');

    // Compute known USD values for legs (either exchangeRate or stablecoin)
    const getLegUsd = async (leg: RawLeg): Promise<{ price: number | null; value: number | null }> => {
      if (isStablecoinSymbol(leg.tokenSymbol)) {
        return { price: 1, value: leg.amount };
      }
      if (leg.exchangeRateUsd && leg.exchangeRateUsd > 0) {
        return { price: leg.exchangeRateUsd, value: leg.amount * leg.exchangeRateUsd };
      }
      const hist = await fetchHistoricalPrice(chain, leg.tokenAddress, leg.timestampMs, leg.tokenSymbol);
      if (hist && hist > 0) {
        return { price: hist, value: leg.amount * hist };
      }
      return { price: null, value: null };
    };

    // Case 1: Swap detected (both outgoing and incoming in the same transaction)
    if (incoming.length > 0 && outgoing.length > 0) {
      const primaryOut = outgoing[0];
      const primaryIn = incoming[0];

      const outIsQuote = QUOTE_SYMBOLS.has(primaryOut.tokenSymbol.toUpperCase());
      const inIsQuote = QUOTE_SYMBOLS.has(primaryIn.tokenSymbol.toUpperCase());

      if (outIsQuote && !inIsQuote) {
        // Bought primaryIn using quote asset primaryOut
        const outQuoteVal = await getLegUsd(primaryOut);
        const inVal = await getLegUsd(primaryIn);
        const totalUsd = outQuoteVal.value ?? inVal.value;
        const unitPrice =
          totalUsd !== null && primaryIn.amount > 0
            ? totalUsd / primaryIn.amount
            : inVal.price;

        trades.push({
          tx_hash: txHash,
          log_index: primaryIn.logIndex,
          chain,
          side: 'BUY',
          token_address: primaryIn.tokenAddress,
          token_symbol: primaryIn.tokenSymbol,
          token_name: primaryIn.tokenName,
          amount: primaryIn.amount,
          price_usd: unitPrice,
          value_usd: totalUsd,
          timestamp: new Date(primaryIn.timestampMs).toISOString(),
          timestamp_ms: primaryIn.timestampMs,
          explorer_url: `${explorerBase}${txHash}`,
          counterparty: primaryIn.counterparty,
          method: primaryIn.method || 'swap',
        });
        continue;
      }

      if (!outIsQuote && inIsQuote) {
        // Sold primaryOut for quote asset primaryIn
        const inQuoteVal = await getLegUsd(primaryIn);
        const outVal = await getLegUsd(primaryOut);
        const totalUsd = inQuoteVal.value ?? outVal.value;
        const unitPrice =
          totalUsd !== null && primaryOut.amount > 0
            ? totalUsd / primaryOut.amount
            : outVal.price;

        trades.push({
          tx_hash: txHash,
          log_index: primaryOut.logIndex,
          chain,
          side: 'SELL',
          token_address: primaryOut.tokenAddress,
          token_symbol: primaryOut.tokenSymbol,
          token_name: primaryOut.tokenName,
          amount: primaryOut.amount,
          price_usd: unitPrice,
          value_usd: totalUsd,
          timestamp: new Date(primaryOut.timestampMs).toISOString(),
          timestamp_ms: primaryOut.timestampMs,
          explorer_url: `${explorerBase}${txHash}`,
          counterparty: primaryOut.counterparty,
          method: primaryOut.method || 'swap',
        });
        continue;
      }

      // Quote-to-quote (e.g. ETH -> USDC) or Token-to-token swap:
      // Record outgoing as SELL and incoming as BUY (except avoid duplicate noise on pure wrapping WETH<->ETH)
      const isWrapUnwrap =
        (primaryOut.tokenSymbol === 'ETH' && primaryIn.tokenSymbol === 'WETH') ||
        (primaryOut.tokenSymbol === 'WETH' && primaryIn.tokenSymbol === 'ETH') ||
        (primaryOut.tokenSymbol === 'SOL' && primaryIn.tokenSymbol === 'WSOL') ||
        (primaryOut.tokenSymbol === 'WSOL' && primaryIn.tokenSymbol === 'SOL');

      if (!isWrapUnwrap) {
        const outVal = await getLegUsd(primaryOut);
        const inVal = await getLegUsd(primaryIn);
        const sharedUsd = outVal.value ?? inVal.value;

        trades.push({
          tx_hash: txHash,
          log_index: `${primaryOut.logIndex}-sell`,
          chain,
          side: 'SELL',
          token_address: primaryOut.tokenAddress,
          token_symbol: primaryOut.tokenSymbol,
          token_name: primaryOut.tokenName,
          amount: primaryOut.amount,
          price_usd:
            outVal.price ??
            (sharedUsd !== null && primaryOut.amount > 0
              ? sharedUsd / primaryOut.amount
              : null),
          value_usd: outVal.value ?? sharedUsd,
          timestamp: new Date(primaryOut.timestampMs).toISOString(),
          timestamp_ms: primaryOut.timestampMs,
          explorer_url: `${explorerBase}${txHash}`,
          counterparty: primaryOut.counterparty,
          method: primaryOut.method || 'swap',
        });

        trades.push({
          tx_hash: txHash,
          log_index: `${primaryIn.logIndex}-buy`,
          chain,
          side: 'BUY',
          token_address: primaryIn.tokenAddress,
          token_symbol: primaryIn.tokenSymbol,
          token_name: primaryIn.tokenName,
          amount: primaryIn.amount,
          price_usd:
            inVal.price ??
            (sharedUsd !== null && primaryIn.amount > 0
              ? sharedUsd / primaryIn.amount
              : null),
          value_usd: inVal.value ?? sharedUsd,
          timestamp: new Date(primaryIn.timestampMs).toISOString(),
          timestamp_ms: primaryIn.timestampMs,
          explorer_url: `${explorerBase}${txHash}`,
          counterparty: primaryIn.counterparty,
          method: primaryIn.method || 'swap',
        });
      }
      continue;
    }

    // Case 2: Single-sided transfer (e.g. token buy/receive or sell/send)
    for (const leg of txLegs) {
      const val = await getLegUsd(leg);
      // Skip zero-price unverified dust transfers unless it's a known symbol or has value
      if (val.value !== null && val.value < 0.01 && leg.amount < 0.0001) continue;

      trades.push({
        tx_hash: txHash,
        log_index: leg.logIndex,
        chain,
        side: leg.direction === 'IN' ? 'BUY' : 'SELL',
        token_address: leg.tokenAddress,
        token_symbol: leg.tokenSymbol,
        token_name: leg.tokenName,
        amount: leg.amount,
        price_usd: val.price,
        value_usd: val.value,
        timestamp: new Date(leg.timestampMs).toISOString(),
        timestamp_ms: leg.timestampMs,
        explorer_url: `${explorerBase}${txHash}`,
        counterparty: leg.counterparty,
        method: leg.method || 'transfer',
      });
    }
  }

  return trades.sort((a, b) => b.timestamp_ms - a.timestamp_ms);
}

interface BlockscoutTransferItem {
  tx_hash?: string;
  transaction_hash?: string;
  log_index?: string | number;
  from?: { hash?: string };
  to?: { hash?: string };
  token?: {
    address?: string;
    address_hash?: string;
    symbol?: string;
    name?: string;
    decimals?: string | number | null;
    exchange_rate?: string | null;
    reputation?: string | null;
    type?: string;
  };
  total?: {
    value?: string;
    decimals?: string | number | null;
  };
  timestamp?: string;
  method?: string | null;
}

interface BlockscoutTxItem {
  hash: string;
  from?: { hash?: string };
  to?: { hash?: string };
  value?: string;
  timestamp?: string;
  method?: string | null;
  status?: string;
  exchange_rate?: string | null;
}

async function fetchViaBlockscout(
  walletAddress: string,
  chain: ChainId
): Promise<ChainFetchResult> {
  const baseUrl = BLOCKSCOUT_BASES[chain];
  if (!baseUrl) {
    return {
      trades: [],
      provider: 'Blockscout',
      status: 'requires_key',
      message: `No public Blockscout endpoint for ${SUPPORTED_CHAINS[chain].name}. Configure ETHERSCAN_API_KEY in server environment.`,
    };
  }

  const normalizedWallet = walletAddress.toLowerCase();

  try {
    const [tokenRes, txRes] = await Promise.all([
      fetch(`${baseUrl}/api/v2/addresses/${walletAddress}/token-transfers?type=ERC-20`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      }),
      fetch(`${baseUrl}/api/v2/addresses/${walletAddress}/transactions`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      }),
    ]);

    if (tokenRes.status === 429 || txRes.status === 429) {
      return {
        trades: [],
        provider: 'Blockscout v2',
        status: 'rate_limited',
        message: `Blockscout rate limit reached for ${SUPPORTED_CHAINS[chain].name}. Configure ETHERSCAN_API_KEY or ALCHEMY_API_KEY for dedicated limits.`,
      };
    }

    if (!tokenRes.ok) {
      return {
        trades: [],
        provider: 'Blockscout v2',
        status: 'degraded',
        message: `Blockscout returned HTTP ${tokenRes.status} for ${SUPPORTED_CHAINS[chain].name}.`,
      };
    }

    const tokenData = (await tokenRes.json()) as { items?: BlockscoutTransferItem[] };
    const txData = txRes.ok
      ? ((await txRes.json()) as { items?: BlockscoutTxItem[] })
      : { items: [] };

    const legs: RawLeg[] = [];
    const txNativeMap = new Map<string, BlockscoutTxItem>();
    for (const tx of txData.items ?? []) {
      if (tx.status === 'error') continue;
      txNativeMap.set(tx.hash, tx);
    }

    const tokenItems = (tokenData.items ?? []).slice(0, 60);
    const seenHashes = new Set<string>();

    for (const item of tokenItems) {
      const txHash = item.transaction_hash ?? item.tx_hash;
      if (!txHash) continue;
      if (item.token?.reputation === 'scam') continue;

      const fromAddr = item.from?.hash?.toLowerCase() ?? '';
      const toAddr = item.to?.hash?.toLowerCase() ?? '';
      if (fromAddr !== normalizedWallet && toAddr !== normalizedWallet) continue;

      const decimals = Number(item.total?.decimals ?? item.token?.decimals ?? 18) || 18;
      const rawVal = item.total?.value ?? '0';
      const amount = formatUnits(rawVal, decimals);
      if (amount <= 0) continue;

      const symbol = (item.token?.symbol ?? '').trim() || 'TOKEN';
      const name = (item.token?.name ?? symbol).trim();
      const tokenAddr =
        item.token?.address_hash ?? item.token?.address ?? '0x0000000000000000000000000000000000000000';
      const rate = item.token?.exchange_rate ? Number(item.token.exchange_rate) : null;
      const tsMs = item.timestamp ? Date.parse(item.timestamp) : Date.now();
      const direction = toAddr === normalizedWallet ? 'IN' : 'OUT';

      seenHashes.add(txHash);
      legs.push({
        txHash,
        logIndex: String(item.log_index ?? legs.length),
        direction,
        tokenAddress: tokenAddr,
        tokenSymbol: symbol,
        tokenName: name,
        amount,
        exchangeRateUsd: rate && Number.isFinite(rate) ? rate : null,
        timestampMs: Number.isFinite(tsMs) ? tsMs : Date.now(),
        counterparty: direction === 'IN' ? fromAddr : toAddr,
        method: item.method ?? null,
      });
    }

    // Attach native ETH/POL value transfers that pair with token transfers (e.g., ETH -> ERC20 swap)
    // OR pure significant native transfers
    for (const tx of txData.items ?? []) {
      if (tx.status === 'error') continue;
      const fromAddr = tx.from?.hash?.toLowerCase() ?? '';
      const toAddr = tx.to?.hash?.toLowerCase() ?? '';
      if (fromAddr !== normalizedWallet && toAddr !== normalizedWallet) continue;

      const nativeAmount = formatUnits(tx.value ?? '0', 18);
      if (nativeAmount <= 0.0001) continue;

      const tsMs = tx.timestamp ? Date.parse(tx.timestamp) : Date.now();
      const rate = tx.exchange_rate ? Number(tx.exchange_rate) : null;
      const direction = toAddr === normalizedWallet ? 'IN' : 'OUT';
      const nativeSym = SUPPORTED_CHAINS[chain].nativeSymbol;

      // Include native leg if paired with an ERC20 transfer in same tx (for accurate DEX swap pricing)
      // or if it's a direct native transfer
      legs.push({
        txHash: tx.hash,
        logIndex: 'native',
        direction,
        tokenAddress: 'native',
        tokenSymbol: nativeSym,
        tokenName: SUPPORTED_CHAINS[chain].name,
        amount: nativeAmount,
        exchangeRateUsd: rate && Number.isFinite(rate) ? rate : null,
        timestampMs: Number.isFinite(tsMs) ? tsMs : Date.now(),
        counterparty: direction === 'IN' ? fromAddr : toAddr,
        method: tx.method ?? (seenHashes.has(tx.hash) ? 'swap' : 'transfer'),
      });
    }

    const trades = await resolveLegsToTrades(legs, chain);
    return {
      trades,
      provider: 'Blockscout v2',
      status: 'operational',
      message: `Connected to Blockscout v2 (${SUPPORTED_CHAINS[chain].name})`,
    };
  } catch (err) {
    return {
      trades: [],
      provider: 'Blockscout v2',
      status: 'degraded',
      message: err instanceof Error ? err.message : 'Failed to reach Blockscout API',
    };
  }
}

interface EtherscanTokenTx {
  hash: string;
  timeStamp: string;
  from: string;
  to: string;
  value: string;
  tokenName: string;
  tokenSymbol: string;
  tokenDecimal: string;
  contractAddress: string;
  functionName?: string;
}

async function fetchViaEtherscanV2(
  walletAddress: string,
  chain: ChainId,
  apiKey: string
): Promise<ChainFetchResult> {
  const chainIdNum = ETHERSCAN_CHAIN_IDS[chain];
  if (!chainIdNum) {
    return {
      trades: [],
      provider: 'Etherscan V2',
      status: 'degraded',
      message: `Etherscan V2 does not support ${chain}`,
    };
  }

  const normalizedWallet = walletAddress.toLowerCase();

  try {
    const url = `https://api.etherscan.io/v2/api?chainid=${chainIdNum}&module=account&action=tokentx&address=${walletAddress}&page=1&offset=60&sort=desc&apikey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) {
      return {
        trades: [],
        provider: 'Etherscan V2',
        status: 'degraded',
        message: `Etherscan V2 returned HTTP ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      status?: string;
      message?: string;
      result?: EtherscanTokenTx[] | string;
    };

    if (typeof json.result === 'string') {
      if (json.message === 'No transactions found') {
        return {
          trades: [],
          provider: 'Etherscan V2',
          status: 'operational',
          message: `Connected to Etherscan V2 (${SUPPORTED_CHAINS[chain].name})`,
        };
      }
      return {
        trades: [],
        provider: 'Etherscan V2',
        status: 'degraded',
        message: json.result,
      };
    }

    const items = Array.isArray(json.result) ? json.result : [];
    const legs: RawLeg[] = [];

    items.forEach((item, idx) => {
      const fromAddr = (item.from ?? '').toLowerCase();
      const toAddr = (item.to ?? '').toLowerCase();
      if (fromAddr !== normalizedWallet && toAddr !== normalizedWallet) return;

      const decimals = Number.parseInt(item.tokenDecimal || '18', 10) || 18;
      const amount = formatUnits(item.value || '0', decimals);
      if (amount <= 0) return;

      const direction = toAddr === normalizedWallet ? 'IN' : 'OUT';
      const tsMs = (Number.parseInt(item.timeStamp, 10) || 0) * 1000;
      const methodRaw = item.functionName ? item.functionName.split('(')[0] : null;

      legs.push({
        txHash: item.hash,
        logIndex: String(idx),
        direction,
        tokenAddress: item.contractAddress,
        tokenSymbol: item.tokenSymbol || 'TOKEN',
        tokenName: item.tokenName || item.tokenSymbol || 'Token',
        amount,
        exchangeRateUsd: null,
        timestampMs: tsMs || Date.now(),
        counterparty: direction === 'IN' ? fromAddr : toAddr,
        method: methodRaw,
      });
    });

    const trades = await resolveLegsToTrades(legs, chain);
    return {
      trades,
      provider: 'Etherscan V2',
      status: 'operational',
      message: `Connected to Etherscan V2 (${SUPPORTED_CHAINS[chain].name})`,
    };
  } catch (err) {
    return {
      trades: [],
      provider: 'Etherscan V2',
      status: 'degraded',
      message: err instanceof Error ? err.message : 'Etherscan V2 request failed',
    };
  }
}

interface HeliusTx {
  signature: string;
  timestamp: number;
  type: string;
  tokenTransfers?: Array<{
    fromUserAccount?: string;
    toUserAccount?: string;
    mint: string;
    tokenAmount: number;
  }>;
  nativeTransfers?: Array<{
    fromUserAccount?: string;
    toUserAccount?: string;
    amount: number;
  }>;
}

async function resolveSolanaTokenMetadata(
  mints: string[]
): Promise<Map<string, { symbol: string; name: string }>> {
  const metaMap = new Map<string, { symbol: string; name: string }>();
  metaMap.set('So11111111111111111111111111111111111111112', {
    symbol: 'SOL',
    name: 'Wrapped SOL',
  });
  metaMap.set('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', {
    symbol: 'USDC',
    name: 'USD Coin',
  });
  metaMap.set('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', {
    symbol: 'USDT',
    name: 'Tether USD',
  });

  const missing = [...new Set(mints)].filter((m) => !metaMap.has(m));
  if (missing.length === 0) return metaMap;

  // Query DexScreener public token endpoint (batches up to 30 mints)
  for (let i = 0; i < missing.length; i += 30) {
    const chunk = missing.slice(i, i + 30);
    try {
      const res = await fetch(
        `https://api.dexscreener.com/tokens/v1/solana/${chunk.join(',')}`,
        { signal: AbortSignal.timeout(7000) }
      );
      if (res.ok) {
        const pairs = (await res.json()) as Array<{
          baseToken?: { address?: string; symbol?: string; name?: string };
        }>;
        if (Array.isArray(pairs)) {
          for (const pair of pairs) {
            const addr = pair.baseToken?.address;
            if (addr && !metaMap.has(addr) && pair.baseToken?.symbol) {
              metaMap.set(addr, {
                symbol: pair.baseToken.symbol,
                name: pair.baseToken.name || pair.baseToken.symbol,
              });
            }
          }
        }
      }
    } catch {
      // ignore metadata fallback failures
    }
  }

  return metaMap;
}

async function fetchSolanaActivity(walletAddress: string): Promise<ChainFetchResult> {
  const heliusKey = process.env.HELIUS_API_KEY?.trim();

  if (heliusKey) {
    try {
      const res = await fetch(
        `https://api.helius.xyz/v0/addresses/${walletAddress}/transactions?api-key=${encodeURIComponent(heliusKey)}&limit=40`,
        { signal: AbortSignal.timeout(12000) }
      );

      if (res.status === 429) {
        return {
          trades: [],
          provider: 'Helius Solana API',
          status: 'rate_limited',
          message: 'Helius API rate limit reached.',
        };
      }

      if (!res.ok) {
        return {
          trades: [],
          provider: 'Helius Solana API',
          status: 'degraded',
          message: `Helius API returned HTTP ${res.status}`,
        };
      }

      const txs = (await res.json()) as HeliusTx[];
      const allMints: string[] = [];
      for (const tx of txs) {
        for (const t of tx.tokenTransfers ?? []) {
          if (t.mint) allMints.push(t.mint);
        }
      }
      const meta = await resolveSolanaTokenMetadata(allMints);
      const legs: RawLeg[] = [];

      for (const tx of txs) {
        const tsMs = (tx.timestamp || 0) * 1000 || Date.now();
        (tx.tokenTransfers ?? []).forEach((t, idx) => {
          if (!t.tokenAmount || t.tokenAmount <= 0) return;
          const isIn = t.toUserAccount === walletAddress;
          const isOut = t.fromUserAccount === walletAddress;
          if (!isIn && !isOut) return;

          const info = meta.get(t.mint) ?? {
            symbol: `${t.mint.slice(0, 4)}..${t.mint.slice(-3)}`,
            name: 'SPL Token',
          };

          legs.push({
            txHash: tx.signature,
            logIndex: String(idx),
            direction: isIn ? 'IN' : 'OUT',
            tokenAddress: t.mint,
            tokenSymbol: info.symbol,
            tokenName: info.name,
            amount: t.tokenAmount,
            exchangeRateUsd: null,
            timestampMs: tsMs,
            counterparty: isIn ? (t.fromUserAccount ?? null) : (t.toUserAccount ?? null),
            method: tx.type?.toLowerCase() ?? null,
          });
        });
      }

      const trades = await resolveLegsToTrades(legs, 'solana');
      return {
        trades,
        provider: 'Helius Solana API',
        status: 'operational',
        message: 'Connected to Helius Enhanced Solana API',
      };
    } catch (err) {
      return {
        trades: [],
        provider: 'Helius Solana API',
        status: 'degraded',
        message: err instanceof Error ? err.message : 'Helius request failed',
      };
    }
  }

  // Public / Custom Solana JSON-RPC fallback (supports failover & avoids multi-call batch rejections on public RPCs)
  const customRpc = process.env.SOLANA_RPC_URL?.trim();
  const rpcCandidates = customRpc
    ? [
        customRpc,
        'https://solana-rpc.publicnode.com',
        'https://api.mainnet-beta.solana.com',
      ]
    : ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];

  try {
    let activeRpcUrl = rpcCandidates[0];
    let validSigs: Array<{ signature: string; blockTime?: number; err?: unknown }> = [];
    let sigFetched = false;
    let sawRateLimit = false;
    let lastErrorMsg = 'Solana RPC request failed';

    for (const candidateUrl of rpcCandidates) {
      try {
        const sigRes = await fetch(candidateUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getSignaturesForAddress',
            params: [walletAddress, { limit: 15 }],
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (sigRes.status === 429) {
          sawRateLimit = true;
          lastErrorMsg =
            'Public Solana RPC rate-limited this request. Add HELIUS_API_KEY in Vercel Environment Variables for dedicated Solana indexing.';
          continue;
        }

        if (!sigRes.ok) {
          lastErrorMsg = `Solana RPC returned HTTP ${sigRes.status}`;
          continue;
        }

        const sigJson = (await sigRes.json()) as {
          result?: Array<{ signature: string; blockTime?: number; err?: unknown }>;
          error?: { message?: string };
        };

        if (sigJson.error) {
          lastErrorMsg = sigJson.error.message || 'Solana RPC error';
          continue;
        }

        activeRpcUrl = candidateUrl;
        validSigs = (sigJson.result ?? []).filter((s) => !s.err).slice(0, 8);
        sigFetched = true;
        break;
      } catch (err) {
        lastErrorMsg = err instanceof Error ? err.message : 'Solana RPC request failed';
      }
    }

    if (!sigFetched) {
      return {
        trades: [],
        provider: 'Solana Public RPC',
        status: sawRateLimit ? 'rate_limited' : 'degraded',
        message: lastErrorMsg,
      };
    }

    if (validSigs.length === 0) {
      return {
        trades: [],
        provider: 'Solana Public RPC',
        status: 'operational',
        message: 'Connected to Solana Mainnet RPC (no recent transactions)',
      };
    }

    type SolanaTxItem = {
      result?: {
        blockTime?: number;
        transaction?: {
          signatures?: string[];
          message?: { accountKeys?: Array<{ pubkey?: string } | string> };
        };
        meta?: {
          preBalances?: number[];
          postBalances?: number[];
          fee?: number;
          preTokenBalances?: Array<{
            owner?: string;
            mint: string;
            uiTokenAmount?: { uiAmount?: number | null };
          }>;
          postTokenBalances?: Array<{
            owner?: string;
            mint: string;
            uiTokenAmount?: { uiAmount?: number | null };
          }>;
        };
      };
    };

    const fetchSingleTx = async (signature: string): Promise<SolanaTxItem | null> => {
      const orderedUrls = [
        activeRpcUrl,
        ...rpcCandidates.filter((u) => u !== activeRpcUrl),
      ];
      for (const candidateUrl of orderedUrls) {
        try {
          const txRes = await fetch(candidateUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'getTransaction',
              params: [
                signature,
                { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 },
              ],
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (txRes.status === 429) {
            sawRateLimit = true;
            continue;
          }
          if (!txRes.ok) continue;
          const parsed = (await txRes.json()) as SolanaTxItem & { error?: unknown };
          if (parsed && parsed.result) {
            return parsed;
          }
        } catch {
          // try next RPC candidate
        }
      }
      return null;
    };

    // Fetch individual transactions in small pairs to avoid public RPC batch restrictions
    const parsedList: SolanaTxItem[] = [];
    for (let i = 0; i < validSigs.length; i += 2) {
      const pair = validSigs.slice(i, i + 2);
      const settled = await Promise.all(pair.map((s) => fetchSingleTx(s.signature)));
      for (const item of settled) {
        if (item) parsedList.push(item);
      }
      if (i + 2 < validSigs.length) {
        await new Promise((r) => setTimeout(r, 120));
      }
    }

    if (parsedList.length === 0 && validSigs.length > 0) {
      return {
        trades: [],
        provider: 'Solana Public RPC',
        status: sawRateLimit ? 'rate_limited' : 'degraded',
        message: sawRateLimit
          ? 'Public Solana RPC rate-limited transaction lookups. Add HELIUS_API_KEY in Vercel Environment Variables for dedicated Solana indexing.'
          : 'Unable to retrieve Solana transaction details from public RPC.',
      };
    }

    const allMints: string[] = [];
    for (const item of parsedList) {
      for (const tb of item.result?.meta?.postTokenBalances ?? []) {
        if (tb.mint) allMints.push(tb.mint);
      }
      for (const tb of item.result?.meta?.preTokenBalances ?? []) {
        if (tb.mint) allMints.push(tb.mint);
      }
    }

    const metaMap = await resolveSolanaTokenMetadata(allMints);
    const legs: RawLeg[] = [];

    for (const item of parsedList) {
      const tx = item.result;
      if (!tx || !tx.meta) continue;
      const signature = tx.transaction?.signatures?.[0];
      if (!signature) continue;
      const tsMs = (tx.blockTime ?? Math.floor(Date.now() / 1000)) * 1000;

      // Aggregate SPL token balance deltas for this wallet
      const preMap = new Map<string, number>();
      const postMap = new Map<string, number>();

      for (const b of tx.meta.preTokenBalances ?? []) {
        if (b.owner === walletAddress) {
          preMap.set(b.mint, (preMap.get(b.mint) ?? 0) + (b.uiTokenAmount?.uiAmount ?? 0));
        }
      }
      for (const b of tx.meta.postTokenBalances ?? []) {
        if (b.owner === walletAddress) {
          postMap.set(b.mint, (postMap.get(b.mint) ?? 0) + (b.uiTokenAmount?.uiAmount ?? 0));
        }
      }

      const mintSet = new Set([...preMap.keys(), ...postMap.keys()]);
      let idx = 0;
      for (const mint of mintSet) {
        const delta = (postMap.get(mint) ?? 0) - (preMap.get(mint) ?? 0);
        if (Math.abs(delta) < 1e-8) continue;
        const info = metaMap.get(mint) ?? {
          symbol: `${mint.slice(0, 4)}..${mint.slice(-3)}`,
          name: 'SPL Token',
        };
        legs.push({
          txHash: signature,
          logIndex: `spl-${idx++}`,
          direction: delta > 0 ? 'IN' : 'OUT',
          tokenAddress: mint,
          tokenSymbol: info.symbol,
          tokenName: info.name,
          amount: Math.abs(delta),
          exchangeRateUsd: null,
          timestampMs: tsMs,
          counterparty: null,
          method: 'on-chain',
        });
      }

      // Check native SOL delta for the wallet (excluding tx fee if wallet is fee payer)
      const keys = (tx.transaction?.message?.accountKeys ?? []).map((k) =>
        typeof k === 'string' ? k : (k.pubkey ?? '')
      );
      const walletIdx = keys.indexOf(walletAddress);
      if (walletIdx >= 0 && tx.meta.preBalances && tx.meta.postBalances) {
        const preSol = tx.meta.preBalances[walletIdx] ?? 0;
        const postSol = tx.meta.postBalances[walletIdx] ?? 0;
        const fee = walletIdx === 0 ? (tx.meta.fee ?? 0) : 0;
        const deltaSol = (postSol - preSol + fee) / 1e9;
        if (Math.abs(deltaSol) > 0.0005) {
          legs.push({
            txHash: signature,
            logIndex: 'native-sol',
            direction: deltaSol > 0 ? 'IN' : 'OUT',
            tokenAddress: 'native',
            tokenSymbol: 'SOL',
            tokenName: 'Solana',
            amount: Math.abs(deltaSol),
            exchangeRateUsd: null,
            timestampMs: tsMs,
            counterparty: null,
            method: 'on-chain',
          });
        }
      }
    }

    const trades = await resolveLegsToTrades(legs, 'solana');
    return {
      trades,
      provider: 'Solana Mainnet RPC',
      status: 'operational',
      message: 'Connected to Solana Mainnet RPC',
    };
  } catch (err) {
    return {
      trades: [],
      provider: 'Solana Public RPC',
      status: 'degraded',
      message: err instanceof Error ? err.message : 'Solana RPC request failed',
    };
  }
}

interface Trc20UsdtTransferItem {
  transaction_id: string;
  block_timestamp: number;
  from: string;
  to: string;
  type?: string;
  value: string;
  token_info?: {
    address?: string;
    decimals?: number;
    name?: string;
    symbol?: string;
  };
}

const ETH_USDT_ADDRESS = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const TRC20_USDT_ADDRESS = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const SOL_USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

function isUsdtTrade(t: NormalizedOnChainTrade): boolean {
  const sym = t.token_symbol.toUpperCase();
  const addr = t.token_address.toLowerCase();
  return (
    sym === 'USDT' ||
    addr === ETH_USDT_ADDRESS ||
    addr === TRC20_USDT_ADDRESS.toLowerCase() ||
    t.token_address === SOL_USDT_MINT
  );
}

async function fetchUsdtActivity(walletAddress: string): Promise<ChainFetchResult> {
  // 1. ERC-20 Tether (USDT) on Ethereum (0x...)
  if (/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
    const etherscanKey = process.env.ETHERSCAN_API_KEY?.trim();
    let res = await fetchViaBlockscout(walletAddress, 'ethereum');
    if (res.status !== 'operational' && etherscanKey) {
      res = await fetchViaEtherscanV2(walletAddress, 'ethereum', etherscanKey);
    }
    if (res.status !== 'operational') {
      return {
        ...res,
        provider: 'Tether (USDT) · ERC-20',
      };
    }

    const usdtTrades: NormalizedOnChainTrade[] = res.trades
      .filter(isUsdtTrade)
      .map((t) => ({
        ...t,
        chain: 'usdt',
        token_symbol: 'USDT',
        token_name: 'Tether USD',
        price_usd: 1,
        value_usd: t.amount,
      }));

    return {
      trades: usdtTrades,
      provider: 'Tether (USDT) · ERC-20',
      status: 'operational',
      message: 'Connected to Tether (USDT) ERC-20 indexer',
    };
  }

  // 2. TRC-20 Tether (USDT) (T...)
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(walletAddress)) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const apiKey = process.env.TRON_PRO_API_KEY?.trim();
    if (apiKey) {
      headers['TRON-PRO-API-KEY'] = apiKey;
    }

    try {
      const res = await fetch(
        `https://api.trongrid.io/v1/accounts/${encodeURIComponent(walletAddress)}/transactions/trc20?limit=60&only_confirmed=true&contract_address=${TRC20_USDT_ADDRESS}`,
        {
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (res.status === 429) {
        return {
          trades: [],
          provider: 'Tether (USDT) · TRC-20',
          status: 'rate_limited',
          message: 'Tether (USDT) TRC-20 indexer rate limit reached. Try again shortly.',
        };
      }

      if (!res.ok) {
        return {
          trades: [],
          provider: 'Tether (USDT) · TRC-20',
          status: 'degraded',
          message: `Tether (USDT) TRC-20 indexer returned HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as {
        success?: boolean;
        data?: Trc20UsdtTransferItem[];
        error?: string;
      };

      if (json.success === false) {
        return {
          trades: [],
          provider: 'Tether (USDT) · TRC-20',
          status: 'degraded',
          message: json.error || 'Tether (USDT) TRC-20 indexer returned an error response',
        };
      }

      const items = json.data ?? [];
      const legs: RawLeg[] = [];

      items.forEach((item, idx) => {
        if (!item.transaction_id) return;
        const fromAddr = item.from ?? '';
        const toAddr = item.to ?? '';
        if (fromAddr !== walletAddress && toAddr !== walletAddress) return;

        const decimals = Number(item.token_info?.decimals ?? 6) || 6;
        const amount = formatUnits(item.value ?? '0', decimals);
        if (amount <= 0) return;

        const direction = toAddr === walletAddress ? 'IN' : 'OUT';
        const tsMs = Number(item.block_timestamp) || Date.now();

        legs.push({
          txHash: item.transaction_id,
          logIndex: String(idx),
          direction,
          tokenAddress: item.token_info?.address ?? TRC20_USDT_ADDRESS,
          tokenSymbol: 'USDT',
          tokenName: 'Tether USD',
          amount,
          exchangeRateUsd: 1,
          timestampMs: tsMs,
          counterparty: direction === 'IN' ? fromAddr : toAddr,
          method: item.type?.toLowerCase() ?? 'usdt',
        });
      });

      const trades = await resolveLegsToTrades(
        legs,
        'usdt',
        'https://tronscan.org/#/transaction/'
      );

      return {
        trades,
        provider: 'Tether (USDT) · TRC-20',
        status: 'operational',
        message: 'Connected to Tether (USDT) TRC-20 indexer',
      };
    } catch (err) {
      return {
        trades: [],
        provider: 'Tether (USDT) · TRC-20',
        status: 'degraded',
        message:
          err instanceof Error ? err.message : 'Tether (USDT) TRC-20 request failed',
      };
    }
  }

  // 3. Solana SPL Tether (USDT)
  const solRes = await fetchSolanaActivity(walletAddress);
  if (solRes.status !== 'operational') {
    return {
      ...solRes,
      provider: 'Tether (USDT) · SPL',
    };
  }

  const usdtSolTrades: NormalizedOnChainTrade[] = solRes.trades
    .filter(isUsdtTrade)
    .map((t) => ({
      ...t,
      chain: 'usdt',
      token_symbol: 'USDT',
      token_name: 'Tether USD',
      price_usd: 1,
      value_usd: t.amount,
    }));

  return {
    trades: usdtSolTrades,
    provider: 'Tether (USDT) · SPL',
    status: 'operational',
    message: 'Connected to Tether (USDT) SPL indexer',
  };
}

export async function fetchWalletActivity(
  walletAddress: string,
  chain: ChainId
): Promise<ChainFetchResult> {
  if (chain === 'solana') {
    return fetchSolanaActivity(walletAddress);
  }

  if (chain === 'usdt') {
    return fetchUsdtActivity(walletAddress);
  }

  // EVM chains: prefer Blockscout v2 (richer swap + rate context without key),
  // fallback to Etherscan V2 if configured or required (e.g., BSC)
  const etherscanKey = process.env.ETHERSCAN_API_KEY?.trim();

  if (BLOCKSCOUT_BASES[chain]) {
    const blockscoutRes = await fetchViaBlockscout(walletAddress, chain);
    if (blockscoutRes.status === 'operational') {
      return blockscoutRes;
    }
    if (etherscanKey) {
      return fetchViaEtherscanV2(walletAddress, chain, etherscanKey);
    }
    return blockscoutRes;
  }

  if (etherscanKey) {
    return fetchViaEtherscanV2(walletAddress, chain, etherscanKey);
  }

  return {
    trades: [],
    provider: 'Etherscan V2',
    status: 'requires_key',
    message: `${SUPPORTED_CHAINS[chain].name} tracking requires ETHERSCAN_API_KEY in server environment variables.`,
  };
}

export async function fetchCurrentPricesForTokens(
  tokens: Array<{ chain: ChainId; tokenAddress: string; symbol?: string }>
): Promise<Map<string, number | null>> {
  const map = await fetchCurrentPricesBatch(tokens);
  const byToken = new Map<string, number | null>();
  for (const t of tokens) {
    const key = buildLlamaKey(t.chain, t.tokenAddress);
    byToken.set(`${t.chain}:${t.tokenAddress.toLowerCase()}`, map.get(key) ?? null);
  }
  return byToken;
}
