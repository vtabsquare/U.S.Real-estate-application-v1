import { useCallback, useEffect, useState } from "react";
import {
  addWishlistApi,
  fetchMarketplaceProperties,
  fetchWishlistApi,
  removeWishlistApi,
  syncWishlistApi,
} from "./api";

const WISHLIST_STORAGE_PREFIX = "veritas_wishlist_properties";
const WISHLIST_EVENT = "veritas:wishlist-changed";

export interface WishlistItem {
  id: string;
  title: string;
  city: string;
  state: string;
  priceCents: number;
  imageUrl?: string | null;
}

function storageKeyForAccount(accountId?: string | null): string {
  return `${WISHLIST_STORAGE_PREFIX}:${accountId || "guest"}`;
}

function readWishlist(accountId?: string | null): WishlistItem[] {
  try {
    const raw = localStorage.getItem(storageKeyForAccount(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WishlistItem[]) : [];
  } catch {
    return [];
  }
}

function writeWishlist(accountId: string | null | undefined, items: WishlistItem[]) {
  try {
    localStorage.setItem(storageKeyForAccount(accountId), JSON.stringify(items));
    window.dispatchEvent(new Event(WISHLIST_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function useWishlist(accountId?: string | null, token?: string | null) {
  const [items, setItems] = useState<WishlistItem[]>(() => readWishlist(accountId));

  useEffect(() => {
    let cancelled = false;
    const current = readWishlist(accountId);
    setItems(current);
    if (token && accountId) {
      const req =
        current.length > 0
          ? syncWishlistApi(
              token,
              current.map((entry) => entry.id)
            )
          : fetchWishlistApi(token);
      void req
        .then(async (serverIds) => {
          if (cancelled || !Array.isArray(serverIds) || serverIds.length === 0) {
            return;
          }
          const existingById = new Map(current.map((item) => [item.id, item]));
          const missingIds = serverIds.filter((id) => !existingById.has(id));
          if (missingIds.length === 0) {
            return;
          }
          const listings = await fetchMarketplaceProperties();
          if (cancelled) return;
          const byId = new Map(listings.map((p) => [p.id, p]));
          const hydratedMissing: WishlistItem[] = missingIds
            .map((id) => byId.get(id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
            .map((p) => ({
              id: p.id,
              title: p.title,
              city: p.city,
              state: p.state,
              priceCents: p.asking_price_cents,
              imageUrl: p.media?.find((m) => m.is_primary)?.url ?? p.media?.[0]?.url ?? null,
            }));
          if (hydratedMissing.length > 0) {
            const merged = [...current, ...hydratedMissing];
            writeWishlist(accountId, merged);
            setItems(merged);
          }
        })
        .catch(() => {
          // ignore offline/test sync errors
        });
    }
    const sync = () => setItems(readWishlist(accountId));
    window.addEventListener(WISHLIST_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      cancelled = true;
      window.removeEventListener(WISHLIST_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [accountId, token]);

  const isWishlisted = useCallback(
    (id: string) => items.some((item) => item.id === id),
    [items]
  );

  const toggleWishlist = useCallback(
    (item: WishlistItem) => {
      const current = readWishlist(accountId);
      const exists = current.some((entry) => entry.id === item.id);
      const next = exists
        ? current.filter((entry) => entry.id !== item.id)
        : [item, ...current];
      writeWishlist(accountId, next);
      setItems(next);
      if (token) {
        const req = exists ? removeWishlistApi(token, item.id) : addWishlistApi(token, item.id);
        void req.catch(() => {
          // ignore offline/test sync errors
        });
      }
    },
    [accountId, token]
  );

  const removeFromWishlist = useCallback(
    (id: string) => {
      const next = readWishlist(accountId).filter((entry) => entry.id !== id);
      writeWishlist(accountId, next);
      setItems(next);
      if (token) {
        void removeWishlistApi(token, id).catch(() => {
          // ignore offline/test sync errors
        });
      }
    },
    [accountId, token]
  );

  return { items, isWishlisted, toggleWishlist, removeFromWishlist };
}
