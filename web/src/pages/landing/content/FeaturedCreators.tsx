import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { api, type PublicCreatorLite } from '../../../lib/api';
import { isCreatorIndexable, cityFromLocation } from '../../../lib/seo/indexability';
import { absoluteUrl } from '../../../lib/seo/config';
import { useLandingLanguage } from '../context/LanguageContext';
import { fadeUp, stagger, VP } from '../lib/motion';
import type { CreatorFilter } from '../../../lib/seo/creatorFilters';

// "Creators in X" block for the SEO city / industry / platform pages: real
// public creator profiles from /api/public/creators, each linking to its
// /creators/:handle page. This is what turns those pages from copy-only
// into discovery pages, and gives every listed profile an internal link.
//
// Rules: only profiles that pass isCreatorIndexable (same gate as the
// sitemap) and have a username; profiles with a photo first; the whole
// section is omitted below MIN_TO_SHOW so a page never shows a thin list.
// Visual language is ContentPageLayout's own: the section heading matches
// ContentSection, and the cards reuse the "Explore more" card classes.
const MAX_SHOWN = 6;
const MIN_TO_SHOW = 3;

type Status = 'loading' | 'ready' | 'hidden';

function smallAvatar(url: string): string {
  // Cloudinary: ask for a 96px square instead of the full upload (f_auto
  // already serves WebP/AVIF where supported).
  return url.includes('res.cloudinary.com') && url.includes('/upload/')
    ? url.replace('/upload/', '/upload/c_fill,w_96,h_96,g_face/')
    : url;
}

function topPlatform(c: PublicCreatorLite) {
  return [...(c.socialAccounts ?? [])].sort((a, b) => b.followers - a.followers)[0];
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function FeaturedCreators({ filter, label, searchQuery }: {
  filter: CreatorFilter;
  /** Short niche label, e.g. "Itahari creators" — plugged into the heading. */
  label: string;
  /** Natural-language query for the "See more" link to /creators/search. */
  searchQuery: string;
}) {
  const { d } = useLandingLanguage();
  const [creators, setCreators] = useState<PublicCreatorLite[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const filterKey = JSON.stringify(filter);

  useEffect(() => {
    let cancelled = false;
    api.public
      .creatorsFiltered({ ...filter, limit: 20 })
      .then((res) => {
        if (cancelled) return;
        const eligible = (res.data?.creators ?? []).filter((c) => c.username && isCreatorIndexable(c));
        const withPhoto = eligible.filter((c) => c.avatarUrl);
        const picked = [...withPhoto, ...eligible.filter((c) => !c.avatarUrl)].slice(0, MAX_SHOWN);
        setCreators(picked);
        setStatus(picked.length >= MIN_TO_SHOW ? 'ready' : 'hidden');
      })
      .catch(() => {
        if (!cancelled) setStatus('hidden');
      });
    return () => {
      cancelled = true;
    };
    // filterKey is the stable serialisation of `filter`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  if (status === 'hidden') return null;

  return (
    <motion.section initial="hidden" whileInView="show" viewport={VP} variants={stagger()}>
      <motion.h2 variants={fadeUp} className="font-serif text-2xl font-medium text-ink sm:text-3xl dark:text-white">
        {d.contentPage.creatorsOnKolab.replace('{label}', label)}
      </motion.h2>
      <motion.p variants={fadeUp} className="mt-4 max-w-2xl text-[15px] leading-relaxed text-ink-soft dark:text-white">
        {d.contentPage.creatorsOnKolabSub}
      </motion.p>

      {status === 'loading' ? (
        // Same footprint as the loaded grid so nothing jumps; the prerenderer
        // waits for .animate-pulse to clear before snapshotting, so crawlers
        // get the real list, not this skeleton.
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-[88px] animate-pulse rounded-2xl border border-ink/10 bg-white dark:border-white/10 dark:bg-ink-elevated" />
          ))}
        </div>
      ) : (
        <>
        {/* Invisible ItemList of exactly the profiles shown below — tells search
            engines this page lists these creators (matches visible content). */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'ItemList',
              name: d.contentPage.creatorsOnKolab.replace('{label}', label),
              numberOfItems: creators.length,
              itemListElement: creators.map((c, i) => ({
                '@type': 'ListItem',
                position: i + 1,
                name: c.fullName ?? c.username,
                url: absoluteUrl(`/creators/${encodeURIComponent(c.username!)}`),
              })),
            }).replace(/</g, '\\u003c'),
          }}
        />
        <motion.ul variants={fadeUp} className="mt-5 grid gap-4 sm:grid-cols-2">
          {creators.map((c) => {
            const name = c.fullName ?? c.username ?? 'Creator';
            const city = cityFromLocation(c.location);
            const platform = topPlatform(c);
            const category = c.categories?.find((x) => x !== 'Other');
            const meta = [city, category].filter(Boolean).join(' · ');
            return (
              <li key={c.id}>
                <Link
                  to={`/creators/${encodeURIComponent(c.username!)}`}
                  className="group flex items-center gap-4 rounded-2xl border border-ink/10 bg-white p-5 transition-all duration-300 hover:border-violet/30 hover:shadow-[0_14px_28px_-14px_rgba(123,92,245,0.25)] dark:border-white/10 dark:bg-ink-elevated"
                >
                  {c.avatarUrl ? (
                    <img
                      src={smallAvatar(c.avatarUrl)}
                      alt={`${name}, content creator${city ? ` in ${city}` : ''}`}
                      width={48}
                      height={48}
                      loading="lazy"
                      decoding="async"
                      className="h-12 w-12 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-violet/10 font-semibold text-violet">
                      {name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-semibold text-ink group-hover:text-violet dark:text-white">
                      <span className="truncate">{name}</span>
                      <ArrowRight size={14} className="shrink-0 transition-transform group-hover:translate-x-0.5" />
                    </span>
                    {meta && <span className="mt-0.5 block truncate text-sm text-ink-soft dark:text-white">{meta}</span>}
                    {platform && platform.followers > 0 && (
                      <span className="mt-0.5 block text-xs text-ink-soft dark:text-white/70">
                        {compact.format(platform.followers)} {d.contentPage.followers} · {platform.platform === 'tiktok' ? 'TikTok' : platform.platform === 'youtube' ? 'YouTube' : platform.platform}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </motion.ul>
        </>
      )}

      <motion.div variants={fadeUp} className="mt-5">
        <Link
          to={`/creators/search?q=${encodeURIComponent(searchQuery)}`}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet hover:underline"
        >
          {d.contentPage.seeMoreCreators}
          <ArrowRight size={14} />
        </Link>
      </motion.div>
    </motion.section>
  );
}
