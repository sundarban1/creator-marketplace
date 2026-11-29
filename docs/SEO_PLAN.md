# Kolab SEO Plan — Audit, Keyword Map, Phases

Updated: 2026-11-28. Supersedes the open items in `docs/SEO_AUDIT.md` (2026-09-14), most of
which have since shipped. Scope: `web/` (kolab.com.np) public pages only — no authenticated
app, admin, payment or chat code is touched by any phase below.

## 1. Audit — what exists (verified against code and the live site)

| Area | State |
|---|---|
| Framework | Vite + React 19 SPA, Express `server.mjs` in Docker on Render. No SSR framework. |
| Rendering | `scripts/prerender.mjs` snapshots every public route with Playwright at build time → real HTML for crawlers. Verified: live homepage ships title, description, canonical, robots, JSON-LD in the raw HTML. |
| Metadata | Shared `src/lib/seo/SEO.tsx` (title, description, canonical, robots, OG, Twitter, JSON-LD) used on all public pages. |
| Sitemap | Generated at build (`scripts/generate-sitemap.mjs`) from `STATIC_ROUTES` + live API entities. |
| robots.txt | Blocks admin, auth, `/creator/*`, `/business/*`, and the auth-gated bare `/creators`, `/businesses`, `/events` lists. |
| Status codes | Real 404 for unknown URLs; prerendered pages 200; https + www → 301 to `https://kolab.com.np` in one hop. |
| Landing pages | 44 static SEO pages already live: `/brands`, `/content-creators`, `/creator-marketplace-nepal`, `/influencer-marketing-nepal`, `/brand-collaboration-nepal`, `/paid-collaborations-nepal`, `/ugc-creators-nepal`, `/influencers`, `/find-campaigns`, 4 platform pages, 14 industry pages, 9 city pages, 2 hubs, `/about`, `/trust-and-safety`, legal, support. |
| Profiles | `/creators/:handle`, `/businesses/:id`, `/events/:id`, `/community/events/:slug` public with entity JSON-LD. Backend already hides private / suspended / deactivated / un-onboarded accounts. |
| Analytics | GA4 `G-R74M17YZQ6` hard-coded in `index.html`; **no custom events** anywhere. |
| AI search | `public/llms.txt` exists. |
| Blog | Does not exist. |

### Issues found

| # | Issue | Severity | Status |
|---|---|---|---|
| 1 | Missing/private profile, business, event and community-event URLs rendered "not found" with HTTP 200 and **no noindex** → soft-404s in Search Console | High | **Fixed** |
| 2 | Public API clamps `limit` to 20, so the build asked for 60 creators but got 20 — only 20 of 306 public creators were in the sitemap / prerendered | High | **Fixed** (paged fetch → 59) |
| 3 | No thin-profile gate: any public creator was `index, follow` even with no bio | Medium | **Fixed** (`isCreatorIndexable`) |
| 4 | Creator titles were just the name ("Hardik Neupane \| Kolab"); description was the bio cut mid-word | Medium | **Fixed** |
| 5 | Homepage title / description / H1 don't target "content creators in Nepal"; H1 text read "startshere." to raw-text crawlers | Medium | Word-joining **fixed**. Title/H1 copy change was tried and **reverted at owner's request (2026-11-28)** — current brand headline kept |
| 6 | Organization schema lacked legal name / @id linking | Low | **Fixed** |
| 7 | `ourkolab.com` → `www.ourkolab.com` → `kolab.com.np` is a 2-hop chain (first hop happens at DNS/Render, before `server.mjs`) | Low | Manual — see §6 |
| 8 | City/industry pages are copy-only — no live creator listings, so they're closer to "doorway" pages than discovery pages | Medium | **Fixed** (Phase 3) — `FeaturedCreators` |
| 9 | `/creators` directory requires sign-in, so there is no crawlable directory linking profiles together | Medium | **Kept gated** (owner) — Phase 3 pages link profiles instead |
| 10 | Square 1024×1024 OG image crops badly in WhatsApp/Facebook previews | Low | **Fixed** — `public/og-image.png` 1200×630 (`scripts/generate-og-image.mjs`) |
| 14 | Itahari (37 public creators, 2nd after Kathmandu) had no city page | Medium | **Fixed** — `/influencers-itahari` |
| 15 | `/community-guidelines` (published) missing from sitemap/prerender | Low | **Fixed**; still not linked from the footer (design call) |
| 16 | Business profiles: empty-string descriptions produced empty meta; same-named businesses had identical titles | Low | **Fixed** — `Name – City, Nepal \| Kolab` |
| 11 | No GA4 conversion events | Medium | **Fixed** (Phase 5) |
| 12 | No blog | Medium | On hold (owner) |
| 13 | Business/event URLs use slug-or-id; businesses without a slug get opaque ids | Low | Backlog |

## 2. URL decision — keep existing URLs, don't add the spec's duplicates

The requirements suggest new URLs (`/businesses`, `/for-creators`, `/creators/instagram`,
`/creators/kathmandu`, `/content-creators-nepal`, …). Existing, already-indexed pages serve the
same intent, and the spec itself says to optimise existing pages instead of duplicating them.
Moving them would also reset whatever ranking they have. Specific conflicts:

- `/creators/<word>` is already the creator profile route — `/creators/kathmandu` would
  collide with a creator whose username is `kathmandu`.
- `/businesses` is the signed-in business directory.

| Spec URL | Served by (existing) |
|---|---|
| `/businesses`, `/hire-content-creators` | `/brands` |
| `/for-creators`, `/creator-opportunities` | `/content-creators`, `/find-campaigns` |
| `/content-creators-nepal` | `/content-creators` + `/creator-marketplace-nepal` |
| `/influencers-nepal` | `/influencers` |
| `/influencer-marketing-nepal` | same |
| `/brand-collaboration` | `/brand-collaboration-nepal` |
| `/paid-collaborations` | `/paid-collaborations-nepal` |
| `/ugc-creators-nepal` | same |
| `/creators/instagram` etc. | `/instagram-creators`, `/tiktok-creators`, `/youtube-creators`, `/facebook-creators` |
| `/creators/food` etc. | `/food-influencers-nepal` and 13 other industry pages |
| `/creators/kathmandu` etc. | `/influencers-kathmandu` and 8 other city pages (Itahari missing) |
| `/about`, `/blog` | `/about` exists; `/blog` is new (Phase 4) |

## 3. Keyword → page map

Search volumes are not included: none were measured. Pull real impressions from Search
Console (Performance → Queries) before re-prioritising.

| Page | Primary intent | Supporting phrases |
|---|---|---|
| `/` | Content creators in Nepal | influencers in Nepal, Nepali content creators, creator collaboration platform Nepal |
| `/brands` | Hire content creators in Nepal | find influencers Nepal, influencer marketing platform Nepal, brand promotion Nepal |
| `/content-creators` | Brand deals for creators Nepal | content creator jobs Nepal, earn money as a content creator, become an influencer |
| `/find-campaigns` | Open campaigns for creators Nepal | influencer opportunities Nepal, content creation jobs |
| `/paid-collaborations-nepal` | Paid collaboration Nepal | paid brand partnerships Nepal |
| `/influencer-marketing-nepal` | Influencer marketing Nepal | influencer campaigns Nepal, social media marketing Nepal |
| `/brand-collaboration-nepal` | Brand collaboration Nepal | influencer collaboration Nepal |
| `/creator-marketplace-nepal` | Influencer / creator marketplace Nepal | content creator platform Nepal |
| `/influencers` | Social media influencers in Nepal | Nepal ko influencers, Nepali influencer haru |
| `/instagram-creators` | Instagram influencers in Nepal | Instagram promotion Nepal |
| `/tiktok-creators` | TikTok creators in Nepal | TikTok promotion Nepal, Nepali TikTok creators |
| `/ugc-creators-nepal` | UGC creators in Nepal | UGC marketing Nepal |
| `/influencers-<city>` (10 cities incl. Itahari) | Influencers / content creators in <city> | — |
| `/creators/:handle` | The creator's own name | "<name> content creator" |
| `/blog/*` (Phase 4) | Informational / Roman-Nepali queries | content creator kasari banne, how much do influencers earn in Nepal |

### Find-intent targeting (2026-11-29, metadata only — no visible UI changes)

| Search | Primary page | Search title |
|---|---|---|
| find influencers in Nepal | `/influencers` | Find Influencers in Nepal \| Nepali Influencers & Creators |
| find content creators in Nepal | `/creator-marketplace-nepal` | Find Content Creators in Nepal \| Creator Marketplace |
| hire content creators in Nepal | `/brands` | Hire Content Creators in Nepal \| Influencer Marketing |
| find influencers / content creators in <city> | `/influencers-<city>` (9) | Find Influencers & Content Creators in <City> |
| <niche> influencers in Nepal | `/<niche>-influencers-nepal` (14) | <Niche> Influencers in Nepal \| Find <Niche> Creators |
| find TikTok / Instagram / YouTube / Facebook creators in Nepal | platform pages | Find <Platform> Creators/Influencers in Nepal |

Plus an invisible `ItemList` JSON-LD of the exact creators listed on each FeaturedCreators page,
and llms.txt wording aligned to the same phrases. Homepage title/H1 intentionally untouched
(owner). Each phrase has one primary page to avoid pages competing with each other.

## 4. Indexing rules (as implemented)

- **Index:** homepage, all static SEO pages, community events, public creator profiles that
  pass `isCreatorIndexable` (bio ≥ 40 chars AND ≥1 category or social account), public
  business profiles, active events.
- **noindex, follow:** thin creator profiles, any not-found / private entity URL, creator
  search results (`/creators/search`).
- **Disallowed + auth-gated:** `/admin`, `/login`, `/signup`, `/verify`, `/forgot-password`,
  `/creator/*`, `/business/*` (wallet, chat, applications, deliverables all live here).
  robots.txt is not the protection — auth and the backend's `showPublicProfile` / `isActive`
  checks are.
- The rule lives in `web/src/lib/seo/indexability.ts`, mirrored in
  `web/scripts/lib/fetchEntities.mjs` (sitemap/prerender) — keep them in sync.

## 5. Next phases

**Phase 2 — DONE 2026-11-28 (metadata only, no visible copy/layout changes).** `/brands`,
`/content-creators` titles+descriptions set to the spec's wording; `/about` got its own search
title/description + AboutPage/Organization schema (visible heading unchanged); Itahari page;
OG image; community guidelines indexed; business title/description fixes. Build check: 130
indexable prerendered pages, all with canonical, zero duplicate titles or descriptions.

**Phase 3 — DONE 2026-11-28.**
- `web/src/pages/landing/content/FeaturedCreators.tsx`: "<X> creators on Kolab" section with up
  to 6 real public profiles (indexable + username, photo first) on all 9 city pages, 13 industry
  pages, the 4 platform pages and `/influencers`; "See more creators" → `/creators/search?q=…`.
  Hidden when <3 match (today: Gaming — no matching category; Instagram/Facebook — 0 connected
  accounts; YouTube — 1). Lights up automatically as data grows.
- Page → filter mapping: `web/src/lib/seo/creatorFilters.ts` (industry slug → live creator
  categories; city slug → location).
- Creator profiles link back: location → city page, category pills → industry page;
  breadcrumb JSON-LD now Home › Influencers in <City> › Name.
- Prerender follows every `/creators/<handle>` link on the pages it snapshots, and the sitemap is
  built from the prerendered, non-noindex profiles → sitemap == profiles with real HTML.
  Result: 106 creator profiles (was 20 live), 177 sitemap URLs, prerender ≈185s (was ≈136s).
- **Indexing decision:** city/industry/platform pages stay indexed regardless of creator count —
  each carries substantial unique editorial copy, and `/instagram-creators` targets a primary
  keyword. Only the listing section is gated.
- **Decided 2026-11-28:** `/creators` directory stays sign-in only (owner's call). Public discovery
  goes through the city/industry/platform pages + public profiles + `/creators/search` instead.

**Phase 4 — blog. ON HOLD (owner, 2026-11-28):** no blog for now. When revisited: `/blog` +
`/blog/:slug`, Article + Breadcrumb JSON-LD, prerendered, in the sitemap; choose admin-managed
(DB + existing Tiptap editor) vs Markdown-in-repo; drafts only, no invented stats.

**Phase 5 — DONE 2026-11-29.** `web/src/lib/analytics.ts` replaces the hard-coded gtag snippet
in `index.html`. GA id from `VITE_GA_ID` (`.env.production`); loads only on `kolab.com.np`, never
in the prerender browser, never on `/admin`, `/impersonate`, `/oauth/*`, `/auth/*`,
`/payment-result`. Typed `track()` only accepts coarse enums — no names, emails, phones, ids,
handles, titles or amounts.

| Event | Fired from | Params | Mark as key event |
|---|---|---|---|
| `sign_up_start` | `AppAuthContext` — register() OK (OTP sent); social sign-in needing role | role?, method | – |
| `sign_up` | `AppAuthContext` — signup OTP verified; social sign-in with `isNewUser` | role, method | ✅ |
| `onboarding_complete` | `CreatorOnboarding` / `BusinessOnboarding` after `completeOnboarding()` | role | ✅ |
| `campaign_create_start` | `CreateEventPage` mount; guided flow's first draft (`createGuidedDraft`) | – | – |
| `campaign_draft_saved` | `createCampaign` with status DRAFT | campaign_type | – |
| `campaign_publish` | `createCampaign` status ACTIVE; `publishGuidedDraft` | campaign_type | ✅ |
| `page_type_view` | `components/AnalyticsPageTypes.tsx` on route change | page_type (creator_profile, creator_search, creator_directory, city, industry, platform, business_landing, creator_landing) | – |

Page views (incl. in-app navigations) stay on GA4 enhanced measurement — verified ON; a manual
page_view was tried and removed because it double-counted. "Organic landing page visit" needs no
event: GA → Reports → Landing page, filter Session default channel group = Organic Search.

Verified by driving the built site as `https://kolab.com.np` in Playwright with every GA hit
intercepted and blocked: events + params as above; no GA on /admin; nothing PII in params.
Sign-up/campaign events were NOT exercised end-to-end (would create real accounts/campaigns) —
check them in GA DebugView after deploy.

## 6. Manual actions (cannot be done from code)

0. **GA4 setup:** Admin → Events → mark `sign_up`, `onboarding_complete`, `campaign_publish` as key
   events; Admin → Custom definitions → add event-scoped dimensions `page_type`, `role`, `method`,
   `campaign_type`. Note: the Google tag `G-R74M17YZQ6` also forwards every hit to
   `G-G641B16VGY` and `G-S3NR0HXCJH` (Google tag → destinations) — confirm those are wanted.

1. **Search Console:** after deploy, resubmit `https://kolab.com.np/sitemap.xml`, then use URL
   Inspection on `/` and two creator profiles to confirm Google sees the new title.
2. **Redirect chain:** point `ourkolab.com` (apex) straight at `https://kolab.com.np` in the
   DNS/Render dashboard so it no longer goes via `www.ourkolab.com`.
3. **Lighthouse / Core Web Vitals:** run PageSpeed Insights on the live URLs after deploy; field
   data comes from Search Console → Core Web Vitals.
4. **Backlinks:** manual outreach only (Nepali startup directories, tech/business press, event
   partners, creator communities). No paid link schemes.
