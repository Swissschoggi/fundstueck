import type { Request, Response, Router } from 'express';
import type { ServerConfig } from '../config.js';
import { asRecord, str } from '../adapters/scrape.js';
import { ownerKeyFor } from './auth-routes.js';
import { findMarket, MARKETS } from '../core/markets.js';
import { ValidationError } from '../core/search.js';
import { enabledAdapters, getDefaultMarket, isSetupComplete } from '../core/registry.js';
import { getUserPrefs } from '../core/user-prefs.js';
import {
  clearDiscovery,
  hideDiscoveryListing,
  recordDiscoverySearch,
  runDiscovery,
} from '../core/discovery.js';

function ownerOrError(req: Request, res: Response, device: unknown): string | null {
  const key = ownerKeyFor(req, device);
  if (!key) {
    res.status(400).json({ error: { code: 'INVALID_REQUEST', message: '"device" is required when signed out.' } });
    return null;
  }
  return key;
}

function marketFor(value: unknown): string {
  if (value == null || value === '') return getDefaultMarket();
  if (typeof value !== 'string') {
    throw new ValidationError('"market" must be a single market code.');
  }
  const market = findMarket(value.trim());
  if (!market) {
    throw new ValidationError(
      `Invalid "market" value. Allowed: ${MARKETS.map((m) => m.code).join(', ')}.`,
    );
  }
  return market.code;
}

export function mountDiscoveryRoutes(router: Router, _cfg: ServerConfig): void {
  router.get('/discover', async (req, res, next) => {
    try {
      if (!isSetupComplete()) {
        res.status(409).json({
          error: {
            code: 'SETUP_REQUIRED',
            message: 'Choose your region first so Fundstueck can install that region’s sources.',
          },
        });
        return;
      }
      const key = ownerOrError(req, res, req.query.device);
      if (!key) return;
      const market = marketFor(req.query.market);
      const operatorEnabled = enabledAdapters(market);
      const userDisabled = new Set(getUserPrefs(key).disabledSources);
      const enabled = operatorEnabled.filter((a) => !userDisabled.has(a.id));
      if (operatorEnabled.length > 0 && enabled.length === 0) {
        res.status(503).json({
          error: {
            code: 'NO_SOURCES',
            message: 'You switched off every source for this market. Turn at least one back on in Settings.',
          },
        });
        return;
      }
      if (enabled.length === 0) {
        const found = findMarket(market);
        res.status(503).json({
          error: {
            code: 'NO_SOURCES',
            message: `No marketplace source is available for ${found?.label ?? market}. Configure a source or change region on the source settings page.`,
          },
        });
        return;
      }
      const rawLimit = Number(req.query.limit ?? 60);
      const limit = Number.isFinite(rawLimit) ? rawLimit : 60;
      const abort = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      const result = await runDiscovery(enabled, {
        market,
        ownerKey: key,
        limit,
        signal: abort.signal,
      });
      if (!res.writableEnded) res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/discover/searches', async (req, res, next) => {
    try {
      const body = asRecord(req.body) ?? {};
      const key = ownerOrError(req, res, body.device ?? req.query.device);
      if (!key) return;
      const query = str(body.query ?? body.q)?.trim() ?? '';
      if (!query || query.length > 200) {
        res.status(400).json({ error: { code: 'INVALID_REQUEST', message: '"query" is required and must be at most 200 characters.' } });
        return;
      }
      const market = marketFor(body.market);
      await recordDiscoverySearch(key, query, market);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/discover/feedback', async (req, res, next) => {
    try {
      const body = asRecord(req.body) ?? {};
      const key = ownerOrError(req, res, body.device ?? req.query.device);
      if (!key) return;
      const listingId = str(body.listingId);
      if (!listingId) {
        res.status(400).json({ error: { code: 'INVALID_REQUEST', message: '"listingId" is required.' } });
        return;
      }
      await hideDiscoveryListing(key, listingId, str(body.title));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/discover/reset', async (req, res, next) => {
    try {
      const body = asRecord(req.body) ?? {};
      const key = ownerOrError(req, res, body.device ?? req.query.device);
      if (!key) return;
      await clearDiscovery(key);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
}
