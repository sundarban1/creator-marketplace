import { absoluteUrl, SITE_NAME, SITE_URL } from './config';

// schema.org JSON-LD builders. Each returns a plain object meant to be passed
// to <SEO jsonLd={...} /> — kept as small factory functions (not a class/
// registry) since every page needs a different combination of these.

export function organizationSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: SITE_NAME,
    legalName: 'Kolab Technologies Pvt. Ltd.',
    url: SITE_URL,
    logo: `${SITE_URL}/logo.png`,
    email: 'info@kolab.com.np',
    slogan: 'Create. Connect. Collaborate.',
    description: "Nepal's creator collaboration platform connecting businesses with content creators and influencers for brand collaborations and paid campaigns.",
    areaServed: {
      '@type': 'Country',
      name: 'Nepal',
    },
    // Static mirror of the admin-managed social links (useSiteInfo) —
    // schema is prerendered, so it can't wait on the async siteInfo fetch.
    // Keep in sync when a profile is added/changed in the dashboard.
    sameAs: [
      'https://www.facebook.com/kolabnepal/',
      'https://www.instagram.com/kolab_nepal',
      'https://www.tiktok.com/@kolab_nepal',
    ],
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      telephone: '+977-9852065104',
      email: 'info@kolab.com.np',
      areaServed: 'NP',
      availableLanguage: ['English', 'Nepali'],
    },
  };
}

export function websiteSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: SITE_NAME,
    url: SITE_URL,
    publisher: { '@id': `${SITE_URL}/#organization` },
    // Nepali is a client-side localStorage toggle on the same URL, not a
    // separate crawlable page — claiming ['en', 'ne'] here overclaims to
    // crawlers. Revisit once real hreflang/URL-prefixed Nepali pages exist.
    inLanguage: 'en',
  };
}

export function webPageSchema(opts: { path: string; title: string; description: string }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: opts.title,
    description: opts.description,
    url: absoluteUrl(opts.path),
    isPartOf: {
      '@type': 'WebSite',
      name: SITE_NAME,
      url: SITE_URL,
    },
  };
}

export function faqSchema(items: { question: string; answer: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

export function breadcrumbSchema(items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}
