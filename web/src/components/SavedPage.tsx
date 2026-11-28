import { useState } from 'react';
import type { NormalizedListing } from '../lib/types';
import { useFavorites } from '../contexts/FavoritesContext';
import { ListingCard } from './ListingCard';
import { ListingDetail } from './ListingDetail';
import { Icon } from './Icon';
import styles from './SavedPage.module.css';

export function SavedPage({
  imageSearchTemplate,
  onAiSimilar,
  sourceLabelFor,
}: {
  imageSearchTemplate?: string | null;
  onAiSimilar?: (listing: NormalizedListing) => void;
  sourceLabelFor?: (source: string) => string;
}) {
  const { favorites } = useFavorites();
  const [detail, setDetail] = useState<NormalizedListing | null>(null);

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

  if (detail) {
    return (
      <div className={styles.detailWrap}>
        <ListingDetail
          listing={detail}
          sourceLabelFor={sourceLabelFor ?? ((s) => s)}
          backLabel="Back to saved"
          onBack={() => {
            setDetail(null);
            window.scrollTo(0, 0);
          }}
          onOpenCompare={() => {}}
        />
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
          sourceLabel={sourceLabelFor ? sourceLabelFor(l.source) : l.source}
          sourceMode="live"
          imageSearchTemplate={imageSearchTemplate}
          onAiSimilar={onAiSimilar}
          onOpenDetails={setDetail}
        />
      ))}
    </div>
  );
}
