import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, before, after } from 'node:test';
import type { ServerConfig } from '../config.js';
import { initStorage, closeStorage } from './storage.js';
import { addFavorite, initFavorites, listFavorites } from './favorites.js';
import { fetchDeals } from './deal-radar.js';
import { tickSavedWatch } from './saved-watch.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'fundstueck-saved-watch-'));

const cfg = {
  savedWatch: { enabled: true, pollMs: 60_000, minCheckAgeMs: 60_000, batchSize: 10 },
  scrapers: { userAgent: 'test', minIntervalMs: 0 },
} as unknown as ServerConfig;

before(async () => {
  await initStorage({ dataDir, databaseUrl: undefined } as never);
  await initFavorites(cfg);
});

after(async () => {
  await closeStorage();
  rmSync(dataDir, { recursive: true, force: true });
});

test('saved watch records a drop relative to the saved price', async () => {
  await addFavorite('device-1', {
    id: 'tutti:watch-1',
    source: 'tutti',
    title: 'Gravel bike',
    price: 500,
    currency: 'CHF',
    listingUrl: 'https://example.com/listing/1',
    imageUrl: null,
    savedAt: new Date(Date.now() - 3_600_000).toISOString(),
  });

  let fetched = 0;
  const result = await tickSavedWatch(cfg, async () => {
    fetched += 1;
    return { price: 400, currency: 'CHF' };
  });

  assert.equal(fetched, 1);
  assert.equal(result.checked, 1);
  assert.equal(result.drops, 1);

  const deals = await fetchDeals(50);
  const deal = deals.find((d) => d.listing_id === 'tutti:watch-1') as
    | { old_price: number; new_price: number; drop_pct: number }
    | undefined;
  assert.ok(deal);
  assert.equal(deal.old_price, 500);
  assert.equal(deal.new_price, 400);
  assert.equal(deal.drop_pct, 20);

  const [saved] = listFavorites('device-1');
  assert.equal(saved.lastPrice, 400);
  assert.ok(saved.lastCheckedAt);
});

test('saved watch skips listings checked more recently than the minimum age', async () => {
  let fetched = 0;
  const result = await tickSavedWatch(cfg, async () => {
    fetched += 1;
    return { price: 350, currency: 'CHF' };
  });
  assert.equal(fetched, 0);
  assert.equal(result.checked, 0);
});
