import { useEffect, useState } from 'react';
import type { NormalizedListing } from '../lib/types';
import { timeAgo } from '../lib/format';
import { useFavorites } from '../contexts/FavoritesContext';
import { ListingCard } from './ListingCard';
import { ListingDetail } from './ListingDetail';
import { ListingComparison } from './ListingComparison';
import { Icon } from './Icon';
import styles from './SavedPage.module.css';

export function SavedPage({
  imageSearchTemplate,
  onAiSimilar,
  onNavigate,
}: {
  imageSearchTemplate?: string | null;
  onAiSimilar?: (listing: NormalizedListing) => void;
  onNavigate?: (to: string) => void;
}) {
  const { favorites, refresh } = useFavorites();
  const [detail, setDetail] = useState<NormalizedListing | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);

  // The background watcher updates prices server-side; refresh when this page
  // opens and when the tab becomes visible again.
  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const items: NormalizedListing[] = favorites.map((r) => ({
    id: r.id,
    source: r.source ?? 'unknown',
    sourceListingId: r.id,
    title: r.title ?? '',
    description: '',
    price: r.lastPrice ?? r.price,
    currency: r.lastCurrency ?? r.currency ?? 'CHF',
    location: null,
    imageUrl: r.imageUrl,
    listingUrl: r.listingUrl ?? '#',
    publishedAt: null,
    fetchedAt: r.savedAt,
    originalPrice: r.price != null && r.lastPrice != null && r.lastPrice < r.price ? r.price : undefined,
  }));

  const byId = new Map(favorites.map((f) => [f.id, f]));
  const latestCheck = favorites.reduce<string | null>((latest, f) => {
    if (!f.lastCheckedAt) return latest;
    if (!latest) return f.lastCheckedAt;
    return Date.parse(f.lastCheckedAt) > Date.parse(latest) ? f.lastCheckedAt : latest;
  }, null);

  // Keep an open detail page in sync with the saved list (e.g. if the item
  // gets unsaved from inside the detail page's own Save button).
  const activeDetail = detail ? items.find((l) => l.id === detail.id) ?? detail : null;

  if (activeDetail) {
    return (
      <div className={styles.detailWrap}>
        <ListingDetail
          listing={activeDetail}
          sourceLabelFor={(s) => s}
          backLabel="Back to saved"
          onBack={() => { setDetail(null); setCompareOpen(false); }}
          onOpenCompare={() => setCompareOpen(true)}
        />
        {compareOpen && (
          <ListingComparison
            listing={activeDetail}
            sourceLabelFor={(s) => s}
            onClose={() => setCompareOpen(false)}
          />
        )}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>Saved items</h1>
          <p className={styles.sub}>Everything you've hearted, in one place.</p>
        </header>
        <div className={styles.empty}>
          <Icon name="bookmark" size={32} />
          <p>No saved listings yet. Tap the heart on a listing to save it.</p>
          {onNavigate && (
            <button type="button" className={styles.cta} onClick={() => onNavigate('/')}>
              Browse listings
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Saved items</h1>
          <p className={styles.sub}>
            {items.length} {items.length === 1 ? 'listing' : 'listings'} saved for later.
            {latestCheck && <> · Prices checked {timeAgo(latestCheck)}</>}
          </p>
        </div>
      </header>
      <div className={styles.grid}>
        {items.map((l) => {
          const saved = byId.get(l.id);
          return (
            <ListingCard
              key={l.id}
              listing={l}
              view="grid"
              sourceLabel={l.source}
              sourceMode="live"
              imageSearchTemplate={imageSearchTemplate}
              onAiSimilar={onAiSimilar}
              onOpenDetails={(listing) => setDetail(listing)}
              watch={saved ? {
                savedPrice: saved.price,
                lastPrice: saved.lastPrice,
                lastCurrency: saved.lastCurrency,
                lastCheckedAt: saved.lastCheckedAt,
              } : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}
