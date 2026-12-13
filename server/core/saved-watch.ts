import type { ServerConfig } from '../config.js';
import { logEvent } from './events.js';
import { recordPrices } from './deal-radar.js';
import {
  favoriteToListing,
  listAllFavorites,
  updateFavoriteWatches,
  type StoredFavorite,
} from './favorites.js';
import { fetchListingPrice, type ListingPrice } from './listing-price.js';

/**
 * Saved-item price watch.
 *
 * Deal Radar normally only sees prices when a listing appears in a search. This
 * scheduler re-fetches saved listings directly (public HTML only) and feeds the
 * observed price into Deal Radar, so a saved item can still produce a price-drop
 * deal after it disappears from search results.
 */

interface Candidate {
  favorite: StoredFavorite;
  lastCheckedAt: number;
}

type Fetcher = (url: string, cfg: ServerConfig) => Promise<ListingPrice | null>;

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

function currencyFor(fav: StoredFavorite, observed: ListingPrice): string {
  return observed.currency ?? fav.currency ?? 'CHF';
}

function dueCandidates(cfg: ServerConfig): Candidate[] {
  const now = Date.now();
  const byId = new Map<string, Candidate>();
  for (const { favorite } of listAllFavorites()) {
    if (!favorite.listingUrl || favorite.listingUrl === '#') continue;
    const at = favorite.lastCheckedAt ? Date.parse(favorite.lastCheckedAt) : 0;
    const existing = byId.get(favorite.id);
    if (!existing || at > existing.lastCheckedAt) {
      byId.set(favorite.id, { favorite, lastCheckedAt: Number.isFinite(at) ? at : 0 });
    }
  }
  return [...byId.values()]
    .filter(({ lastCheckedAt }) => lastCheckedAt === 0 || now - lastCheckedAt >= cfg.savedWatch.minCheckAgeMs)
    .sort((a, b) => a.lastCheckedAt - b.lastCheckedAt)
    .slice(0, cfg.savedWatch.batchSize);
}

async function checkCandidate(
  candidate: Candidate,
  cfg: ServerConfig,
  fetcher: Fetcher,
): Promise<{ checked: boolean; drop: boolean }> {
  const { favorite } = candidate;
  const checkedAt = new Date().toISOString();

  try {
    // Seed history with the price captured when the item was saved, so the very
    // first background check can already report a drop relative to that price.
    let baseline = favorite.lastPrice;
    if (baseline == null && favorite.price != null) {
      await recordPrices([
        favoriteToListing(favorite, favorite.price, favorite.currency || 'CHF', favorite.savedAt),
      ]);
      baseline = favorite.price;
      await updateFavoriteWatches([
        {
          id: favorite.id,
          lastPrice: favorite.price,
          lastCurrency: favorite.currency || 'CHF',
        },
      ]);
    }

    const observed = await fetcher(favorite.listingUrl, cfg);
    if (!observed) {
      await updateFavoriteWatches([
        { id: favorite.id, lastCheckedAt: checkedAt, lastCheckError: 'No price found on listing page' },
      ]);
      return { checked: false, drop: false };
    }

    const currency = currencyFor(favorite, observed);
    if (baseline == null || observed.price !== baseline) {
      await recordPrices([favoriteToListing(favorite, observed.price, currency, checkedAt)]);
    }
    await updateFavoriteWatches([
      {
        id: favorite.id,
        lastPrice: observed.price,
        lastCurrency: currency,
        lastCheckedAt: checkedAt,
        lastCheckError: null,
      },
    ]);
    return { checked: true, drop: baseline != null && observed.price < baseline };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Price check failed';
    await updateFavoriteWatches([
      { id: favorite.id, lastCheckedAt: checkedAt, lastCheckError: message },
    ]).catch(() => {});
    return { checked: false, drop: false };
  }
}

/**
 * One scheduler pass. Exported for tests and manual runs; the scheduler calls
 * it on a fixed interval. `fetcher` is injectable so tests never hit the network.
 */
export async function tickSavedWatch(
  cfg: ServerConfig,
  fetcher: Fetcher = (url, config) =>
    fetchListingPrice(url, {
      userAgent: config.scrapers.userAgent,
      minIntervalMs: config.scrapers.minIntervalMs,
    }),
): Promise<{ checked: number; drops: number; errors: number }> {
  if (ticking) return { checked: 0, drops: 0, errors: 0 };
  ticking = true;
  try {
    const candidates = dueCandidates(cfg);
    let checked = 0;
    let drops = 0;
    let errors = 0;
    for (const candidate of candidates) {
      try {
        const result = await checkCandidate(candidate, cfg, fetcher);
        if (result.checked) checked += 1;
        else errors += 1;
        if (result.drop) drops += 1;
      } catch {
        errors += 1;
      }
    }
    if (candidates.length > 0) {
      logEvent(
        'saved-watch',
        errors > 0 ? 'info' : 'ok',
        `Checked ${candidates.length} saved listing(s): ${drops} drop(s), ${errors} error(s).`,
      );
    }
    return { checked, drops, errors };
  } finally {
    ticking = false;
  }
}

export function startSavedWatchScheduler(cfg: ServerConfig): void {
  if (!cfg.savedWatch.enabled) return;
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void tickSavedWatch(cfg).catch((err: unknown) => {
      logEvent('saved-watch', 'error', `Saved-item watch failed: ${(err as Error).message}`);
    });
  }, cfg.savedWatch.pollMs);
  if (typeof timer.unref === 'function') timer.unref();
  logEvent(
    'saved-watch',
    'info',
    `Saved-item watcher started (every ${Math.round(cfg.savedWatch.pollMs / 60_000)} min).`,
  );
}

export function stopSavedWatchScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
