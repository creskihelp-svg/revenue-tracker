import React, { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  SUPPORTED_CHAINS,
  type ChainId,
  type ClientSummary,
  type RevenueMethod,
} from '../types/tracker';
import { validateAddressClient } from '../utils/format';

interface RegisterClientViewProps {
  defaultCommissionPct: number;
  defaultRevenueMethod: RevenueMethod;
  defaultFixedFeeUsd: number;
  onSuccess: (client: ClientSummary) => void;
  onCancel: () => void;
}

const PUBLIC_TEST_WALLETS: Array<{
  label: string;
  name: string;
  chain: ChainId;
  address: string;
}> = [
  {
    label: 'Ethereum (Vitalik Public)',
    name: 'Vitalik Public Desk',
    chain: 'ethereum',
    address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  },
  {
    label: 'Base (Public Liquidity)',
    name: 'Base Treasury Alpha',
    chain: 'base',
    address: '0x3304E22DDaa22bCdC5fCa2269b418046aE7b566A',
  },
  {
    label: 'Arbitrum (Public Trader)',
    name: 'Arbitrum Desk 01',
    chain: 'arbitrum',
    address: '0xB38e8c17e38363aF6EbdCb3dAE12e0243582891D',
  },
  {
    label: 'Tether (USDT) Public Desk',
    name: 'Tether USDT Desk',
    chain: 'usdt',
    address: '0x5754284f345afc66a98fbB0a0Afe71e0F007B949',
  },
];

export const RegisterClientView: React.FC<RegisterClientViewProps> = ({
  defaultCommissionPct,
  defaultRevenueMethod,
  defaultFixedFeeUsd,
  onSuccess,
  onCancel,
}) => {
  const [name, setName] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [chain, setChain] = useState<ChainId>('ethereum');
  const [contact, setContact] = useState('');
  const [revenueMethod, setRevenueMethod] =
    useState<RevenueMethod>(defaultRevenueMethod);
  const [commissionPct, setCommissionPct] = useState(
    String(defaultCommissionPct)
  );
  const [fixedFeeUsd, setFixedFeeUsd] = useState(String(defaultFixedFeeUsd));

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const registrationDate = useMemo(
    () =>
      new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    []
  );

  const addressCheck = useMemo(() => {
    if (!walletAddress.trim()) return null;
    return validateAddressClient(walletAddress, chain);
  }, [walletAddress, chain]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    if (!name.trim()) {
      setError('Client name is required.');
      return;
    }

    const check = validateAddressClient(walletAddress, chain);
    if (!check.valid) {
      setError(check.error || 'Invalid wallet address.');
      return;
    }

    setSubmitting(true);
    setStatusMessage('Validating wallet and syncing historical on-chain trades…');

    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          wallet_address: walletAddress.trim(),
          chain,
          contact: contact.trim() || undefined,
          revenue_method: revenueMethod,
          commission_pct:
            commissionPct !== '' ? Number(commissionPct) : defaultCommissionPct,
          fixed_fee_usd:
            fixedFeeUsd !== '' ? Number(fixedFeeUsd) : defaultFixedFeeUsd,
        }),
      });

      const rawText = await res.text();
      let data: { client?: ClientSummary; error?: string } = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as {
            client?: ClientSummary;
            error?: string;
          };
        } catch {
          setError(
            `Server returned an unexpected response (HTTP ${res.status}). Make sure the backend server is running.`
          );
          setStatusMessage(null);
          return;
        }
      }

      if (!res.ok || !data.client) {
        setError(data.error || `Unable to register client (HTTP ${res.status}).`);
        setStatusMessage(null);
        return;
      }

      onSuccess(data.client);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error occurred.');
      setStatusMessage(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-xl font-semibold text-zinc-100">
          Register New Client
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Add any EVM, Solana, or Tether (USDT) wallet address to index on-chain trades, calculate PnL, and track client commission revenue.
        </p>
      </div>

      {/* Quick-fill real public wallets */}
      <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-4">
        <p className="text-xs font-medium text-zinc-300">
          Quick-fill a real public on-chain wallet to test live indexing
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {PUBLIC_TEST_WALLETS.map((preset) => (
            <button
              key={preset.address}
              type="button"
              onClick={() => {
                setName(preset.name);
                setChain(preset.chain);
                setWalletAddress(preset.address);
                setError(null);
              }}
              className="px-3 py-1.5 text-xs bg-[#151821] hover:bg-[#1C212E] border border-[#242938] text-zinc-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Registration Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-[#101217] border border-[#1E222D] rounded-xl p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* 1. Client Name */}
          <div>
            <label
              htmlFor="client-name"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Client Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="client-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Apex Capital Desk"
              className="w-full px-3.5 py-2.5 text-sm bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
            />
          </div>

          {/* 3. Blockchain / Network */}
          <div>
            <label
              htmlFor="client-chain"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Blockchain / Network <span className="text-rose-400">*</span>
            </label>
            <select
              id="client-chain"
              value={chain}
              onChange={(e) => setChain(e.target.value as ChainId)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 focus:outline-none focus:border-zinc-400"
            >
              {(Object.keys(SUPPORTED_CHAINS) as ChainId[]).map((cId) => (
                <option key={cId} value={cId}>
                  {SUPPORTED_CHAINS[cId].name} ({SUPPORTED_CHAINS[cId].shortName})
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] text-zinc-500">
              {SUPPORTED_CHAINS[chain].providerNote}
            </p>
          </div>
        </div>

        {/* 2. Wallet Address */}
        <div>
          <label
            htmlFor="wallet-address"
            className="block text-xs font-medium text-zinc-300 mb-1.5"
          >
            Wallet Address <span className="text-rose-400">*</span>
          </label>
          <input
            id="wallet-address"
            type="text"
            required
            value={walletAddress}
            onChange={(e) => setWalletAddress(e.target.value)}
            placeholder={
              chain === 'solana'
                ? 'Base58 public key (e.g. 9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin)'
                : chain === 'usdt'
                  ? 'Tether (USDT) address: 0x… (ERC-20), T… (TRC-20), or Solana SPL'
                  : '0x hexadecimal address (e.g. 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045)'
            }
            className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
          />
          {addressCheck && (
            <p
              className={`mt-1.5 text-xs flex items-center gap-1.5 ${
                addressCheck.valid ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {addressCheck.valid ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Valid {SUPPORTED_CHAINS[chain].name} address format
                </>
              ) : (
                <>
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  {addressCheck.error}
                </>
              )}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* 4. Contact Information (optional) */}
          <div>
            <label
              htmlFor="client-contact"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Contact Information (Optional)
            </label>
            <input
              id="client-contact"
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Email, Telegram, or account ref"
              className="w-full px-3.5 py-2.5 text-sm bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
            />
          </div>

          {/* 6. Registration Date (Auto-generated) */}
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Registration Date
            </label>
            <div className="px-3.5 py-2.5 text-sm font-mono bg-[#0D0F14] border border-[#1E222D] rounded-lg text-zinc-400">
              {registrationDate} (Auto-generated)
            </div>
          </div>
        </div>

        {/* 5. Revenue Share / Commission Configuration */}
        <div className="pt-2 border-t border-[#1E222D]">
          <p className="text-xs font-medium text-zinc-200 mb-3">
            Revenue &amp; Commission Settings (Optional)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label
                htmlFor="revenue-method"
                className="block text-xs font-medium text-zinc-400 mb-1.5"
              >
                Revenue Calculation Method
              </label>
              <select
                id="revenue-method"
                value={revenueMethod}
                onChange={(e) =>
                  setRevenueMethod(e.target.value as RevenueMethod)
                }
                className="w-full px-3.5 py-2.5 text-sm bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 focus:outline-none focus:border-zinc-400"
              >
                <option value="final_pnl_cut">Final PnL Cut (% of Net Final PnL)</option>
                <option value="volume_fee">Volume Commission (% of Trade Volume)</option>
                <option value="profit_share">Per-Trade Profit Share (% of Winning Trades)</option>
                <option value="fixed_per_trade">Fixed Fee Per Trade (USD)</option>
              </select>
              {revenueMethod === 'final_pnl_cut' && (
                <p className="mt-1.5 text-[11px] text-zinc-500">
                  Takes your cut percentage from the client&apos;s net final PnL (realized + unrealized). $0.00 cut if net PnL is negative.
                </p>
              )}
            </div>

            {revenueMethod === 'fixed_per_trade' ? (
              <div>
                <label
                  htmlFor="fixed-fee"
                  className="block text-xs font-medium text-zinc-400 mb-1.5"
                >
                  Fixed Fee Per Trade (USD)
                </label>
                <input
                  id="fixed-fee"
                  type="number"
                  step="0.01"
                  min="0"
                  value={fixedFeeUsd}
                  onChange={(e) => setFixedFeeUsd(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 focus:outline-none focus:border-zinc-400"
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="commission-pct"
                  className="block text-xs font-medium text-zinc-400 mb-1.5"
                >
                  {revenueMethod === 'final_pnl_cut'
                    ? 'Cut on Final PnL (%)'
                    : revenueMethod === 'profit_share'
                      ? 'Profit Share Percentage (%)'
                      : 'Commission Percentage (%)'}
                </label>
                <input
                  id="commission-pct"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={commissionPct}
                  onChange={(e) => setCommissionPct(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100 focus:outline-none focus:border-zinc-400"
                />
                {revenueMethod === 'final_pnl_cut' && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {[10, 15, 20, 25, 30].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCommissionPct(String(preset))}
                        className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors ${
                          Number(commissionPct) === preset
                            ? 'bg-zinc-100 text-[#090A0D] border-zinc-100'
                            : 'bg-[#151821] text-zinc-400 border-[#232836] hover:text-zinc-200'
                        }`}
                      >
                        {preset}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {error && (
          <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-lg flex items-start gap-2.5 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {statusMessage && !error && (
          <div className="p-3.5 bg-[#151821] border border-[#242A38] rounded-lg flex items-center gap-2.5 text-xs text-zinc-300">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium text-zinc-300 bg-[#151821] hover:bg-[#1B202C] border border-[#232836] rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Add Client
          </button>
        </div>
      </form>
    </div>
  );
};
