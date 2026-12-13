import type { ServerConfig } from '../config.js';
import { readState, writeState } from './storage.js';
import type { NormalizedListing } from './types.js';

export interface StoredFavorite {
  id: string;
  source: string;
  title: string;
  price: number | null;
  currency: string;
  listingUrl: string;
  imageUrl: string | null;
  savedAt: string;
  /** Price observed by the background saved-item watcher (defaults to saved price). */
  lastPrice?: number | null;
  lastCurrency?: string | null;
  lastCheckedAt?: string | null;
  lastCheckError?: string | null;
}

interface FavoritesStore {
  [deviceId: string]: StoredFavorite[];
}

let cache: FavoritesStore = {};

/**
 * Serialises writes so concurrent save/remove/watch updates can't persist an
 * older snapshot over a newer one. The closure reads `cache` when it runs, so
 * queued writes always persist the latest state.
 */
let writeQueue: Promise<unknown> = Promise.resolve();

function persist(): Promise<void> {
  const run = writeQueue.then(() => writeState('favorites', cache), () => writeState('favorites', cache));
  writeQueue = run.catch(() => {});
  return run;
}

export async function initFavorites(_cfg: ServerConfig): Promise<void> {
  const parsed = await readState<FavoritesStore>('favorites');
  cache = parsed && typeof parsed === 'object' ? parsed : {};
}

export function listFavorites(deviceId: string): StoredFavorite[] {
  return [...(cache[deviceId] ?? [])];
}

/** All stored favorites across devices/accounts, for the background watcher. */
export function listAllFavorites(): Array<{ ownerKey: string; favorite: StoredFavorite }> {
  const out: Array<{ ownerKey: string; favorite: StoredFavorite }> = [];
  for (const [ownerKey, list] of Object.entries(cache)) {
    for (const favorite of list) out.push({ ownerKey, favorite });
  }
  return out;
}

export async function addFavorite(deviceId: string, fav: StoredFavorite): Promise<void> {
  const list = cache[deviceId] ?? [];
  const idx = list.findIndex((f) => f.id === fav.id);
  if (idx >= 0) {
    // Re-saving the same item keeps its watch history instead of resetting it.
    const existing = list[idx];
    list[idx] = {
      ...fav,
      lastPrice: existing.lastPrice,
      lastCurrency: existing.lastCurrency,
      lastCheckedAt: existing.lastCheckedAt,
      lastCheckError: existing.lastCheckError,
    };
  } else {
    list.unshift(fav);
  }
  cache[deviceId] = list.slice(0, 500);
  await persist();
}

export async function removeFavorite(deviceId: string, listingId: string): Promise<void> {
  const list = cache[deviceId] ?? [];
  cache[deviceId] = list.filter((f) => f.id !== listingId);
  await persist();
}

export interface FavoriteWatchUpdate {
  id: string;
  lastPrice?: number | null;
  lastCurrency?: string | null;
  lastCheckedAt?: string | null;
  lastCheckError?: string | null;
}

/**
 * Apply a watch result to every owner's copy of the same listing. The
 * background watcher dedupes network fetches but still keeps each person's
 * saved card in sync.
 */
export async function updateFavoriteWatches(updates: FavoriteWatchUpdate[]): Promise<void> {
  if (updates.length === 0) return;
  const byId = new Map(updates.map((u) => [u.id, u]));
  let changed = false;
  for (const list of Object.values(cache)) {
    for (const fav of list) {
      const update = byId.get(fav.id);
      if (!update) continue;
      if (update.lastPrice !== undefined) fav.lastPrice = update.lastPrice;
      if (update.lastCurrency !== undefined) fav.lastCurrency = update.lastCurrency;
      if (update.lastCheckedAt !== undefined) fav.lastCheckedAt = update.lastCheckedAt;
      if (update.lastCheckError !== undefined) fav.lastCheckError = update.lastCheckError;
      changed = true;
    }
  }
  if (changed) await persist();
}

/**
 * Move an anonymous device's saved items into an account on sign-in.
 * Items are merged by listing id (newest save wins) and the device bucket is
 * cleared so the same items are not migrated twice.
 */
export async function migrateFavorites(fromKey: string, toKey: string): Promise<number> {
  if (!fromKey || fromKey === toKey) return 0;
  const incoming = cache[fromKey] ?? [];
  if (incoming.length === 0) return 0;
  const byId = new Map<string, StoredFavorite>();
  for (const f of [...(cache[toKey] ?? []), ...incoming]) {
    const existing = byId.get(f.id);
    if (!existing || Date.parse(f.savedAt) > Date.parse(existing.savedAt)) byId.set(f.id, f);
  }
  cache[toKey] = [...byId.values()]
    .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))
    .slice(0, 500);
  delete cache[fromKey];
  await persist();
  return incoming.length;
}

/** Remove everything saved under an owner key (used when an account is deleted). */
export async function purgeFavorites(ownerKey: string): Promise<void> {
  if (!(ownerKey in cache)) return;
  delete cache[ownerKey];
  await persist();
}

/** Build the normalized-listing shape expected by the Deal Radar recorder. */
export function favoriteToListing(
  fav: StoredFavorite,
  price: number,
  currency: string,
  at: string,
): NormalizedListing {
  const separator = fav.id.indexOf(':');
  return {
    id: fav.id,
    source: fav.source,
    sourceListingId: separator >= 0 ? fav.id.slice(separator + 1) : fav.id,
    title: fav.title,
    description: '',
    price,
    currency,
    location: null,
    imageUrl: fav.imageUrl,
    listingUrl: fav.listingUrl,
    publishedAt: null,
    fetchedAt: at,
  };
}
