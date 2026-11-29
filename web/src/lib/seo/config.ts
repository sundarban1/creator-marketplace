// Canonical production origin — every absolute URL built for SEO tags
// (canonical, og:url, schema @id/url fields, sitemap) is derived from this
// so a domain change is a one-line edit instead of a grep-and-replace.
export const SITE_URL = 'https://kolab.com.np';
export const SITE_NAME = 'Kolab';

// 1200×630 social card (rendered by scripts/generate-og-image.mjs) — the
// size WhatsApp/Facebook/X previews expect. Pages with their own image
// (creator avatars, event covers) pass `image` to <SEO> instead.
export const DEFAULT_OG_IMAGE = `${SITE_URL}/og-image.png`;

export function absoluteUrl(path: string): string {
  return `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}
