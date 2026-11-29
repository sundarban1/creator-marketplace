import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { track, type PageType } from '../lib/analytics';
import { CITY_FILTERS, INDUSTRY_FILTERS } from '../lib/seo/creatorFilters';

// Page views (including in-app navigations) come from GA4 enhanced
// measurement — verified ON 2026-11-29; don't add manual page_view events.
// Fires `page_type_view` for discovery and acquisition landing pages so GA
// reports can group them (creator profiles, city / industry / platform
// pages, business vs creator landing pages) without per-page code. Only the
// page TYPE is sent; GA's own page_view already carries the path.
// "Organic landing page visit" needs no event: in GA use the Landing page
// report filtered to Session default channel group = Organic Search.

const PLATFORM_PAGES = new Set(['/tiktok-creators', '/instagram-creators', '/youtube-creators', '/facebook-creators', '/ugc-creators-nepal']);
const BUSINESS_LANDING = new Set(['/brands', '/influencer-marketing-nepal', '/brand-collaboration-nepal', '/creator-marketplace-nepal']);
const CREATOR_LANDING = new Set(['/content-creators', '/find-campaigns', '/paid-collaborations-nepal']);

function pageTypeFor(pathname: string): PageType | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/creators/search') return 'creator_search';
  if (/^\/creators\/[^/]+$/.test(path)) return 'creator_profile';
  if (path === '/influencers' || path === '/cities-nepal' || path === '/industries-nepal') return 'creator_directory';
  const slug = path.slice(1);
  if (CITY_FILTERS[slug] || /^influencers-[a-z-]+$/.test(slug)) return 'city';
  if (INDUSTRY_FILTERS[slug] || /^[a-z-]+-influencers-nepal$/.test(slug)) return 'industry';
  if (PLATFORM_PAGES.has(path)) return 'platform';
  if (BUSINESS_LANDING.has(path)) return 'business_landing';
  if (CREATOR_LANDING.has(path)) return 'creator_landing';
  return null;
}

export function AnalyticsPageTypes() {
  const { pathname } = useLocation();
  useEffect(() => {
    const pageType = pageTypeFor(pathname);
    if (pageType) track('page_type_view', { page_type: pageType });
  }, [pathname]);
  return null;
}
