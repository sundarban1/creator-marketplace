// Which public creator profiles deserve to be indexed by search engines.
//
// The backend already hides private (showPublicProfile=false), suspended,
// deactivated and un-onboarded accounts — those 404 before this ever runs.
// This is the second, "is it worth a search result" gate: a profile that is
// public but essentially empty is a thin page, and a site full of thin pages
// drags down how Google rates the good ones. Such profiles still render
// normally for visitors; they're only marked noindex and left out of the
// sitemap.
//
// MIRRORED in scripts/lib/fetchEntities.mjs (plain Node, can't import TS) —
// keep the two in sync.
export const MIN_INDEXABLE_BIO_LENGTH = 40;

export interface IndexableCreatorFields {
  bio?: string | null;
  categories?: string[] | null;
  socialAccounts?: unknown[] | null;
}

// Rule: a real bio (the unique text that keeps the page from being a thin
// name-only stub) AND at least one category or connected social account (so
// the page is actually about a creator doing something).
export function isCreatorIndexable(c: IndexableCreatorFields): boolean {
  const hasBio = (c.bio ?? '').trim().length >= MIN_INDEXABLE_BIO_LENGTH;
  const hasFocus = (c.categories?.length ?? 0) > 0 || (c.socialAccounts?.length ?? 0) > 0;
  return hasBio && hasFocus;
}

/** First segment of a free-text location ("Kathmandu, Bagmati Province, Nepal" → "Kathmandu"). */
export function cityFromLocation(location?: string | null): string | null {
  const first = (location ?? '').split(',')[0]?.trim();
  if (!first || /^nepal$/i.test(first)) return null;
  return first;
}

/** Cut text to ≤max chars at a word boundary, adding an ellipsis when cut. */
export function truncateAtWord(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}
