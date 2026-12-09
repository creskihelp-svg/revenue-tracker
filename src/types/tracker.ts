export type ChainId =
  | 'ethereum'
  | 'arbitrum'
  | 'base'
  | 'optimism'
  | 'polygon'
  | 'bsc'
  | 'solana'
  | 'usdt';

export type RevenueMethod =
  | 'final_pnl_cut'
  | 'volume_fee'
  | 'profit_share'
  | 'fixed_per_trade';

export type TradeSide = 'BUY' | 'SELL';

export type SyncStatus = 'pending' | 'syncing' | 'synced' | 'error';

export interface ChainConfig {
  id: ChainId;
  name: string;
  shortName: string;
  nativeSymbol: string;
  explorerTxBase: string;
  explorerAddressBase: string;
  addressType: 'evm' | 'solana' | 'usdt';
  providerNote: string;
}

export const SUPPORTED_CHAINS: Record<ChainId, ChainConfig> = {
  ethereum: {
    id: 'ethereum',
    name: 'Ethereum',
    shortName: 'ETH',
    nativeSymbol: 'ETH',
    explorerTxBase: 'https://etherscan.io/tx/',
    explorerAddressBase: 'https://etherscan.io/address/',
    addressType: 'evm',
    providerNote: 'Blockscout v2 · Optional Etherscan / Alchemy key',
  },
  base: {
    id: 'base',
    name: 'Base',
    shortName: 'BASE',
    nativeSymbol: 'ETH',
    explorerTxBase: 'https://basescan.org/tx/',
    explorerAddressBase: 'https://basescan.org/address/',
    addressType: 'evm',
    providerNote: 'Blockscout v2 · Optional Etherscan / Alchemy key',
  },
  arbitrum: {
    id: 'arbitrum',
    name: 'Arbitrum One',
    shortName: 'ARB',
    nativeSymbol: 'ETH',
    explorerTxBase: 'https://arbiscan.io/tx/',
    explorerAddressBase: 'https://arbiscan.io/address/',
    addressType: 'evm',
    providerNote: 'Blockscout v2 · Optional Etherscan / Alchemy key',
  },
  optimism: {
    id: 'optimism',
    name: 'Optimism',
    shortName: 'OP',
    nativeSymbol: 'ETH',
    explorerTxBase: 'https://optimistic.etherscan.io/tx/',
    explorerAddressBase: 'https://optimistic.etherscan.io/address/',
    addressType: 'evm',
    providerNote: 'Blockscout v2 · Optional Etherscan / Alchemy key',
  },
  polygon: {
    id: 'polygon',
    name: 'Polygon PoS',
    shortName: 'POL',
    nativeSymbol: 'POL',
    explorerTxBase: 'https://polygonscan.com/tx/',
    explorerAddressBase: 'https://polygonscan.com/address/',
    addressType: 'evm',
    providerNote: 'Blockscout v2 · Optional Etherscan / Alchemy key',
  },
  bsc: {
    id: 'bsc',
    name: 'BNB Smart Chain',
    shortName: 'BSC',
    nativeSymbol: 'BNB',
    explorerTxBase: 'https://bscscan.com/tx/',
    explorerAddressBase: 'https://bscscan.com/address/',
    addressType: 'evm',
    providerNote: 'Requires ETHERSCAN_API_KEY (Etherscan v2) or Ankr/NodeReal RPC',
  },
  solana: {
    id: 'solana',
    name: 'Solana',
    shortName: 'SOL',
    nativeSymbol: 'SOL',
    explorerTxBase: 'https://solscan.io/tx/',
    explorerAddressBase: 'https://solscan.io/account/',
    addressType: 'solana',
    providerNote: 'Public Solana RPC · Optional HELIUS_API_KEY for fast indexing',
  },
  usdt: {
    id: 'usdt',
    name: 'Tether (USDT)',
    shortName: 'USDT',
    nativeSymbol: 'USDT',
    explorerTxBase: 'https://etherscan.io/tx/',
    explorerAddressBase: 'https://etherscan.io/address/',
    addressType: 'usdt',
    providerNote: 'Tracks Tether (USDT) wallets (0x… ERC-20, T… TRC-20, or Solana SPL)',
  },
};

export interface ClientRow {
  id: number;
  name: string;
  wallet_address: string;
  normalized_address: string;
  chain: ChainId;
  contact: string | null;
  commission_pct: number;
  revenue_method: RevenueMethod;
  fixed_fee_usd: number;
  created_at: string;
  last_synced_at: string | null;
  sync_status: SyncStatus;
  sync_error: string | null;
}

export interface ClientSummary extends ClientRow {
  total_trades: number;
  buy_volume_usd: number;
  sell_volume_usd: number;
  trading_volume_usd: number;
  realized_pnl_usd: number;
  unrealized_pnl_usd: number | null;
  total_pnl_usd: number;
  revenue_generated_usd: number;
  monthly_revenue_usd: number;
}

export interface TradeRecord {
  id: number;
  client_id: number;
  client_name?: string;
  wallet_address?: string;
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
  realized_pnl_usd: number;
  timestamp: string;
  timestamp_ms: number;
  explorer_url: string;
  counterparty: string | null;
  method: string | null;
  revenue_usd?: number;
}

export interface RevenueRecord {
  id: number;
  client_id: number;
  client_name?: string;
  wallet_address?: string;
  chain?: ChainId;
  trade_id: number;
  tx_hash: string;
  method: RevenueMethod;
  commission_pct: number;
  basis_usd: number;
  revenue_usd: number;
  timestamp: string;
  month_key: string;
  token_symbol?: string;
  side?: TradeSide;
}

export interface RevenueChartPoint {
  periodKey: string;
  label: string;
  revenueUsd: number;
  previousRevenueUsd: number;
  tradeCount: number;
  volumeUsd: number;
}

export interface TokenFrequencyItem {
  token_symbol: string;
  token_name: string;
  token_address: string;
  trade_count: number;
  buy_count: number;
  sell_count: number;
  volume_usd: number;
  realized_pnl_usd: number;
  net_holding: number;
  current_price_usd: number | null;
  unrealized_pnl_usd: number | null;
}

export interface PnlCurvePoint {
  timestamp: string;
  label: string;
  tradePnlUsd: number;
  cumulativeRealizedPnlUsd: number;
  tx_hash: string;
  token_symbol: string;
  side: TradeSide;
}

export interface ClientAnalytics {
  client: ClientSummary;
  trades: TradeRecord[];
  pnlCurve: PnlCurvePoint[];
  topTokens: TokenFrequencyItem[];
  revenueRecords: RevenueRecord[];
}

export interface ProviderHealthStatus {
  chain: ChainId;
  chainName: string;
  status: 'operational' | 'degraded' | 'requires_key' | 'rate_limited';
  provider: string;
  message: string;
  lastCheckedAt: string | null;
}

export interface SettingsConfig {
  default_revenue_method: RevenueMethod;
  default_commission_pct: number;
  default_fixed_fee_usd: number;
  sync_interval_seconds: number;
  env_status: {
    hasEtherscanKey: boolean;
    hasAlchemyKey: boolean;
    hasHeliusKey: boolean;
    hasCustomSolanaRpc: boolean;
    hasCloudKvSync?: boolean;
  };
}

export interface DashboardResponse {
  overview: {
    totalClients: number;
    totalVolumeUsd: number;
    combinedPnlUsd: number;
    totalMonthlyRevenueUsd: number;
    previousMonthlyRevenueUsd: number;
    totalAllTimeRevenueUsd: number;
    totalTrades: number;
  };
  clients: ClientSummary[];
  deletedKeys?: string[];
  recentTrades: TradeRecord[];
  revenueSeries: RevenueChartPoint[];
  providers: ProviderHealthStatus[];
  lastGlobalSyncAt: string | null;
}
