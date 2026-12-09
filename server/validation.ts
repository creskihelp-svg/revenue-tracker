import { SUPPORTED_CHAINS, type ChainId } from '../src/types/tracker.js';

export interface WalletValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

const EVM_REGEX = /^0x[a-fA-F0-9]{40}$/;
// Solana Base58: 32-44 chars, excludes 0, O, I, l
const SOLANA_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// TRC-20 Base58Check: starts with T, 34 chars
const TRC20_REGEX = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;

export function validateWalletAddress(
  rawAddress: string,
  chain: ChainId
): WalletValidationResult {
  const address = (rawAddress ?? '').trim();
  const chainMeta = SUPPORTED_CHAINS[chain];

  if (!chainMeta) {
    return {
      valid: false,
      normalized: '',
      error: `Unsupported blockchain network: ${chain}`,
    };
  }

  if (!address) {
    return {
      valid: false,
      normalized: '',
      error: 'Wallet address is required.',
    };
  }

  if (chainMeta.addressType === 'evm') {
    if (!EVM_REGEX.test(address)) {
      return {
        valid: false,
        normalized: '',
        error: `Invalid ${chainMeta.name} address. Expected a 42-character 0x hexadecimal address.`,
      };
    }
    return {
      valid: true,
      normalized: address.toLowerCase(),
    };
  }

  if (chainMeta.addressType === 'solana') {
    if (!SOLANA_REGEX.test(address)) {
      return {
        valid: false,
        normalized: '',
        error: 'Invalid Solana address. Expected a valid 32–44 character Base58 public key.',
      };
    }
    return {
      valid: true,
      normalized: address,
    };
  }

  if (chainMeta.addressType === 'usdt') {
    if (EVM_REGEX.test(address)) {
      return {
        valid: true,
        normalized: address.toLowerCase(),
      };
    }
    if (TRC20_REGEX.test(address) || SOLANA_REGEX.test(address)) {
      return {
        valid: true,
        normalized: address,
      };
    }
    return {
      valid: false,
      normalized: '',
      error:
        'Invalid Tether (USDT) wallet address. Enter a valid 0x… (ERC-20), T… (TRC-20), or Solana SPL address.',
    };
  }

  return {
    valid: false,
    normalized: '',
    error: 'Unsupported address format.',
  };
}
