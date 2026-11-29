// Shared by scripts/prerender.mjs (which needs a route list to snapshot) and
// scripts/generate-sitemap.mjs (which needs the same set of URLs to publish)
// — a single source of "what dynamic entities are public and indexable
// right now" so the two build steps can't drift out of sync with each other.
//
// Deliberately bounded, not "every creator/business/event that exists": a
// pure build-time snapshot doesn't scale the way it does for the ~40 static
// marketing pages once the marketplace has thousands of entities — see
// docs/SEO_AUDIT.md §5 step 2's "build-time batch vs on-demand cache" choice
// point. This takes the batch option, capped, as the production-safe first
// step; a genuinely complete solution (every public entity, always current)
// would move to on-request prerendering/ISR instead of a build-time crawl.
//
// Both callers now use this SAME limit (previously the sitemap asked for a
// wider 200 while prerender only snapshotted 60 — cheap to list more URLs,
// so it seemed like a free win). It isn't free: every sitemap URL beyond
// what prerender.mjs actually snapshots has no static HTML, so server.mjs
// falls back to the bare CSR shell for it. Googlebot's first pass is
// HTML-only, and for a low-authority/new domain it frequently never comes
// back to do the JS-rendering pass — those URLs sit as Search Console's
// "Discovered — currently not indexed" indefinitely instead of getting
// indexed. Advertising fewer URLs that are all actually renderable beats
// advertising more that mostly aren't.
export const DEFAULT_ENTITY_LIMIT = 60;

// MIRROR of isCreatorIndexable() in src/lib/seo/indexability.ts — keep in sync.
const MIN_INDEXABLE_BIO_LENGTH = 40;
function isCreatorIndexable(c) {
  const hasBio = (c.bio ?? '').trim().length >= MIN_INDEXABLE_BIO_LENGTH;
  const hasFocus = (c.categories?.length ?? 0) > 0 || (c.socialAccounts?.length ?? 0) > 0;
  return hasBio && hasFocus;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

// Walks /api/public/creators page by page until `limit` creators are
// collected or the list runs out. Returns the same `{ data: { creators } }`
// shape as a single call so the caller doesn't care.
async function fetchCreatorPages(apiOrigin, limit) {
  const creators = [];
  for (let page = 1; creators.length < limit && page <= 50; page++) {
    const res = await fetchJson(`${apiOrigin}/api/public/creators?limit=20&page=${page}&sort=followers`);
    const batch = res.data?.creators ?? [];
    creators.push(...batch);
    if (batch.length === 0 || creators.length >= (res.data?.total ?? 0)) break;
  }
  return { data: { creators: creators.slice(0, limit) } };
}

/**
 * @param {string} apiOrigin
 * @param {number} [limit]
 * @returns {Promise<{ creators: {path: string}[], businesses: {path: string}[], events: {path: string}[], communityEvents: {path: string}[] }>}
 */
export async function fetchIndexableEntities(apiOrigin, limit = DEFAULT_ENTITY_LIMIT) {
  const [creatorsRes, businessesRes, eventsRes] = await Promise.all([
    // Paged: the API clamps `limit` to 20 per request, so a single
    // `?limit=60` call silently returned only 20 creators.
    fetchCreatorPages(apiOrigin, limit),
    // No `sort` param falls back to the repo's default order (isVerified
    // desc, businessName asc) — deterministic, but not tied to which
    // businesses actually benefit most from being indexed. Explicit
    // `sort=newest` (same convention public.service.ts already uses for the
    // homepage preview) at least means the capped batch is the businesses
    // most likely to still need organic visibility, not an arbitrary slice.
    fetchJson(`${apiOrigin}/api/public/businesses?limit=${limit}&sort=newest`),
    // campaignType omitted — /api/public/events already defaults to
    // status=ACTIVE (see public.routes.ts), which covers both paid
    // campaigns and open events without a separate call for each.
    fetchJson(`${apiOrigin}/api/public/events?limit=${limit}`),
  ]);

  const creators = (creatorsRes.data?.creators ?? [])
    // A creator with neither a username nor a public-enough profile to have
    // one assigned isn't worth a dedicated indexable URL yet. Thin profiles
    // are dropped too — the page itself renders them noindex, so listing
    // them in the sitemap would only send Google mixed signals.
    .filter((c) => c.username && isCreatorIndexable(c))
    .map((c) => ({ path: `/creators/${encodeURIComponent(c.username)}` }));

  const businesses = (businessesRes.data?.businesses ?? [])
    .map((b) => ({ path: `/businesses/${encodeURIComponent(b.slug ?? b.id)}` }));

  const events = (Array.isArray(eventsRes.data) ? eventsRes.data : [])
    .map((e) => ({ path: `/events/${encodeURIComponent(e.slug ?? e.id)}` }));

  // Kolab community events (/community/events/:slug) — every published one,
  // upcoming and past. Fetched on its own and allowed to fail to [] so an API
  // without this endpoint never drops the creator/business/event routes above.
  const communityRes = await fetchJson(`${apiOrigin}/api/community-events`).catch(() => null);
  const communityEvents = [...(communityRes?.data?.upcoming ?? []), ...(communityRes?.data?.past ?? [])]
    .map((e) => ({ path: `/community/events/${encodeURIComponent(e.slug)}` }));

  return { creators, businesses, events, communityEvents };
}
