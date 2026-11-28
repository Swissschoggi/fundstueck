import { useCallback, useEffect, useState } from 'react';
import type { DealRecord, NormalizedListing } from '../lib/types';
import { formatChf, timeAgo } from '../lib/format';
import { useFavorites } from '../contexts/FavoritesContext';
import { Icon } from './Icon';
import { ListingDetail } from './ListingDetail';
import styles from './DealRadarPage.module.css';

type Status = 'loading' | 'success' | 'error';

function dealToListing(d: DealRecord): NormalizedListing {
  return {
    id: d.listing_id,
    source: d.source,
    sourceListingId: d.listing_id,
    title: d.title,
    description: '',
    price: d.new_price,
    currency: d.currency,
    location: null,
    imageUrl: d.image_url ?? null,
    listingUrl: d.listing_url ?? '#',
    publishedAt: null,
    fetchedAt: d.detected_at,
    originalPrice: d.old_price,
  };
}

function DealCard({ deal, onOpenDetails }: { deal: DealRecord; onOpenDetails: (l: NormalizedListing) => void }) {
  const { isSaved, toggle } = useFavorites();
  const listing = dealToListing(deal);
  const saved = isSaved(listing.id);

  return (
    <div className={styles.card}>
      <button
        type="button"
        className={styles.cardBody}
        onClick={() => onOpenDetails(listing)}
        aria-label={`View details for ${deal.title}`}
      >
        <div className={styles.thumb}>
          {deal.image_url ? (
            <img src={deal.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ) : (
            <Icon name="image" size={22} style={{ color: 'var(--outline-variant)' }} />
          )}
        </div>
        <div className={styles.cardMain}>
          <div className={styles.head}>
            <span className={styles.source}>{deal.source}</span>
            <span className={styles.drop}>
              <Icon name="trending_down" size={14} /> -{deal.drop_pct.toFixed(1)}%
            </span>
          </div>
          <h3 className={styles.cardTitle}>{deal.title}</h3>
          <div className={styles.prices}>
            <span className={styles.old}>{formatChf(deal.old_price, deal.currency)}</span>
            <span className={styles.new}>{formatChf(deal.new_price, deal.currency)}</span>
            <span className={styles.detected}>· {timeAgo(deal.detected_at)}</span>
          </div>
        </div>
      </button>
      <div className={styles.cardActions}>
        <button
          type="button"
          className={`${styles.saveBtn} ${saved ? styles.saveBtnActive : ''}`}
          aria-pressed={saved}
          aria-label={saved ? 'Remove from saved' : 'Save this deal'}
          title={saved ? 'Remove from saved' : 'Save this deal'}
          onClick={() => void toggle(listing)}
        >
          <Icon name={saved ? 'favorite' : 'favorite_border'} size={16} />
          {saved ? 'Saved' : 'Save'}
        </button>
        {deal.listing_url ? (
          <a href={deal.listing_url} target="_blank" rel="noreferrer" className={styles.link}>
            Open listing <Icon name="north_east" size={12} />
          </a>
        ) : (
          <span className={styles.linkDisabled}>Original listing link unavailable</span>
        )}
      </div>
    </div>
  );
}

export function DealRadarPage() {
  const [deals, setDeals] = useState<DealRecord[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const [detail, setDetail] = useState<NormalizedListing | null>(null);

  const load = useCallback(() => {
    setStatus('loading');
    fetch('/api/deals')
      .then((r) => {
        if (!r.ok) throw new Error(`Request failed (${r.status})`);
        return r.json();
      })
      .then((d) => {
        setDeals(Array.isArray(d?.deals) ? d.deals : []);
        setStatus('success');
      })
      .catch(() => {
        setDeals([]);
        setStatus('error');
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (detail) {
    return (
      <div className={styles.page}>
        <ListingDetail
          listing={detail}
          sourceLabelFor={(s) => s}
          onBack={() => setDetail(null)}
          onOpenCompare={() => {}}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <div>
            <h1 className={styles.title}>Deal Radar</h1>
            <p className={styles.sub}>
              Price drops on listings your searches have seen before. These are asking-price changes
              observed by Fundstück over time, not verified market value or sale prices.
            </p>
          </div>
          <button type="button" className={styles.refresh} onClick={load} title="Refresh">
            <Icon name="refresh" size={16} /> Refresh
          </button>
        </div>
      </header>

      {status === 'loading' && (
        <div className={styles.empty} role="status" aria-live="polite">
          <span className={styles.spinner} aria-hidden="true" />
          <p>Loading price history…</p>
        </div>
      )}

      {status === 'error' && (
        <div className={styles.empty} role="alert">
          <Icon name="error" size={32} style={{ color: 'var(--error, #f87171)' }} />
          <p>Could not load Deal Radar right now.</p>
          <button type="button" className={styles.retry} onClick={load}>
            Try again
          </button>
        </div>
      )}

      {status === 'success' && deals.length === 0 && (
        <div className={styles.empty}>
          <Icon name="trending_down" size={32} />
          <p>No price drops detected yet.</p>
          <p className={styles.emptyHint}>
            Deal Radar watches prices on listings that turn up in your searches. Search for
            something you're tracking, and come back later to see if its price has moved.
          </p>
        </div>
      )}

      {status === 'success' && deals.length > 0 && (
        <div className={styles.list}>
          {deals.map((d) => (
            <DealCard key={`${d.source}:${d.listing_id}`} deal={d} onOpenDetails={setDetail} />
          ))}
        </div>
      )}
    </div>
  );
}
