import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Price extraction from public listing pages.
 *
 * Saved-item watching needs the *current* price of a listing without running a
 * search. Most marketplaces embed that in JSON-LD (`Product`/`Offer`) or in
 * OpenGraph / microdata meta tags, so we read those instead of trying to parse
 * arbitrary page layouts. Pages that hydrate prices only with JavaScript, or
 * that hide prices behind a login, simply yield no observation.
 */

export interface ListingPrice {
  price: number;
  currency: string | null;
}

export interface ListingPriceFetchOptions {
  userAgent: string;
  /** Minimum spacing between outbound listing fetches (ms). */
  minIntervalMs: number;
  timeoutMs?: number;
  maxBytes?: number;
}

const MAX_REDIRECTS = 4;
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 2_000_000;

/** Parse a price from JSON-LD numbers or human-formatted strings. */
export function parsePriceValue(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 && raw < 1_000_000_000 ? raw : null;
  }
  if (typeof raw !== 'string') return null;

  let text = raw.trim().replace(/[^\d.,]/g, '');
  if (!text) return null;

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Whichever separator comes last is the decimal separator.
    if (lastComma > lastDot) text = text.replace(/\./g, '').replace(',', '.');
    else text = text.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const decimals = text.length - lastComma - 1;
    text = decimals > 0 && decimals <= 2 ? text.replace(',', '.') : text.replace(/,/g, '');
  } else if (lastDot >= 0) {
    const decimals = text.length - lastDot - 1;
    if (decimals > 2) text = text.replace(/\./g, '');
  }

  const value = Number(text);
  return Number.isFinite(value) && value >= 0 && value < 1_000_000_000 ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

interface PriceCandidate {
  price: number;
  currency: string | null;
}

function collectJsonLdPrices(node: unknown, inOffers: boolean, out: PriceCandidate[], depth = 0): void {
  if (depth > 12 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdPrices(item, inOffers, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;

  const types = Array.isArray(obj['@type']) ? obj['@type'] : [obj['@type']];
  const typeMatch = types.some(
    (t) => typeof t === 'string' && /(product|offer|aggregateoffer)/i.test(t),
  );
  if (inOffers || typeMatch) {
    const price =
      parsePriceValue(obj.price) ??
      parsePriceValue(obj.lowPrice) ??
      parsePriceValue(obj.highPrice);
    if (price != null) {
      out.push({ price, currency: asString(obj.priceCurrency) });
    }
  }

  for (const [key, value] of Object.entries(obj)) {
    if (value == null) continue;
    if (typeof value === 'object') {
      collectJsonLdPrices(value, inOffers || key === 'offers', out, depth + 1);
    }
  }
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag)) != null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

function extractMeta(html: string): { price: number | null; currency: string | null } {
  let price: number | null = null;
  let currency: string | null = null;
  const metaRe = /<meta\b[^>]*>/gi;
  for (const tag of html.match(metaRe) ?? []) {
    const attrs = parseAttributes(tag);
    const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? '').toLowerCase();
    if (!key) continue;
    if (
      key === 'product:price:amount' ||
      key === 'og:price:amount' ||
      key === 'price'
    ) {
      price ??= parsePriceValue(attrs.content);
    }
    if (key === 'product:price:currency' || key === 'og:price:currency' || key === 'pricecurrency') {
      currency ??= asString(attrs.content);
    }
  }
  return { price, currency };
}

/** Extract the first plausible listing price from a product page's HTML. */
export function extractListingPrice(html: string): ListingPrice | null {
  if (!html) return null;

  const candidates: PriceCandidate[] = [];
  const scriptRe = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptRe)) {
    let payload = match[1].trim();
    if (!payload) continue;
    // Some sites wrap JSON-LD in HTML comments or CDATA.
    payload = payload.replace(/^<!--/, '').replace(/-->$/, '').replace(/^\/\*<!\[CDATA\[\*\//, '').replace(/\/\*\]\]>\*\/$/, '');
    try {
      collectJsonLdPrices(JSON.parse(payload), false, candidates);
    } catch {
      /* ignore malformed JSON-LD blocks */
    }
  }

  const meta = extractMeta(html);
  if (meta.price != null) candidates.push({ price: meta.price, currency: meta.currency });

  // Microdata: <span itemprop="price" content="42.00">
  const itempropRe = /<[a-z][^>]*\bitemprop\s*=\s*["']price["'][^>]*>/gi;
  for (const tag of html.match(itempropRe) ?? []) {
    const attrs = parseAttributes(tag);
    const price = parsePriceValue(attrs.content);
    if (price != null) candidates.push({ price, currency: meta.currency });
  }

  if (candidates.length === 0) return null;
  const chosen = candidates.find((c) => c.currency != null) ?? candidates[0];
  return { price: chosen.price, currency: chosen.currency ?? meta.currency };
}

// ---------- Safe public fetch ----------

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family !== 6) return true;
  const value = ip.toLowerCase();
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true; // unique local
  if (/^fe[89ab]/.test(value)) return true; // link-local
  if (value.startsWith('ff')) return true; // multicast
  if (value.startsWith('::ffff:')) {
    const rest = value.slice('::ffff:'.length);
    if (isIP(rest) === 4) return isPrivateIPv4(rest);
    // URL parses IPv4-mapped addresses into hex groups, e.g. ::ffff:7f00:1.
    const groups = rest.split(':');
    if (groups.length === 2) {
      const hi = Number.parseInt(groups[0] || '0', 16);
      const lo = Number.parseInt(groups[1] || '0', 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateIPv4(v4);
      }
    }
    return true;
  }
  if (value.startsWith('::')) return true; // deprecated IPv4-compatible/reserved
  return false;
}

function isBlockedHostname(host: string): boolean {
  const value = host.toLowerCase().replace(/\.$/, '');
  return (
    value === 'localhost' ||
    value.endsWith('.localhost') ||
    value.endsWith('.local') ||
    value.endsWith('.internal') ||
    value === 'metadata.google.internal' ||
    value === 'metadata'
  );
}

/**
 * Only allow public http(s) URLs. This prevents a saved listing from turning
 * the background watcher into an SSRF probe against localhost, RFC1918
 * networks or cloud metadata endpoints.
 */
export async function assertPublicListingUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid listing URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http(s) listing URLs can be watched');
  }
  if (url.username || url.password) throw new Error('Listing URL must not contain credentials');

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Listing URL is missing a host');
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Listing URL points to a private address');
    return url;
  }
  if (isBlockedHostname(host)) throw new Error('Listing URL host is not allowed');

  const addresses = await lookup(host, { all: true, verbatim: true });
  if (addresses.length === 0) throw new Error('Listing host did not resolve');
  if (addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('Listing host resolves to a private address');
  }
  return url;
}

let lastRequestAt = 0;

async function politeWait(minIntervalMs: number): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, lastRequestAt + minIntervalMs + Math.random() * 500 - now);
  lastRequestAt = now + wait;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

async function fetchHtml(start: URL, opts: ListingPriceFetchOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  let current = start;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    await politeWait(Math.max(0, opts.minIntervalMs));
    let res: Response;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        headers: {
          'User-Agent': opts.userAgent,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'de-CH,de;q=0.9,fr;q=0.8,en;q=0.7',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(`Listing request failed: ${(err as Error).message}`);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Listing page redirected without a Location header');
      if (redirects === MAX_REDIRECTS) throw new Error('Listing page redirected too many times');
      void res.body?.cancel().catch(() => {});
      current = await assertPublicListingUrl(new URL(location, current).toString());
      continue;
    }

    if (!res.ok) throw new Error(`Listing page responded with HTTP ${res.status}`);
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      throw new Error(`Unsupported listing content type: ${contentType}`);
    }
    const length = Number(res.headers.get('content-length') ?? '0');
    if (Number.isFinite(length) && length > maxBytes) {
      throw new Error('Listing page is too large');
    }
    const html = await res.text();
    return html.slice(0, maxBytes);
  }
  throw new Error('Listing page redirected too many times');
}

/** Fetch a public listing page and extract its current asking price. */
export async function fetchListingPrice(
  rawUrl: string,
  opts: ListingPriceFetchOptions,
): Promise<ListingPrice | null> {
  const url = await assertPublicListingUrl(rawUrl);
  const html = await fetchHtml(url, opts);
  return extractListingPrice(html);
}
