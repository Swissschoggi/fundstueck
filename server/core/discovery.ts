import type { ServerConfig } from '../config.js';
import { readState, writeState } from './storage.js';
import { listFavorites, type StoredFavorite } from './favorites.js';
import { listWatchers, type SearchWatcher } from './alerts.js';
import { parseSearchParams, runSearch } from './search.js';
import type {
  MarketplaceAdapter,
  NormalizedListing,
  SearchResponse,
  SourceStatus,
} from './types.js';

/**
 * Personalized discovery.
 *
 * The user never types a query: their saved items, alert watchers and recent
 * searches build a small taste profile, that profile yields a handful of
 * candidate queries, and the results are re-ranked against the same profile.
 * Raw query results are cached per market/query/source-set so the ordering is
 * personal while the marketplace traffic stays shared and bounded.
 */

const MAX_RECENT_SEARCHES = 20;
const MAX_HIDDEN = 500;
const MAX_QUERIES = 4;
const CANDIDATES_PER_QUERY = 24;
const CACHE_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 200;

export interface DiscoveryState {
  recentSearches: Array<{ query: string; market: string; at: string }>;
  hidden: Array<{ id: string; at: string }>;
}

interface DiscoveryStore {
  [ownerKey: string]: DiscoveryState;
}

let store: DiscoveryStore = {};
let loaded = false;
let writeQueue: Promise<unknown> = Promise.resolve();

function emptyState(): DiscoveryState {
  return { recentSearches: [], hidden: [] };
}

function normalizeStoredState(raw: Partial<DiscoveryState> | undefined): DiscoveryState {
  return {
    recentSearches: Array.isArray(raw?.recentSearches) ? raw!.recentSearches : [],
    hidden: Array.isArray(raw?.hidden) ? raw!.hidden : [],
  };
}

export async function initDiscovery(_cfg: ServerConfig): Promise<void> {
  const parsed = await readState<DiscoveryStore>('discovery');
  store =
    parsed && typeof parsed === 'object'
      ? Object.fromEntries(
          Object.entries(parsed).map(([key, value]) => [key, normalizeStoredState(value)]),
        )
      : {};
  loaded = true;
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  const parsed = await readState<DiscoveryStore>('discovery');
  store =
    parsed && typeof parsed === 'object'
      ? Object.fromEntries(
          Object.entries(parsed).map(([key, value]) => [key, normalizeStoredState(value)]),
        )
      : {};
  loaded = true;
}

function persist(): Promise<void> {
  const run = writeQueue.then(() => writeState('discovery', store), () => writeState('discovery', store));
  writeQueue = run.catch(() => {});
  return run;
}

function stateFor(ownerKey: string): DiscoveryState {
  if (!store[ownerKey]) store[ownerKey] = emptyState();
  return store[ownerKey];
}

export async function getDiscoveryState(ownerKey: string): Promise<DiscoveryState> {
  await ensureLoaded();
  const found = store[ownerKey];
  return found ? normalizeStoredState(found) : emptyState();
}

export async function recordDiscoverySearch(
  ownerKey: string,
  query: string,
  market: string,
): Promise<void> {
  await ensureLoaded();
  const trimmed = query.trim().slice(0, 200);
  if (!trimmed) return;
  const state = stateFor(ownerKey);
  const key = trimmed.toLowerCase();
  state.recentSearches = [
    { query: trimmed, market, at: new Date().toISOString() },
    ...state.recentSearches.filter(
      (r) => !(r.query.toLowerCase() === key && r.market === market),
    ),
  ].slice(0, MAX_RECENT_SEARCHES);
  await persist();
}

export async function hideDiscoveryListing(ownerKey: string, listingId: string): Promise<void> {
  await ensureLoaded();
  const id = listingId.trim();
  if (!id) return;
  const state = stateFor(ownerKey);
  state.hidden = [
    { id, at: new Date().toISOString() },
    ...state.hidden.filter((h) => h.id !== id),
  ].slice(0, MAX_HIDDEN);
  await persist();
}

export async function clearDiscovery(ownerKey: string): Promise<void> {
  await ensureLoaded();
  if (!(ownerKey in store)) return;
  store[ownerKey] = emptyState();
  await persist();
}

export async function migrateDiscovery(fromKey: string, toKey: string): Promise<void> {
  await ensureLoaded();
  if (!fromKey || fromKey === toKey) return;
  const incoming = store[fromKey];
  if (!incoming) return;
  const current = stateFor(toKey);
  const recent = new Map<string, { query: string; market: string; at: string }>();
  for (const entry of [...current.recentSearches, ...incoming.recentSearches]) {
    const key = `${entry.market}:${entry.query.toLowerCase()}`;
    const existing = recent.get(key);
    if (!existing || Date.parse(entry.at) > Date.parse(existing.at)) recent.set(key, entry);
  }
  const hidden = new Map<string, { id: string; at: string }>();
  for (const entry of [...current.hidden, ...incoming.hidden]) {
    const existing = hidden.get(entry.id);
    if (!existing || Date.parse(entry.at) > Date.parse(existing.at)) hidden.set(entry.id, entry);
  }
  store[toKey] = {
    recentSearches: [...recent.values()]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, MAX_RECENT_SEARCHES),
    hidden: [...hidden.values()]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, MAX_HIDDEN),
  };
  delete store[fromKey];
  await persist();
}

export async function purgeDiscovery(ownerKey: string): Promise<void> {
  await ensureLoaded();
  if (!(ownerKey in store)) return;
  delete store[ownerKey];
  await persist();
}

// ---------- Taste profile (pure) ----------

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'new', 'like', 'very', 'good', 'used',
  'top', 'mint', 'original', 'genuine', 'authentic', 'rare', 'sale', 'buy', 'price', 'chf', 'eur',
  'swiss', 'schweiz', 'switzerland', 'stk', 'stück', 'set', 'paar', 'inkl', 'inklusive', 'versand',
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'und', 'oder',
  'mit', 'ohne', 'für', 'von', 'zu', 'im', 'am', 'an', 'auf', 'aus', 'bei', 'sehr', 'gut', 'neu',
  'gebraucht', 'occasion', 'nur', 'wie', 'als',
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou', 'avec', 'sans', 'pour', 'très',
  'bon', 'neuf', 'tres',
  'il', 'lo', 'gli', 'una', 'con', 'senza', 'per', 'molto', 'buono', 'nuovo', 'usato', 'ottimo',
]);

function normalizeWord(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function discoveryTokens(value: string): string[] {
  return normalizeWord(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !STOP_WORDS.has(t));
}

function titleToQuery(title: string): string {
  const words = title
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(normalizeWord(w)));
  return words.slice(0, 6).join(' ');
}

function truncate(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

export interface DiscoverySignals {
  favorites: Array<Pick<StoredFavorite, 'title' | 'price' | 'currency' | 'source'>>;
  watchers: Array<Pick<SearchWatcher, 'label' | 'query' | 'enabled' | 'minPrice' | 'maxPrice' | 'sources'>>;
  recentSearches: Array<{ query: string; market?: string }>;
}

export interface DiscoveryQuery {
  query: string;
  reason: string;
  fromProfile: boolean;
}

export interface DiscoveryProfile {
  hasSignals: boolean;
  tokens: Array<{ token: string; weight: number }>;
  interests: string[];
  queries: DiscoveryQuery[];
  priceMid: number | null;
  sources: Record<string, number>;
}

export const DEFAULT_DISCOVERY_QUERIES = ['bike', 'design chair', 'vintage watch', 'camera'];

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function buildDiscoveryProfile(
  signals: DiscoverySignals,
  market?: string,
): DiscoveryProfile {
  const tokens = new Map<string, number>();
  const addTokens = (text: string, weight: number) => {
    for (const token of discoveryTokens(text)) {
      tokens.set(token, (tokens.get(token) ?? 0) + weight);
    }
  };

  const queries: DiscoveryQuery[] = [];
  const seenQueries = new Set<string>();
  const addQuery = (query: string, reason: string, fromProfile: boolean) => {
    const cleaned = query.trim().slice(0, 200);
    const key = cleaned.toLowerCase();
    if (!cleaned || seenQueries.has(key)) return;
    seenQueries.add(key);
    queries.push({ query: cleaned, reason, fromProfile });
  };

  const interests: string[] = [];
  const seenInterests = new Set<string>();
  const addInterest = (value: string) => {
    const cleaned = value.trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seenInterests.has(key)) return;
    seenInterests.add(key);
    interests.push(cleaned);
  };

  const enabledWatchers = signals.watchers.filter((w) => w.enabled !== false && w.query.trim());
  for (const watcher of enabledWatchers) {
    addTokens(watcher.query, 2);
    const label = (watcher.label || watcher.query).trim();
    addInterest(label);
    addQuery(watcher.query, `From your alert “${truncate(label, 48)}”`, true);
  }

  const recent = signals.recentSearches.filter(
    (r) => r.query.trim() && (!market || !r.market || r.market === market),
  );
  for (const entry of recent) {
    addTokens(entry.query, 1);
  }

  const recentReasons = [
    ...signals.favorites.map((fav) => ({
      query: titleToQuery(fav.title),
      reason: `Because you saved “${truncate(fav.title, 48)}”`,
    })),
    ...recent.map((entry) => ({
      query: titleToQuery(entry.query) || entry.query.trim(),
      reason: `You searched “${truncate(entry.query, 48)}”`,
    })),
  ];
  for (const item of recentReasons) {
    addQuery(item.query, item.reason, true);
  }

  const sourceCounts: Record<string, number> = {};
  const favoritePrices: number[] = [];
  for (const fav of signals.favorites) {
    addTokens(fav.title, 3);
    if (fav.source) sourceCounts[fav.source] = (sourceCounts[fav.source] ?? 0) + 1;
    if (fav.price != null && Number.isFinite(fav.price) && fav.price > 0) {
      favoritePrices.push(fav.price);
    }
    addInterest(titleToQuery(fav.title) || fav.title);
  }
  for (const entry of recent) addInterest(entry.query.trim());

  let priceMid = median(favoritePrices);
  if (priceMid == null) {
    const watcherMids = enabledWatchers
      .filter((w) => (w.minPrice != null && w.minPrice > 0) || (w.maxPrice != null && w.maxPrice > 0))
      .map((w) => {
        const min = w.minPrice != null && w.minPrice > 0 ? w.minPrice : 0;
        const max = w.maxPrice != null && w.maxPrice > 0 ? w.maxPrice : min * 2;
        return (min + max) / 2;
      });
    priceMid = median(watcherMids);
  }

  const profileQueries = queries.filter((q) => q.fromProfile);
  for (const fallback of DEFAULT_DISCOVERY_QUERIES) {
    if (profileQueries.length + queries.filter((q) => !q.fromProfile).length >= MAX_QUERIES) break;
    addQuery(fallback, 'Popular right now', false);
  }
  while (queries.length < MAX_QUERIES) {
    const fallback = DEFAULT_DISCOVERY_QUERIES.find(
      (q) => !seenQueries.has(q.toLowerCase()),
    );
    if (!fallback) break;
    addQuery(fallback, 'Popular right now', false);
  }

  const hasSignals =
    signals.favorites.length > 0 || enabledWatchers.length > 0 || recent.length > 0;

  return {
    hasSignals,
    tokens: [...tokens.entries()]
      .map(([token, weight]) => ({ token, weight }))
      .sort((a, b) => b.weight - a.weight || a.token.localeCompare(b.token)),
    interests: interests.slice(0, 6),
    queries: queries.slice(0, MAX_QUERIES),
    priceMid,
    sources: sourceCounts,
  };
}

// ---------- Ranking (pure) ----------

function listingTitleTokens(listing: NormalizedListing): Set<string> {
  return new Set(discoveryTokens(`${listing.title} ${listing.brand ?? ''} ${listing.category ?? ''}`));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  return intersection / (a.size + b.size - intersection);
}

function scoreListing(listing: NormalizedListing, profile: DiscoveryProfile, titleTokens: Set<string>): number {
  let score = 0;
  const titleNorm = normalizeWord(listing.title);
  const extraNorm = normalizeWord(
    `${listing.brand ?? ''} ${listing.category ?? ''} ${listing.description ?? ''}`,
  );
  for (const { token, weight } of profile.tokens) {
    if (titleTokens.has(token) || titleNorm.includes(token)) {
      score += Math.min(8, weight) * 2;
    } else if (extraNorm.includes(token)) {
      score += Math.min(8, weight) * 0.5;
    }
  }

  const price = listing.marketPrice ?? listing.price;
  if (profile.priceMid != null) {
    if (price == null || !Number.isFinite(price) || price <= 0) {
      score -= 1;
    } else {
      const deviation = Math.abs(Math.log(price / profile.priceMid));
      score += Math.max(-6, 6 - deviation * 10);
    }
  }

  const sourceCount = profile.sources[listing.source] ?? 0;
  if (sourceCount > 0) score += Math.min(3, sourceCount);

  const stamp = listing.publishedAt ?? listing.fetchedAt;
  const ageMs = stamp ? Date.now() - Date.parse(stamp) : NaN;
  if (Number.isFinite(ageMs)) {
    const days = ageMs / 86_400_000;
    if (days <= 2) score += 4;
    else if (days <= 7) score += 2;
    else if (days <= 30) score += 0.5;
    else if (days > 90) score -= 2;
  }
  return score;
}

export function rankDiscoveryListings(
  listings: NormalizedListing[],
  profile: DiscoveryProfile,
  excludedIds: Set<string> = new Set(),
): NormalizedListing[] {
  const seen = new Set<string>();
  const scored: Array<{ listing: NormalizedListing; score: number; tokens: Set<string> }> = [];
  for (const listing of listings) {
    if (!listing.id || excludedIds.has(listing.id) || seen.has(listing.id)) continue;
    seen.add(listing.id);
    const tokens = listingTitleTokens(listing);
    scored.push({ listing, score: scoreListing(listing, profile, tokens), tokens });
  }
  scored.sort((a, b) => b.score - a.score || a.listing.id.localeCompare(b.listing.id));

  // Greedy diversity re-rank: avoid ten near-identical items or one source
  // monopolising the whole feed.
  const remaining = [...scored];
  const selected: typeof scored = [];
  const sourceCounts = new Map<string, number>();
  const selectedTokens: Set<string>[] = [];
  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const sourcePenalty = (sourceCounts.get(candidate.listing.source) ?? 0) * 2.5;
      let maxSimilarity = 0;
      for (const tokens of selectedTokens) {
        maxSimilarity = Math.max(maxSimilarity, jaccard(candidate.tokens, tokens));
      }
      const value = candidate.score - sourcePenalty - maxSimilarity * 14;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = i;
      }
    }
    const [picked] = remaining.splice(bestIndex, 1);
    selected.push(picked);
    selectedTokens.push(picked.tokens);
    sourceCounts.set(picked.listing.source, (sourceCounts.get(picked.listing.source) ?? 0) + 1);
  }
  return selected.map((entry) => entry.listing);
}

// ---------- Discovery run ----------

export interface DiscoverResponse {
  query: '';
  market: string;
  sort: 'best';
  total: number;
  tookMs: number;
  isSampleData: boolean;
  listings: NormalizedListing[];
  sources: SourceStatus[];
  personalized: boolean;
  interests: string[];
  reasons: Record<string, string>;
  mode: 'personalized' | 'cold-start';
}

interface CachedQueryResult {
  at: number;
  listings: NormalizedListing[];
  sources: SearchResponse['sources'];
  isSampleData: boolean;
}

const queryCache = new Map<string, CachedQueryResult>();

function cacheKey(market: string, query: string, adapters: MarketplaceAdapter[]): string {
  const ids = adapters.map((a) => a.id).sort().join(',');
  return `${market}|${query.toLowerCase()}|${ids}`;
}

function mergeSources(groups: SearchResponse['sources'][]): SearchResponse['sources'] {
  const merged = new Map<string, SourceStatus>();
  for (const group of groups) {
    for (const source of group) {
      const existing = merged.get(source.source);
      if (!existing) {
        merged.set(source.source, { ...source });
        continue;
      }
      existing.count = (existing.count ?? 0) + (source.count ?? 0);
      existing.latencyMs = Math.max(existing.latencyMs ?? 0, source.latencyMs ?? 0);
      if (source.status === 'ok') {
        existing.status = 'ok';
        existing.error = undefined;
      } else if (existing.status !== 'ok') {
        if (source.status === 'timeout' && existing.status !== 'timeout') existing.status = 'timeout';
        else if (!existing.status) existing.status = source.status;
        existing.error = source.error ?? existing.error;
      }
      if (source.partial) existing.partial = true;
    }
  }
  return [...merged.values()];
}

export interface RunDiscoveryParams {
  market: string;
  ownerKey: string;
  limit?: number;
  signal?: AbortSignal;
}

export async function runDiscovery(
  adapters: MarketplaceAdapter[],
  params: RunDiscoveryParams,
): Promise<DiscoverResponse> {
  const started = Date.now();
  const limit = Math.max(1, Math.min(params.limit ?? 60, 100));
  await ensureLoaded();
  const state = await getDiscoveryState(params.ownerKey);
  const favorites = listFavorites(params.ownerKey);
  const watchers = await listWatchers(params.ownerKey);
  const profile = buildDiscoveryProfile(
    { favorites, watchers, recentSearches: state.recentSearches },
    params.market,
  );

  const hiddenIds = new Set(state.hidden.map((h) => h.id));
  const savedIds = new Set(favorites.map((f) => f.id));
  const excluded = new Set([...hiddenIds, ...savedIds]);

  const results = await Promise.all(
    profile.queries.map(async (item) => {
      const key = cacheKey(params.market, item.query, adapters);
      const cached = queryCache.get(key);
      if (cached && Date.now() - cached.at < CACHE_TTL_MS) return { item, result: cached };
      const response = await runSearch(
        adapters,
        parseSearchParams({ q: item.query, market: params.market, limit: CANDIDATES_PER_QUERY }),
        { signal: params.signal },
      );
      const entry: CachedQueryResult = {
        at: Date.now(),
        listings: response.listings,
        sources: response.sources,
        isSampleData: response.isSampleData,
      };
      queryCache.set(key, entry);
      if (queryCache.size > MAX_CACHE_ENTRIES) {
        const oldest = [...queryCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) queryCache.delete(oldest[0]);
      }
      return { item, result: entry };
    }),
  );

  const candidates = new Map<string, NormalizedListing>();
  const reasons: Record<string, string> = {};
  for (const { item, result } of results) {
    for (const listing of result.listings) {
      if (!listing.id || candidates.has(listing.id)) continue;
      candidates.set(listing.id, listing);
      reasons[listing.id] = item.reason;
    }
  }

  const ranked = rankDiscoveryListings([...candidates.values()], profile, excluded).slice(0, limit);
  const returnedReasons: Record<string, string> = {};
  for (const listing of ranked) {
    if (reasons[listing.id]) returnedReasons[listing.id] = reasons[listing.id];
  }

  return {
    query: '',
    market: params.market,
    sort: 'best',
    total: ranked.length,
    tookMs: Date.now() - started,
    isSampleData: results.some((r) => r.result.isSampleData),
    listings: ranked,
    sources: mergeSources(results.map((r) => r.result.sources)),
    personalized: profile.hasSignals,
    interests: profile.interests,
    reasons: returnedReasons,
    mode: profile.hasSignals ? 'personalized' : 'cold-start',
  };
}

export function clearDiscoveryQueryCache(): void {
  queryCache.clear();
}
