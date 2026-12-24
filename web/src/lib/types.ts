/** Client-side mirror of the search API payload shapes. */
export interface NormalizedLocation {
  raw: string; countryCode: string | null; region: string | null; city: string | null;
  postalCode: string | null; latitude: number | null; longitude: number | null;
}
export interface ListingSeller {
  name: string;
  type?: 'private' | 'business' | null;
  rating?: number | null;
  ratingScale?: 'percent' | 'stars' | null;
  feedbackCount?: number | null;
  memberSince?: string | null;
  verified?: boolean;
}
export interface ListingShipping {
  cost?: number | null;
  currency?: string | null;
  free?: boolean;
  label?: string | null;
}
export interface NormalizedListing {
  id: string; source: string; sourceListingId: string; title: string; description: string;
  price: number | null; currency: string; location: string | null; imageUrl: string | null;
  images?: string[];
  listingUrl: string; publishedAt: string | null; fetchedAt: string;
  gender?: 'male' | 'female' | 'unisex' | null; size?: string | null;
  marketPrice?: number | null; marketCurrency?: string; fxRate?: number | null;
  normalizedLocation?: NormalizedLocation | null; relevanceScore?: number;
  freshness?: 'fresh' | 'aging' | 'stale' | 'unknown'; ageDays?: number | null;
  condition?: string | null; category?: string | null; brand?: string | null;
  seller?: ListingSeller | null; shipping?: ListingShipping | null;
  attributes?: Record<string, string>; buyingOptions?: string[];
  bids?: number | null; endsAt?: string | null; originalPrice?: number | null;
  availability?: string | null;
  duplicateCount?: number;
  duplicateListings?: Array<{
    source: string; listingUrl: string; title?: string; price?: number | null; currency?: string;
    imageUrl?: string | null; location?: string | null; condition?: string | null; matchScore?: number; matchReason?: string;
  }>;
}
export type SortKey = 'best' | 'newest' | 'price_asc' | 'price_desc';
export interface CategoryOption { value: string; label: string }
export type ViewMode = 'grid' | 'list';
export interface SourceStatus {
  source: string; label: string; mode: 'live' | 'sample'; enabled: boolean; disabledReason: string | null;
  status?: 'ok' | 'error' | 'timeout'; count?: number; latencyMs?: number; error?: string;
}
export interface SearchResponse {
  query: string; market: string; sort: SortKey; total: number; tookMs: number; isSampleData: boolean;
  listings: NormalizedListing[]; sources: SourceStatus[];
  normalizedQuery?: string; marketCurrency?: string; rawTotal?: number; dedupedTotal?: number; duplicatesRemoved?: number;
}
export interface DiscoverResponse extends SearchResponse {
  personalized: boolean;
  interests: string[];
  reasons: Record<string, string>;
  mode: 'personalized' | 'cold-start';
}
export interface SourceInfo {
  source: string; label: string; mode: 'live' | 'sample'; enabled: boolean; disabledReason: string | null;
  /** Whether THIS person's searches use the source (operator state AND their own switch). */
  userEnabled?: boolean;
}
export interface AdapterConfigField { key: string; label: string; secret?: boolean; placeholder?: string; default?: string; help?: string }
export interface AdapterInfo extends SourceInfo {
  icon: string; description: string; auth: string; envVars: string[]; capabilities: string[]; markets: string[];
  docsUrl?: string; configFields?: AdapterConfigField[]; origin: 'built-in' | 'custom' | 'plugin';
  configured: boolean; runtimeDisabled: boolean;
}
export interface AdapterHealthResult { source: string; ok: boolean; latencyMs: number; message: string; checkedAt: string }
export interface DealRecord {
  listing_id: string; source: string; title: string;
  old_price: number; new_price: number; currency: string;
  drop_pct: number; detected_at: string; listing_url?: string;
  image_url?: string | null;
}
export interface ServerEvent { id: number; at: string; source: string; level: 'info' | 'ok' | 'error'; message: string }
export interface MarketInfo { code: string; label: string; currency: string; locale: string; ebayMarketplaceId: string; sources: { total: number; enabled: number } }
export interface MarketsResponse { default: string; region?: string; setupComplete?: boolean; markets: MarketInfo[] }
export interface RegionSource { id: string; label: string; kind: 'live' | 'official' | 'recipe'; note?: string }
export interface RegionPack { code: string; label: string; group: 'Europe' | 'Americas' | 'Oceania'; currency: string; locale: string; blurb: string; note?: string; sources: RegionSource[] }
export interface SetupResponse { complete: boolean; region: string; countries: string[]; regions: RegionPack[] }
export interface SystemInfo { node: string; platform: string; env: string; uptimeSec: number; rssMb: number; heapUsedMb: number; adapters: { total: number; configured: number; enabled: number } }
export interface CustomFieldMap { id?: string; title?: string; price?: string; currency?: string; location?: string; image?: string; url?: string; description?: string; publishedAt?: string }
export interface CustomHttpOptions { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; apiKeyEnv?: string; responsePath?: string; fields: CustomFieldMap; priceFactor: number }
export interface CustomCommandOptions { command: string; args: string[]; cwd?: string; timeoutMs: number; outputFile?: string; format: 'auto' | 'ricardo'; healthArgs?: string[] }
export interface CustomSourceConfig { id: string; label: string; description: string; markets: string[]; enabled: boolean; icon: string; type: 'http-json' | 'command'; http?: CustomHttpOptions; command?: CustomCommandOptions }
export type CustomSourceDraft = Omit<CustomSourceConfig, 'enabled'> & { enabled?: boolean };
export interface PluginStatus { id: string; label: string; description: string; icon: string; markets: string[]; envVars: string[]; docsUrl?: string; configFields?: AdapterConfigField[]; dir: string; loaded: boolean; error?: string; adapterIds: string[] }
export interface CatalogEntry { id: string; label: string; kind: 'custom-command' | 'custom-http' | 'built-in'; icon: string; markets: string[]; description: string; install: string; installCommand?: string[]; docsUrl?: string; risk?: string; template?: CustomSourceDraft }
export interface PluginsResponse { plugins: PluginStatus[]; customSources: CustomSourceConfig[]; catalog: CatalogEntry[]; pluginsDir: string; region: string; setupComplete: boolean }
export interface SourceTestResult { source: string; ok: boolean; latencyMs: number; count?: number; sample?: NormalizedListing[]; error?: string }
export type NotifyChannel = 'telegram' | 'discord' | 'webhook' | 'email';

export interface SearchWatcher {
  id: string;
  ownerKey: string;
  label: string;
  query: string;
  market: string;
  minPrice: number | null;
  maxPrice: number | null;
  sources: string[];
  notifications: NotifyChannel[];
  enabled: boolean;
  highPriority: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  lastTriggeredAt: string | null;
  lastError: string | null;
}

export interface AlertListing {
  id: string; source: string; title: string; price: number | null; currency: string;
  listingUrl: string; imageUrl: string | null; location: string | null; previousPrice?: number | null;
}

export interface AlertRecord {
  id: string; ownerKey: string; watcherId: string; watcherLabel: string;
  reason: 'new' | 'price-drop'; listing: AlertListing; createdAt: string;
}

export interface PriceHistoryPoint { price: number; currency: string; recorded_at: string }
export interface PriceStats { count: number; min: number | null; max: number | null; avg: number | null; currency: string | null }
export interface PriceHistoryResponse { listingId: string; history: PriceHistoryPoint[]; stats: PriceStats }

export interface EngineSettings {
  titleThreshold: number;
  priceAllowancePct: number;
  imageMatch: boolean;
  updatedAt: string;
}

export interface NotificationSettings {
  telegram: { botToken: string; chatId: string };
  discord: { webhookUrl: string };
  webhook: { url: string };
  email: { address: string };
}

export interface RegistryCountry { code: string; name: string; flag: string; currency: string; languages: string[]; default_locale: string; marketplace_ids: string[] }
export interface RegistryMarketplace {
  id: string; name: string; domain: string | null; category_tags: string[]; capability: string; technical_access: string;
  automation_permission: string; official_api_url: string | null; terms_url: string | null; robots_url: string | null;
  requires_credentials: boolean; requires_partner_approval: boolean; search_endpoint_available: boolean | null;
  listing_detail_endpoint_available: boolean | null; pagination_supported: boolean | null; price_available: boolean | null;
  currency_available: boolean | null; location_available: boolean | null; image_url_available: boolean | null;
  condition_available: boolean | null; published_date_available: boolean | null; last_verified_at: string | null;
  verification_notes: string; adapter_status: string;
}
export interface RegistryCountryMarketplace extends RegistryMarketplace { priority: number; country_notes: string }
export interface RegistryCountryResponse { country: RegistryCountry; marketplaces: RegistryCountryMarketplace[]; enabled: string[] }
export interface RegistryCountriesResponse { countries: RegistryCountry[] }
