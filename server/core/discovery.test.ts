import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { initStorage } from './storage.js';
import {
  buildDiscoveryProfile,
  clearDiscovery,
  getDiscoveryState,
  hideDiscoveryListing,
  initDiscovery,
  migrateDiscovery,
  rankDiscoveryListings,
  recordDiscoverySearch,
} from './discovery.js';
import type { NormalizedListing } from './types.js';

function listing(overrides: Partial<NormalizedListing>): NormalizedListing {
  return {
    id: 'a:1',
    source: 'a',
    sourceListingId: '1',
    title: 'Item',
    description: '',
    price: 100,
    currency: 'CHF',
    location: null,
    imageUrl: null,
    listingUrl: 'https://example.test/1',
    publishedAt: new Date().toISOString(),
    fetchedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('discovery profile', () => {
  it('builds queries, interests, tokens and price band from saved items, watchers and searches', () => {
    const profile = buildDiscoveryProfile({
      favorites: [{ title: 'Vitra Eames Lounge Chair', price: 1200, currency: 'CHF', source: 'tutti' }],
      watchers: [{ label: 'Road bikes', query: 'road bike', enabled: true, minPrice: 300, maxPrice: 1500, sources: [] }],
      recentSearches: [{ query: 'camera', market: 'CH' }],
    }, 'CH');

    assert.equal(profile.hasSignals, true);
    assert.equal(profile.priceMid, 1200);
    assert.equal(profile.sources.tutti, 1);
    assert.equal(profile.queries[0].query, 'road bike');
    assert.match(profile.queries[0].reason, /Road bikes/);
    assert.ok(profile.queries.some((q) => q.query.toLowerCase().includes('vitra')));
    assert.ok(profile.tokens.some((t) => t.token === 'vitra' && t.weight >= 3));
    assert.ok(profile.interests.includes('Road bikes'));
  });

  it('falls back to popular picks when there are no signals', () => {
    const profile = buildDiscoveryProfile({ favorites: [], watchers: [], recentSearches: [] }, 'CH');
    assert.equal(profile.hasSignals, false);
    assert.equal(profile.priceMid, null);
    assert.equal(profile.queries.length, 4);
    assert.ok(profile.queries.every((q) => q.reason === 'Popular right now' && !q.fromProfile));
  });

  it('fills the candidate list with fallbacks without duplicating a matching profile query', () => {
    const profile = buildDiscoveryProfile({
      favorites: [{ title: 'Bike', price: 400, currency: 'CHF', source: 'a' }],
      watchers: [],
      recentSearches: [],
    }, 'CH');
    assert.equal(profile.queries.length, 4);
    const normalized = profile.queries.map((q) => q.query.toLowerCase());
    assert.equal(new Set(normalized).size, normalized.length);
  });
});

describe('discovery ranking', () => {
  const profile = buildDiscoveryProfile({
    favorites: [{ title: 'Vitra Eames Lounge Chair', price: 600, currency: 'CHF', source: 'a' }],
    watchers: [],
    recentSearches: [],
  }, 'CH');

  it('ranks matching, well-priced items above unrelated ones', () => {
    const chair = listing({ id: 'a:chair', source: 'a', title: 'Vitra Eames Lounge Chair', price: 620 });
    const bike = listing({ id: 'b:bike', source: 'b', title: 'Mountain bike', price: 620 });
    const ranked = rankDiscoveryListings([bike, chair], profile);
    assert.deepEqual(ranked.map((l) => l.id), ['a:chair', 'b:bike']);
  });

  it('excludes saved and hidden listings', () => {
    const kept = listing({ id: 'a:kept', title: 'Vitra chair', price: 600 });
    const saved = listing({ id: 'a:saved', title: 'Vitra chair 2', price: 600 });
    const hidden = listing({ id: 'a:hidden', title: 'Vitra chair 3', price: 600 });
    const ranked = rankDiscoveryListings([kept, saved, hidden], profile, new Set(['a:saved', 'a:hidden']));
    assert.deepEqual(ranked.map((l) => l.id), ['a:kept']);
  });

  it('spreads near-identical items and repeated sources apart', () => {
    const first = listing({ id: 'a:1', source: 'a', title: 'Vitra Eames Lounge Chair', price: 600 });
    const similar = listing({ id: 'a:2', source: 'a', title: 'Vitra Eames Lounge Chair', price: 600 });
    const other = listing({ id: 'b:1', source: 'b', title: 'Vitra Eames Chair stool', price: 600 });
    const ranked = rankDiscoveryListings([first, similar, other], profile);
    assert.equal(ranked.length, 3);
    assert.notEqual(ranked[1].id, similar.id);
  });
});

describe('discovery state', () => {
  before(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fundstueck-discovery-'));
    const cfg = loadConfig({ DATA_DIR: dataDir } as NodeJS.ProcessEnv);
    await initStorage(cfg);
    await initDiscovery(cfg);
  });

  it('records searches and hides listings per owner, then migrates device data to the account', async () => {
    await recordDiscoverySearch('device-d', 'bike', 'CH');
    await recordDiscoverySearch('device-d', 'bike', 'CH');
    await hideDiscoveryListing('device-d', 'a:1');
    const before = await getDiscoveryState('device-d');
    assert.equal(before.recentSearches.length, 1);
    assert.equal(before.hidden.length, 1);

    await recordDiscoverySearch('user:u1', 'camera', 'CH');
    await migrateDiscovery('device-d', 'user:u1');
    const account = await getDiscoveryState('user:u1');
    assert.deepEqual(account.recentSearches.map((r) => r.query).sort(), ['bike', 'camera']);
    assert.deepEqual(account.hidden.map((h) => h.id), ['a:1']);
    assert.equal((await getDiscoveryState('device-d')).recentSearches.length, 0);

    await clearDiscovery('user:u1');
    assert.equal((await getDiscoveryState('user:u1')).recentSearches.length, 0);
  });
});
