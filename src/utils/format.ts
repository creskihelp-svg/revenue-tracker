import type { ChainId, RevenueMethod } from '../types/tracker';

export function shortenAddress(address: string, left = 6, right = 4): string {
  if (!address) return '';
  if (address.length <= left + right + 3) return address;
  return `${address.slice(0, left)}…${address.slice(-right)}`;
}

export function formatUsd(value: number | null | undefined, compact = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  if (compact && Math.abs(value) >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(2)}M`;
  }
  if (compact && Math.abs(value) >= 100_000) {
    return `$${(value / 1_000).toFixed(1)}K`;
  }
  const abs = Math.abs(value);
  const decimals = abs > 0 && abs < 0.01 ? 4 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatSignedUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  if (Math.abs(value) < 0.005) return '$0.00';
  const prefix = value > 0 ? '+' : '-';
  return `${prefix}${formatUsd(Math.abs(value))}`;
}

export function formatUnitPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  if (value === 0) return '$0.00';
  if (value < 0.0001) return `$${value.toExponential(2)}`;
  if (value < 1) return `$${value.toFixed(4)}`;
  return formatUsd(value);
}

export function formatTokenAmount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value === 0) return '0';
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return new Intl.NumberFormat('en-US', {
      maximumFractionDigits: 2,
    }).format(value);
  }
  if (value < 0.0001) {
    return value.toExponential(2);
  }
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 4,
  }).format(value);
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Invalid date';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never synced';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatRevenueMethodLabel(method: RevenueMethod): string {
  switch (method) {
    case 'final_pnl_cut':
      return 'Final PnL Cut';
    case 'volume_fee':
      return 'Volume Commission';
    case 'profit_share':
      return 'Per-Trade Profit Share';
    case 'fixed_per_trade':
      return 'Fixed Per Trade';
  }
}

export function getExplorerAddressUrl(chain: ChainId, address: string): string {
  if (chain === 'usdt') {
    if (/^0x[a-fA-F0-9]{40}$/.test(address)) {
      return `https://etherscan.io/address/${address}`;
    }
    if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
      return `https://tronscan.org/#/address/${address}`;
    }
    return `https://solscan.io/account/${address}`;
  }
  const map: Record<Exclude<ChainId, 'usdt'>, string> = {
    ethereum: 'https://etherscan.io/address/',
    base: 'https://basescan.org/address/',
    arbitrum: 'https://arbiscan.io/address/',
    optimism: 'https://optimistic.etherscan.io/address/',
    polygon: 'https://polygonscan.com/address/',
    bsc: 'https://bscscan.com/address/',
    solana: 'https://solscan.io/account/',
  };
  return `${map[chain]}${address}`;
}

export function validateAddressClient(
  address: string,
  chain: ChainId
): { valid: boolean; error?: string } {
  const trimmed = address.trim();
  if (!trimmed) return { valid: false, error: 'Enter a wallet address.' };
  if (chain === 'solana') {
    const ok = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed);
    return ok
      ? { valid: true }
      : { valid: false, error: 'Solana address must be 32–44 Base58 characters.' };
  }
  if (chain === 'usdt') {
    const isEvm = /^0x[a-fA-F0-9]{40}$/.test(trimmed);
    const isTrc20 = /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed);
    const isSol = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed);
    return isEvm || isTrc20 || isSol
      ? { valid: true }
      : {
          valid: false,
          error:
            'Enter a valid Tether (USDT) address (0x… ERC-20, T… TRC-20, or Solana SPL).',
        };
  }
  const ok = /^0x[a-fA-F0-9]{40}$/.test(trimmed);
  return ok
    ? { valid: true }
    : { valid: false, error: 'EVM address must start with 0x followed by 40 hex characters.' };
}
