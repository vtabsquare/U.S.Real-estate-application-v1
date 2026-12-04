import { ImageOff } from "lucide-react";
import type { PropertyMediaItem } from "../lib/api";

/** Return the primary (or first) uploaded media URL, or null when no media exists. */
export function resolvePrimaryMediaUrl(media?: PropertyMediaItem[] | null): string | null {
  if (!media || media.length === 0) return null;
  return media.find((m) => m.is_primary)?.url ?? media[0]?.url ?? null;
}

/** Render an uploaded property image or a neutral empty placeholder when none exists. */
export function PropertyImage({
  src,
  alt,
  className = "",
  emptyLabel = "No Photo",
}: {
  src: string | null;
  alt: string;
  className?: string;
  emptyLabel?: string;
}) {
  if (src) {
    return <img src={src} alt={alt} className={className} />;
  }
  return (
    <div
      className={`${className} property-image-empty`.trim()}
      role="img"
      aria-label={`${alt} — ${emptyLabel}`}
    >
      <ImageOff size={20} aria-hidden="true" />
      <span>{emptyLabel}</span>
    </div>
  );
}
