import type {
  ChainId,
  ClientSummary,
  RevenueMethod,
  SettingsConfig,
} from '../types/tracker';

const CLIENTS_STORAGE_KEY = 'vaultdesk_saved_clients_v1';
const SETTINGS_STORAGE_KEY = 'vaultdesk_saved_settings_v1';
const SYNC_CHANNEL_NAME = 'vaultdesk_window_sync_v1';

export interface SavedClientConfig {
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

export interface SavedSettingsConfig {
  default_revenue_method: RevenueMethod;
  default_commission_pct: number;
  default_fixed_fee_usd: number;
  sync_interval_seconds: number;
}

export function clientKey(normalizedAddress: string, chain: ChainId): string {
  return `${normalizedAddress}:${chain}`;
}

function toSavedClient(client: ClientSummary): SavedClientConfig {
  return {
    name: client.name,
    wallet_address: client.wallet_address,
    normalized_address: client.normalized_address,
    chain: client.chain,
    contact: client.contact ?? null,
    commission_pct: client.commission_pct,
    revenue_method: client.revenue_method,
    fixed_fee_usd: client.fixed_fee_usd,
    created_at: client.created_at,
  };
}

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!channel) {
    channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  }
  return channel;
}

export function notifyOtherWindows(reason: string): void {
  try {
    getChannel()?.postMessage({ reason, at: Date.now() });
  } catch {
    // Ignore BroadcastChannel errors
  }
}

export function subscribeWindowSync(onSync: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const ch = getChannel();
  const onMessage = () => onSync();
  const onStorage = (e: StorageEvent) => {
    if (e.key === CLIENTS_STORAGE_KEY || e.key === SETTINGS_STORAGE_KEY) {
      onSync();
    }
  };
  const onFocus = () => onSync();
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      onSync();
    }
  };

  ch?.addEventListener('message', onMessage);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    ch?.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function getSavedClients(): SavedClientConfig[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CLIENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedClientConfig =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as SavedClientConfig).wallet_address === 'string' &&
        typeof (item as SavedClientConfig).chain === 'string'
    );
  } catch {
    return [];
  }
}

export function saveClientsSnapshot(clients: ClientSummary[]): void {
  if (typeof window === 'undefined') return;
  try {
    const list = clients.map(toSavedClient);
    const serialized = JSON.stringify(list);
    const prev = window.localStorage.getItem(CLIENTS_STORAGE_KEY);
    if (prev !== serialized) {
      window.localStorage.setItem(CLIENTS_STORAGE_KEY, serialized);
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function pruneDeletedClients(deletedKeys: string[]): void {
  if (typeof window === 'undefined' || deletedKeys.length === 0) return;
  try {
    const deletedSet = new Set(deletedKeys);
    const current = getSavedClients();
    const filtered = current.filter(
      (c) => !deletedSet.has(clientKey(c.normalized_address, c.chain))
    );
    if (filtered.length !== current.length) {
      window.localStorage.setItem(CLIENTS_STORAGE_KEY, JSON.stringify(filtered));
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function upsertSavedClient(client: ClientSummary): void {
  if (typeof window === 'undefined') return;
  try {
    const current = getSavedClients();
    const targetKey = clientKey(client.normalized_address, client.chain);
    const next = toSavedClient(client);
    const idx = current.findIndex(
      (c) => clientKey(c.normalized_address, c.chain) === targetKey
    );
    if (idx >= 0) {
      current[idx] = next;
    } else {
      current.unshift(next);
    }
    window.localStorage.setItem(CLIENTS_STORAGE_KEY, JSON.stringify(current));
    notifyOtherWindows('client_upsert');
  } catch {
    // Ignore storage restrictions
  }
}

export function removeSavedClient(
  normalizedAddress: string,
  chain: ChainId
): void {
  if (typeof window === 'undefined') return;
  try {
    const targetKey = clientKey(normalizedAddress, chain);
    const filtered = getSavedClients().filter(
      (c) => clientKey(c.normalized_address, c.chain) !== targetKey
    );
    window.localStorage.setItem(CLIENTS_STORAGE_KEY, JSON.stringify(filtered));
    notifyOtherWindows('client_removed');
  } catch {
    // Ignore storage restrictions
  }
}

export function getSavedSettings(): SavedSettingsConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSettingsConfig>;
    if (
      parsed &&
      typeof parsed.default_commission_pct === 'number' &&
      typeof parsed.default_fixed_fee_usd === 'number' &&
      typeof parsed.sync_interval_seconds === 'number' &&
      typeof parsed.default_revenue_method === 'string'
    ) {
      return parsed as SavedSettingsConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSettingsSnapshot(settings: Partial<SettingsConfig>): void {
  if (typeof window === 'undefined') return;
  try {
    if (
      settings.default_revenue_method &&
      settings.default_commission_pct !== undefined &&
      settings.default_fixed_fee_usd !== undefined &&
      settings.sync_interval_seconds !== undefined
    ) {
      const payload: SavedSettingsConfig = {
        default_revenue_method: settings.default_revenue_method,
        default_commission_pct: settings.default_commission_pct,
        default_fixed_fee_usd: settings.default_fixed_fee_usd,
        sync_interval_seconds: settings.sync_interval_seconds,
      };
      const serialized = JSON.stringify(payload);
      const prev = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (prev !== serialized) {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, serialized);
        notifyOtherWindows('settings_updated');
      }
    }
  } catch {
    // Ignore storage restrictions
  }
}
