// Maps each SEO landing page to the real public-creator filter that backs its
// "Creators in X" section (FeaturedCreators), and back again — creator
// profiles link their city / categories to these pages.
//
// Category names are the live creator categories from
// /api/public/creators/filter-options (industries a creator works with).
// A page with no honest match (gaming) is simply left out → no section.

export interface CreatorFilter {
  location?: string;
  categories?: string[];
  platforms?: string[];
}

export const INDUSTRY_FILTERS: Record<string, string[]> = {
  'food-influencers-nepal': ['Food & Beverage Brands', 'Restaurants', 'Cafés'],
  'travel-influencers-nepal': ['Travel & Tourism', 'Trekking & Adventure', 'Hotels', 'Resorts'],
  'fashion-influencers-nepal': ['Fashion & Clothing', 'Footwear', 'Jewellery & Accessories'],
  'beauty-influencers-nepal': ['Beauty & Cosmetics', 'Skincare & Personal Care'],
  'fitness-influencers-nepal': ['Fitness & Wellness', 'Sports & Recreation'],
  'tech-influencers-nepal': ['Technology & Software', 'Electronics & Mobile', 'Internet & Telecom'],
  'finance-influencers-nepal': ['Banking & FinTech'],
  'education-influencers-nepal': ['Education & Training'],
  'automobile-influencers-nepal': ['Automotive'],
  'hotel-influencers-nepal': ['Hotels', 'Resorts'],
  'restaurant-influencers-nepal': ['Restaurants', 'Cafés'],
  'healthcare-influencers-nepal': ['Healthcare & Medical'],
  'real-estate-influencers-nepal': ['Real Estate & Property'],
};

export const CITY_FILTERS: Record<string, string> = {
  'influencers-kathmandu': 'Kathmandu',
  'influencers-pokhara': 'Pokhara',
  'influencers-lalitpur': 'Lalitpur',
  'influencers-bhaktapur': 'Bhaktapur',
  'influencers-chitwan': 'Chitwan',
  'influencers-butwal': 'Butwal',
  'influencers-biratnagar': 'Biratnagar',
  'influencers-dharan': 'Dharan',
  'influencers-itahari': 'Itahari',
};

/** Filter for a niche page slug, or null when the page has no real match. */
export function filterForNicheSlug(slug: string): CreatorFilter | null {
  if (CITY_FILTERS[slug]) return { location: CITY_FILTERS[slug] };
  if (INDUSTRY_FILTERS[slug]) return { categories: INDUSTRY_FILTERS[slug] };
  return null;
}

/** City page path for a free-text location ("Itahari, Koshi, Nepal" → "/influencers-itahari"). */
export function cityPagePath(location?: string | null): string | null {
  const loc = (location ?? '').toLowerCase();
  for (const [slug, city] of Object.entries(CITY_FILTERS)) {
    if (loc.includes(city.toLowerCase())) return `/${slug}`;
  }
  return null;
}

/** Industry page path for a creator category name — first matching page wins. */
export function industryPagePath(category: string): string | null {
  for (const [slug, cats] of Object.entries(INDUSTRY_FILTERS)) {
    if (cats.includes(category)) return `/${slug}`;
  }
  return null;
}
