import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchFavorites, saveFavorite, deleteFavorite } from '../lib/api';
import { getDeviceId } from '../lib/device';
import { useAuth } from './AuthContext';
import type { StoredFavorite } from '../lib/api';

type SavableListing = {
  id: string;
  source: string;
  title: string;
  price: number | null;
  currency: string;
  listingUrl: string;
  imageUrl: string | null;
};

interface FavoritesContextValue {
  deviceId: string;
  favorites: StoredFavorite[];
  savedIds: Set<string>;
  isSaved: (id: string) => boolean;
  isPending: (id: string) => boolean;
  toggle: (listing: SavableListing) => Promise<void>;
  refresh: () => Promise<void>;
}

const FavoritesContext = createContext<FavoritesContextValue | undefined>(undefined);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [deviceId] = useState(getDeviceId);
  const { user, loading: authLoading } = useAuth();
  const [favorites, setFavorites] = useState<StoredFavorite[]>([]);
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  // A ref mirrors state so rapid double-taps see the in-flight request before
  // React has re-rendered, preventing duplicate save/delete calls.
  const pendingRef = useRef<Set<string>>(new Set());
  const favoritesRef = useRef<StoredFavorite[]>([]);
  favoritesRef.current = favorites;

  const savedIds = new Set(favorites.map((f) => f.id));

  const refresh = useCallback(async () => {
    try {
      const favs = await fetchFavorites(deviceId);
      setFavorites(favs);
    } catch {
      // Keep the current list on a transient network error.
    }
  }, [deviceId]);

  // Reload whenever the signed-in account changes (login, logout, switch).
  // On sign-in the server has already merged this device's saved items into
  // the account, so this shows the combined list.
  useEffect(() => {
    if (authLoading) return;
    refresh();
  }, [deviceId, user?.id, authLoading, refresh]);

  const isSaved = (id: string) => savedIds.has(id);
  const isPending = (id: string) => pendingIds.has(id);

  const toggle = async (listing: SavableListing) => {
    if (pendingRef.current.has(listing.id)) return;

    const snapshot = favoritesRef.current;
    const wasSaved = snapshot.some((f) => f.id === listing.id);
    pendingRef.current.add(listing.id);
    setPendingIds(new Set(pendingRef.current));

    // Optimistic update so the heart responds immediately on slow networks.
    if (wasSaved) {
      setFavorites((prev) => prev.filter((f) => f.id !== listing.id));
    } else {
      const optimistic: StoredFavorite = {
        id: listing.id,
        source: listing.source,
        title: listing.title,
        price: listing.price,
        currency: listing.currency,
        listingUrl: listing.listingUrl,
        imageUrl: listing.imageUrl,
        savedAt: new Date().toISOString(),
      };
      setFavorites((prev) => [optimistic, ...prev.filter((f) => f.id !== listing.id)]);
    }

    try {
      if (wasSaved) {
        await deleteFavorite(deviceId, listing.id);
      } else {
        await saveFavorite(deviceId, {
          id: listing.id,
          source: listing.source,
          title: listing.title,
          price: listing.price,
          currency: listing.currency,
          listingUrl: listing.listingUrl,
          imageUrl: listing.imageUrl,
        });
      }
      window.dispatchEvent(new CustomEvent('fundstueck:favorite', { detail: wasSaved ? -1 : 1 }));
    } catch (err) {
      // Undo only this listing's optimistic change, then reconcile if possible.
      setFavorites((prev) => {
        if (!wasSaved) return prev.filter((f) => f.id !== listing.id);
        if (prev.some((f) => f.id === listing.id)) return prev;
        const original = snapshot.find((f) => f.id === listing.id);
        return original ? [original, ...prev] : prev;
      });
      void refresh();
      const message = err instanceof Error ? err.message : 'Could not update saved items.';
      window.dispatchEvent(new CustomEvent('fundstueck:favorite-error', { detail: message }));
    } finally {
      pendingRef.current.delete(listing.id);
      setPendingIds(new Set(pendingRef.current));
    }
  };

  return (
    <FavoritesContext.Provider value={{ deviceId, favorites, savedIds, isSaved, isPending, toggle, refresh }}>
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites() {
  const ctx = useContext(FavoritesContext);
  if (!ctx) throw new Error('useFavorites must be used within FavoritesProvider');
  return ctx;
}
