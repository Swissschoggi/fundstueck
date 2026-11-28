import { useState } from 'react';
import type { NormalizedListing } from '../lib/types';
import { useFavorites } from '../contexts/FavoritesContext';
import { ListingCard } from './ListingCard';
import { ListingDetail } from './ListingDetail';
import { ListingComparison } from './ListingComparison';
import { Icon } from './Icon';
import styles from './SavedPage.module.css';

export function SavedPage({ imageSearchTemplate, onAiSimilar }: { imageSearchTemplate?: string | null; onAiSimilar?: (listing: NormalizedListing) => void }) {
  const { favorites } = useFavorites();
  const [detail, setDetail] = useState<NormalizedListing | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);

  const items: NormalizedListing[] = favorites.map((r) => ({
    id: r.id,
    source: r.source ?? 'unknown',
    sourceListingId: r.id,
    title: r.title ?? '',
    description: '',
    price: r.price,
    currency: r.currency ?? 'CHF',
    location: null,
    imageUrl: r.imageUrl,
    listingUrl: r.listingUrl ?? '#',
    publishedAt: null,
    fetchedAt: r.savedAt,
  }));

  // Keep an open detail page in sync with the saved list (e.g. if the item
  // gets unsaved from inside the detail page's own Save button).
  const activeDetail = detail ? items.find((l) => l.id === detail.id) ?? detail : null;

  if (activeDetail) {
    return (
      <div className={styles.detailWrap}>
        <ListingDetail
          listing={activeDetail}
          sourceLabelFor={(s) => s}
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
      <div className={styles.empty}>
        <Icon name="bookmark" size={32} />
        <p>No saved listings yet. Tap the heart on a listing to save it.</p>
      </div>
    );
  }
  return (
    <div className={styles.grid}>
      {items.map((l) => (
        <ListingCard
          key={l.id}
          listing={l}
          view="grid"
          sourceLabel={l.source}
          sourceMode="live"
          imageSearchTemplate={imageSearchTemplate}
          onAiSimilar={onAiSimilar}
          onOpenDetails={(listing) => setDetail(listing)}
        />
      ))}
    </div>
  );
}
