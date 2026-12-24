import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DiscoverResponse, NormalizedListing } from '../lib/types';
import { fetchDiscover, hideDiscoverListing, resetDiscover } from '../lib/api';
import { getDeviceId } from '../lib/device';
import { useAuth } from '../contexts/AuthContext';
import { ListingCard } from './ListingCard';
import { ListingDetail } from './ListingDetail';
import { ListingComparison } from './ListingComparison';
import { Icon } from './Icon';
import styles from './DiscoverPage.module.css';

type Status = 'loading' | 'success' | 'error';

export function DiscoverPage({
  market,
  imageSearchTemplate,
  onAiSimilar,
  onNavigate,
}: {
  market: string;
  imageSearchTemplate?: string | null;
  onAiSimilar?: (listing: NormalizedListing) => void;
  onNavigate?: (to: string) => void;
}) {
  const { user } = useAuth();
  const [deviceId] = useState(getDeviceId);
  const [result, setResult] = useState<DiscoverResponse | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [detail, setDetail] = useState<NormalizedListing | null>(null);
  const [detailCompare, setDetailCompare] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal, quiet = false) => {
      if (!quiet) setStatus('loading');
      setError(null);
      try {
        const next = await fetchDiscover(deviceId, market, signal);
        if (signal?.aborted) return;
        setResult(next);
        setStatus('success');
        setHidden((prev) => {
          const ids = new Set(next.listings.map((l) => l.id));
          return new Set([...prev].filter((id) => ids.has(id)));
        });
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load discovery.');
        setStatus('error');
      }
    },
    [deviceId, market],
  );

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    void load(controller.signal);
    return () => controller.abort();
  }, [load, user?.id]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(undefined, true);
    setRefreshing(false);
  }, [load]);

  const reset = useCallback(async () => {
    if (!window.confirm('Clear the saved items, alerts and searches behind this feed?')) return;
    setRefreshing(true);
    try {
      await resetDiscover(deviceId);
      setHidden(new Set());
      await load(undefined, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset discovery.');
      setStatus('error');
    } finally {
      setRefreshing(false);
    }
  }, [deviceId, load]);

  const hide = useCallback(
    (listingId: string, title?: string) => {
      setHidden((prev) => new Set(prev).add(listingId));
      void hideDiscoverListing(deviceId, listingId, title).catch(() => {
        setHidden((prev) => {
          const next = new Set(prev);
          next.delete(listingId);
          return next;
        });
      });
    },
    [deviceId],
  );

  const listings = useMemo(
    () => (result?.listings ?? []).filter((l) => !hidden.has(l.id)),
    [result, hidden],
  );
  const sourceById = useMemo(
    () => new Map((result?.sources ?? []).map((s) => [s.source, s])),
    [result],
  );

  if (detail) {
    return (
      <div className={styles.detailWrap}>
        <ListingDetail
          listing={detail}
          sourceLabelFor={(s) => sourceById.get(s)?.label ?? s}
          backLabel="Back to discover"
          onBack={() => { setDetail(null); setDetailCompare(false); }}
          onOpenCompare={() => setDetailCompare(true)}
        />
        {detailCompare && (
          <ListingComparison
            listing={detail}
            sourceLabelFor={(s) => sourceById.get(s)?.label ?? s}
            onClose={() => setDetailCompare(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>
            {result?.personalized ? 'For you' : 'Discover'}
          </h1>
          <p className={styles.sub}>
            {result?.personalized
              ? 'Picked from what you saved, alerted on and searched for.'
              : 'Save listings, create an alert or search to tune this feed.'}
          </p>
          {result && result.interests.length > 0 && (
            <div className={styles.interests}>
              <span className={styles.interestsLabel}>Based on</span>
              {result.interests.map((interest) => (
                <span key={interest} className={styles.interestChip}>{interest}</span>
              ))}
            </div>
          )}
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.actionBtn} onClick={() => void refresh()} disabled={refreshing}>
            <Icon name={refreshing ? 'progress_activity' : 'refresh'} size={16} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          {result?.personalized && (
            <button type="button" className={styles.actionBtn} onClick={() => void reset()} disabled={refreshing}>
              <Icon name="restart_alt" size={16} />
              Reset feed
            </button>
          )}
        </div>
      </header>

      {status === 'loading' && !result && (
        <div className={styles.statePanel} aria-busy="true">
          <span className={styles.spinner} />
          <p className={styles.stateText}>Building your feed…</p>
        </div>
      )}

      {status === 'error' && (
        <div className={styles.statePanel} role="alert">
          <Icon name="error" size={28} style={{ color: 'var(--error)' }} />
          <p className={styles.stateText}>{error ?? 'Could not load discovery.'}</p>
          <button type="button" className={styles.cta} onClick={() => void refresh()}>Try again</button>
        </div>
      )}

      {status !== 'error' && result && listings.length === 0 && (
        <div className={styles.statePanel}>
          <Icon name="explore" size={32} />
          <p className={styles.stateText}>
            Nothing left to show here. Save a listing, add an alert, or search for something you like.
          </p>
          {onNavigate && (
            <button type="button" className={styles.cta} onClick={() => onNavigate('/')}>
              Go to search
            </button>
          )}
        </div>
      )}

      {listings.length > 0 && (
        <>
          <div className={styles.feedMeta}>
            {result?.personalized ? 'Personalized for you' : 'Fresh picks'} · {listings.length} listings
          </div>
          <div className={styles.grid}>
            {listings.map((listing) => {
              const source = sourceById.get(listing.source);
              const reason = result?.reasons[listing.id];
              return (
                <div key={listing.id} className={styles.item}>
                  <div className={styles.itemBar}>
                    <span className={styles.reason} title={reason}>
                      <Icon name={result?.personalized ? 'auto_awesome' : 'local_fire_department'} size={13} />
                      {reason ?? 'Suggested for you'}
                    </span>
                    <button
                      type="button"
                      className={styles.hideBtn}
                      onClick={() => hide(listing.id, listing.title)}
                      title="Not interested"
                      aria-label="Not interested"
                    >
                      <Icon name="visibility_off" size={14} />
                      <span className={styles.hideLabel}>Not interested</span>
                    </button>
                  </div>
                  <ListingCard
                    listing={listing}
                    view="grid"
                    sourceLabel={source?.label ?? listing.source}
                    sourceMode={source?.mode ?? 'live'}
                    imageSearchTemplate={imageSearchTemplate}
                    onAiSimilar={onAiSimilar}
                    onOpenDetails={(l) => { setDetail(l); setDetailCompare(false); window.scrollTo(0, 0); }}
                    sourceLabelFor={(s) => sourceById.get(s)?.label ?? s}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
