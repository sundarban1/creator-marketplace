import { Prisma } from '@prisma/client';
import prisma from '../../prisma';
import { expandSearchQuery, filterByTerms, substringSafeTerms } from '../../utils/searchTerms';

// Distinct values of the two scalar-array label columns, so search can map a
// query onto the labels it should match (see findMany). Cached because search
// runs on every keystroke-debounced request while the vocabulary only changes
// when someone onboards or edits their profile.
/** Profile-completeness signals used by the guest discovery listing. An empty
 *  avatarUrl is what a removed photo can leave behind, so it counts as unset;
 *  portfolio items hidden by moderation don't count. */
function completenessSignals() {
  return {
    photo: { avatarUrl: { not: null, notIn: [''] } },
    social: { socialAccounts: { some: {} } },
    portfolio: { portfolioItems: { some: { moderationHiddenAt: null } } },
  } satisfies Record<string, Prisma.CreatorProfileWhereInput>;
}

const LABEL_VOCABULARY_TTL_MS = 5 * 60_000;
let labelVocabulary: { loadedAt: number; categories: string[]; industries: string[] } | null = null;

async function creatorLabelVocabulary() {
  if (labelVocabulary && Date.now() - labelVocabulary.loadedAt < LABEL_VOCABULARY_TTL_MS) {
    return labelVocabulary;
  }
  const rows = await prisma.$queryRaw<{ kind: string; value: string }[]>`
    SELECT DISTINCT 'category' AS kind, unnest(categories) AS value FROM creator_profiles
    UNION
    SELECT DISTINCT 'industry' AS kind, unnest(industries) AS value FROM creator_profiles
  `;
  labelVocabulary = {
    loadedAt: Date.now(),
    categories: rows.filter((r) => r.kind === 'category').map((r) => r.value),
    industries: rows.filter((r) => r.kind === 'industry').map((r) => r.value),
  };
  return labelVocabulary;
}

/** `%term%` for ILIKE, with the user's own `%`, `_` and `\` matched literally
 *  (Prisma's `contains` escaped these too). */
function ilikeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * Ids of onboarded, active creators whose profile matches a search — see the
 * comment at the call site in buildListWhere. `literal` is the user's own
 * query (name/handle/location), `terms` the literal query plus its expansions
 * (bio, services and their category, portfolio).
 */
async function findCreatorIdsMatchingSearch(
  literal: string,
  terms: string[],
  categories: string[],
  industries: string[],
): Promise<string[]> {
  const lit = ilikeContains(literal);
  const pats = [...new Set(terms.map(ilikeContains))];
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT cp.id
    FROM creator_profiles cp
    JOIN users u ON u.id = cp."userId"
    WHERE u."isOnboarded" = true AND u."isActive" = true
      AND (
        cp."fullName" ILIKE ${lit}
        OR cp.username ILIKE ${lit}
        OR cp.location ILIKE ${lit}
        OR cp.city ILIKE ${lit}
        OR cp.district ILIKE ${lit}
        OR cp.province ILIKE ${lit}
        OR cp.area ILIKE ${lit}
        OR cp.bio ILIKE ANY(${pats}::text[])
        OR cp.categories && ${categories}::text[]
        OR cp.industries && ${industries}::text[]
        OR EXISTS (
          SELECT 1 FROM services s
          JOIN categories c ON c.id = s."categoryId"
          WHERE s."creatorProfileId" = cp.id
            AND (s.name ILIKE ANY(${pats}::text[])
              OR s.description ILIKE ANY(${pats}::text[])
              OR c.name ILIKE ANY(${pats}::text[])
              OR c."group" ILIKE ANY(${pats}::text[]))
        )
        OR EXISTS (
          SELECT 1 FROM portfolio_items p
          WHERE p."creatorProfileId" = cp.id
            AND (p.title ILIKE ANY(${pats}::text[])
              OR p.description ILIKE ANY(${pats}::text[]))
        )
      )
  `;
  return rows.map((r) => r.id);
}

// ── Search relevance ranking ─────────────────────────────────────────────────
// "Newest first" is the wrong order the moment there's a query — a business
// searching a creator by name or by role wants the closest match at the top,
// not whoever signed up most recently among everyone the query happened to
// touch. When a search term is present, findMany loads a capped candidate pool
// (same scale tradeoff as the followers sort) and orders it by how well each
// row matches; recency only breaks ties.
const SEARCH_RANK_CAP = 300;

type ScorableCreator = {
  id: string;
  fullName: string | null;
  username: string | null;
  bio: string | null;
  location: string | null;
  city: string | null;
  district: string | null;
  province: string | null;
  area: string | null;
  categories: string[];
  industries: string[];
  isVerified: boolean;
  createdAt: Date;
  services: { name: string; category: { name: string; group: string | null } | null }[];
  portfolioItems: { title: string | null }[];
};

// `(?<![\p{L}\p{N}_])` is the JS spelling of Postgres's `\m` word-start anchor —
// the same one filterByTerms/matchesAny use, so ranking agrees with what the SQL
// WHERE already matched ("skin" hits "Skincare", not "sealskin").
function wordStartMatcher(terms: string[]): RegExp | null {
  const cleaned = terms
    .map((t) => t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter(Boolean);
  if (!cleaned.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${cleaned.join('|')})`, 'iu');
}

// Higher = a better match. Weights are ordered by how strong a hiring signal the
// field is: an exact name, or an exact role/category, is what a business is
// usually after; a bio or portfolio mention is a weak "might be relevant".
// Expanded (synonym) hits always score below the literal query, so a real
// "photographer" still outranks a "camera" → "photography" expansion. `verified`
// is a 1-point nudge — a tie-breaker, never enough to jump a genuine match.
function scoreCreatorMatch(c: ScorableCreator, q: ReturnType<typeof expandSearchQuery>): number {
  const query = q.original.trim().toLowerCase();
  const literal = wordStartMatcher(q.tokens.length ? q.tokens : [query].filter(Boolean));
  const related = wordStartMatcher(q.related);
  const test = (re: RegExp | null, ...vals: (string | null | undefined)[]) =>
    !!re && vals.some((v) => !!v && re.test(v));

  let score = 0;

  // Name — the strongest "I'm looking for this specific person" signal.
  const name = (c.fullName ?? '').toLowerCase();
  if (query && name === query) score += 120;
  else if (query && name.startsWith(query)) score += 70;
  else if (test(literal, c.fullName)) score += 45;
  if (test(literal, c.username)) score += 40;

  // Role / category / industry — the strongest "find me a <role>" signal.
  const labels = [...c.categories, ...c.industries];
  if (query && labels.some((l) => l.toLowerCase() === query)) score += 60;
  else if (test(literal, ...labels)) score += 38;
  else if (test(related, ...labels)) score += 20;

  // Services offered, plus each service's category name and umbrella group.
  const serviceText = c.services.flatMap((sv) => [sv.name, sv.category?.name, sv.category?.group ?? undefined]);
  if (test(literal, ...serviceText)) score += 16;
  else if (test(related, ...serviceText)) score += 8;

  // Location — literal only; expanding a place name is meaningless.
  if (test(literal, c.location, c.city, c.district, c.province, c.area)) score += 14;

  // Bio and portfolio — a passing mention, ranked last.
  if (test(literal, c.bio)) score += 8;
  else if (test(related, c.bio)) score += 4;
  if (test(literal, ...c.portfolioItems.map((p) => p.title))) score += 5;

  if (c.isVerified) score += 1;
  return score;
}

export type CreatorListFilters = {
  search?: string;
  categories?: string[];
  location?: string;
  platforms?: string[];
  priceMin?: number;
  priceMax?: number;
  excludeId?: string;
  /** Creator profiles hidden from this viewer (blocks — UGC safety). */
  excludeIds?: string[];
  hasAvatar?: boolean;
  /** Only creators who earn the verified badge — mirrors
   *  isCreatorFullyVerified (utils/verification.ts); keep the two in sync. */
  fullyVerified?: boolean;
  /** Only creators who left their public profile on — anonymous discovery. */
  publicOnly?: boolean;
  /** Mobile guest home / discover: only creators who completed most of their
   *  profile — at least two of photo / connected social / portfolio — with
   *  fully complete profiles ranked first (chronological browse). */
  completeFirst?: boolean;
  /** Audience-size range. Checked against an account on one of
   *  `followersPlatforms` when given ("TikTok creators with 10k+"), else
   *  against the creator's total across all connected accounts. */
  minFollowers?: number;
  maxFollowers?: number;
  followersPlatforms?: string[];
  /** Creators with a profile photo before those without (public guest
   *  search) — applied on top of whichever order the list otherwise uses. */
  avatarFirst?: boolean;
};

const hasAvatar = (c: { avatarUrl: string | null }) => (c.avatarUrl ? 1 : 0);

export class CreatorRepository {
  async findMany(filters: CreatorListFilters & {
    page: number;
    limit: number;
    sort?: 'newest' | 'oldest' | 'followers' | 'random';
  }) {
    const where = await this.buildListWhere(filters);
    const rankPlatforms = filters.followersPlatforms?.length ? new Set(filters.followersPlatforms) : null;
    const skip = (filters.page - 1) * filters.limit;

    const select = {
      id: true, username: true, fullName: true, bio: true, avatarUrl: true,
      providerType: true, teamSize: true, industries: true,
      location: true, categories: true, isVerified: true,
      citizenshipStatus: true, companyRegDocStatus: true,
      prefBudgetMin: true, prefBudgetMax: true,
      socialAccounts: { select: { platform: true, followers: true } },
      user: { select: { isEmailVerified: true, isPhoneVerified: true } },
    } satisfies Prisma.CreatorProfileSelect;

    if (filters.sort === 'random') {
      // A fresh random pick on every request (guest home "Discover creators"
      // rail). Shuffles matching ids in app code — capped like the followers
      // sort — then loads just the picked rows and keeps the shuffled order.
      // Not pageable by design: each call is a new sample.
      const RANDOM_POOL_CAP = 2000;
      const [ids, total] = await Promise.all([
        prisma.creatorProfile.findMany({ where, take: RANDOM_POOL_CAP, select: { id: true } }),
        prisma.creatorProfile.count({ where }),
      ]);
      const pool = ids.map((r) => r.id);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const picked = pool.slice(0, filters.limit);
      const rows = picked.length
        ? await prisma.creatorProfile.findMany({ where: { id: { in: picked } }, select })
        : [];
      const byId = new Map(rows.map((r) => [r.id, r]));
      return { creators: picked.map((id) => byId.get(id)).filter((r): r is (typeof rows)[number] => !!r), total };
    }

    if (filters.sort === 'followers') {
      // Total followers across a creator's social accounts isn't a column
      // Prisma can ORDER BY directly (it's an aggregate over a to-many
      // relation), so this ranks in application code instead of in SQL —
      // capped to a generous candidate pool rather than the true total, same
      // scale tradeoff as CreatorService.getRecommendedForCampaign's
      // findRecommended (fine at this platform's current size; would need a
      // raw SQL GROUP BY if the creator count grows enough to matter).
      const FOLLOWERS_SORT_CAP = 1000;
      const [candidates, total] = await Promise.all([
        prisma.creatorProfile.findMany({ where, take: FOLLOWERS_SORT_CAP, orderBy: { id: 'asc' }, select }),
        prisma.creatorProfile.count({ where }),
      ]);
      // With platforms named ("top TikTok creators"), rank by the audience on
      // those platforms, not the grand total.
      const ranked = candidates
        .map((c) => ({
          ...c,
          totalFollowers: c.socialAccounts
            .filter((a) => !rankPlatforms || rankPlatforms.has(a.platform))
            .reduce((sum, a) => sum + a.followers, 0),
        }))
        .sort(
          (a, b) =>
            (filters.avatarFirst ? hasAvatar(b) - hasAvatar(a) : 0) || b.totalFollowers - a.totalFollowers,
        );
      return { creators: ranked.slice(skip, skip + filters.limit), total };
    }

    // Relevance-ranked search. Only when a query is present and the caller
    // hasn't asked for an explicit chronological / followers order — those are
    // deliberate user choices and still win. The pool is loaded once (capped,
    // like the followers sort above) and ordered by scoreCreatorMatch; past
    // SEARCH_RANK_CAP results the tail is unreachable, which is the same
    // tradeoff already accepted for followers and fine for a search result set.
    if (filters.search && (!filters.sort || filters.sort === 'newest')) {
      const q = expandSearchQuery(filters.search);
      const searchSelect = {
        ...select,
        username: true, city: true, district: true, province: true, area: true, createdAt: true,
        services: { select: { name: true, category: { select: { name: true, group: true } } } },
        portfolioItems: { select: { title: true } },
      } satisfies Prisma.CreatorProfileSelect;

      const candidates = await prisma.creatorProfile.findMany({
        where,
        take: SEARCH_RANK_CAP,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: searchSelect,
      });
      // Under the cap the pool IS the full match set — no second query needed.
      const total =
        candidates.length < SEARCH_RANK_CAP ? candidates.length : await prisma.creatorProfile.count({ where });

      const ranked = candidates
        .map((c) => ({ c, score: scoreCreatorMatch(c, q) }))
        .sort(
          (a, b) =>
            (filters.avatarFirst ? hasAvatar(b.c) - hasAvatar(a.c) : 0) ||
            b.score - a.score ||
            b.c.createdAt.getTime() - a.c.createdAt.getTime() ||
            a.c.id.localeCompare(b.c.id),
        )
        .map((r) => r.c);

      return { creators: ranked.slice(skip, skip + filters.limit), total };
    }

    const orderBy: Prisma.CreatorProfileOrderByWithRelationInput[] = [
      { createdAt: filters.sort === 'oldest' ? 'asc' : 'desc' },
      { id: 'asc' },
    ];

    // Guest home / discover: the most complete profiles first — all three
    // completeness signals (photo, social, portfolio) before two-of-three. The
    // fewer-than-two tail was already excluded in buildListWhere. Paged across
    // the tiers by offset so the order stays deterministic page to page.
    if (filters.completeFirst) {
      const s = completenessSignals();
      const tiers: Prisma.CreatorProfileWhereInput[] = [
        { AND: [where, s.photo, s.social, s.portfolio] },
        { AND: [where, { NOT: { AND: [s.photo, s.social, s.portfolio] } }] },
      ];
      return this.findManySegmented(tiers, where, skip, filters.limit, orderBy, select);
    }

    if (filters.avatarFirst) {
      const { photo } = completenessSignals();
      const tiers: Prisma.CreatorProfileWhereInput[] = [
        { AND: [where, photo] },
        { AND: [where, { NOT: photo }] },
      ];
      return this.findManySegmented(tiers, where, skip, filters.limit, orderBy, select);
    }

    const [creators, total] = await Promise.all([
      prisma.creatorProfile.findMany({
        where,
        skip,
        take: filters.limit,
        // `id` is a tie-breaker, not a display order — createdAt alone isn't
        // unique (bulk-seeded rows can share a timestamp), and without a fully
        // deterministic sort, Postgres can return the same row on two
        // different pages (or skip one entirely) as the result set shifts
        // between paginated queries.
        orderBy,
        select,
      }),
      prisma.creatorProfile.count({ where }),
    ]);
    return { creators, total };
  }

  /** Distinct category/industry labels creators carry (cached, see creatorLabelVocabulary). */
  async labelVocabulary() {
    return creatorLabelVocabulary();
  }

  /** Distinct free-text locations of discoverable creators, with how many creators list each. */
  async findListedLocations(): Promise<{ location: string; count: number }[]> {
    const rows = await prisma.$queryRaw<{ location: string; count: bigint }[]>`
      SELECT cp.location, COUNT(*) AS count
      FROM creator_profiles cp
      JOIN users u ON u.id = cp."userId"
      WHERE cp.location IS NOT NULL AND cp.location <> ''
        AND cp."showPublicProfile" = true AND u."isOnboarded" = true AND u."isActive" = true
      GROUP BY cp.location
    `;
    return rows.map((r) => ({ location: r.location, count: Number(r.count) }));
  }

  /** Match count for a filter set, without loading rows — used to back "try a broader search" suggestions with real numbers. */
  async countMany(filters: CreatorListFilters): Promise<number> {
    return prisma.creatorProfile.count({ where: await this.buildListWhere(filters) });
  }

  private async buildListWhere(filters: CreatorListFilters): Promise<Prisma.CreatorProfileWhereInput> {
    const PRICE_MAX = 1000;
    // A creator who never finished onboarding has no fullName/categories/bio yet —
    // showing them in Explore Creators is just a blank/broken card, so they're
    // excluded here rather than filtered client-side (keeps pagination totals correct).
    // isActive covers both admin-suspended and self-deactivated accounts — either
    // way the account shouldn't be discoverable or hireable while it's down.
    const where: Prisma.CreatorProfileWhereInput = { user: { isOnboarded: true, isActive: true } };
    let searchIds: string[] | null = null;

    if (filters.search) {
      // Matching the name alone meant a search for "coffee" found nobody,
      // even though a barista, a café photographer and a food stylist are all
      // relevant. Same concept as the works/business searches: the query is
      // expanded into related terms (see expandSearchQuery) and matched across
      // everything that describes the person — their bio, the services they
      // list, those services' categories, and their portfolio — while the
      // name, handle and location stay on the literal query, where expansion
      // has no meaning.
      const q = expandSearchQuery(filters.search);
      // Expanded matching uses substringSafeTerms, dropping terms too short to
      // substring-match safely. The user's own query is always matched in full
      // alongside them.
      const related = substringSafeTerms(q);
      // `categories`/`industries` are scalar string arrays holding display
      // labels ("Skincare", "Events and Entertainment"), and Prisma can only
      // match those with hasSome's exact, case-sensitive equality — so a
      // search for "skin" or "event" found nobody, and even "Skincare" only
      // matched because of the casing. The raw-SQL repositories solve this
      // with `unnest(...) ~* '\m(term)'`; this path resolves the query
      // against the label vocabulary first and feeds the exact values that
      // matched back into hasSome, which comes to the same thing.
      const vocabulary = await creatorLabelVocabulary();
      const matchedCategories = filterByTerms(vocabulary.categories, q.all);
      const matchedIndustries = filterByTerms(vocabulary.industries, q.all);
      // Resolved to matching ids in one raw query rather than a Prisma OR.
      // Expressed in the query builder, every term × every described field
      // became its own ILIKE branch — and five of the seven fields per term
      // were correlated EXISTS subqueries on services/portfolio — so a topic
      // like "food" (16 expanded terms) produced ~126 branches and took 10s+
      // in prod. Here each column is checked once with `ILIKE ANY(patterns)`
      // and services/portfolio are each a single EXISTS. Same matching as
      // before: case-insensitive substring, literal query on name/handle/
      // location, literal + expanded terms on everything that describes them.
      searchIds = await findCreatorIdsMatchingSearch(
        filters.search,
        [filters.search, ...related],
        matchedCategories,
        matchedIndustries,
      );
    }
    if (filters.categories?.length) where.categories = { hasSome: filters.categories };
    if (filters.publicOnly) where.showPublicProfile = true;
    {
      const exclude = [...(filters.excludeIds ?? []), ...(filters.excludeId ? [filters.excludeId] : [])];
      if (exclude.length) where.id = { notIn: exclude };
    }
    // Landing-page showcase wants real faces, not initials placeholders —
    // '' is treated the same as unset since an empty string is what a
    // removed avatar can leave behind.
    if (filters.hasAvatar) where.avatarUrl = { not: null, notIn: [''] };

    if (filters.platforms?.length) {
      where.socialAccounts = { some: { platform: { in: filters.platforms } } };
    }

    const andConditions: Prisma.CreatorProfileWhereInput[] = [];
    if (searchIds) andConditions.push({ id: { in: searchIds } });
    // The free-text `location` is what most profiles actually carry today
    // ("Birgunj, Nepal"), but the structured columns are checked too so a
    // profile with only city/district set still matches. An AND entry rather
    // than where.OR, so it composes with the other AND filters.
    if (filters.location) {
      const place = { contains: filters.location, mode: 'insensitive' as const };
      andConditions.push({
        OR: [{ location: place }, { city: place }, { district: place }, { province: place }, { area: place }],
      });
    }
    if (filters.minFollowers != null || filters.maxFollowers != null) {
      const range = {
        ...(filters.minFollowers != null ? { gte: filters.minFollowers } : {}),
        ...(filters.maxFollowers != null ? { lte: filters.maxFollowers } : {}),
      };
      if (filters.followersPlatforms?.length) {
        andConditions.push({
          socialAccounts: { some: { platform: { in: filters.followersPlatforms }, followers: range } },
        });
      } else {
        // Total audience is an aggregate over the to-many relation, which the
        // Prisma where-builder can't express — resolve the matching ids in SQL.
        const rows = await prisma.$queryRaw<{ id: string }[]>`
          SELECT "creatorProfileId" AS id
          FROM social_accounts
          WHERE "creatorProfileId" IS NOT NULL
          GROUP BY "creatorProfileId"
          HAVING SUM(followers) >= ${filters.minFollowers ?? 0}
             AND SUM(followers) <= ${filters.maxFollowers ?? 2_000_000_000}
        `;
        andConditions.push({ id: { in: rows.map((r) => r.id) } });
      }
    }
    if (filters.fullyVerified) {
      where.user = { ...(where.user as Prisma.UserWhereInput), isEmailVerified: true, isPhoneVerified: true };
      andConditions.push({
        OR: [
          { providerType: 'AGENCY', companyRegDocStatus: 'APPROVED' },
          { providerType: null, citizenshipStatus: 'APPROVED' },
          { providerType: { not: 'AGENCY' }, citizenshipStatus: 'APPROVED' },
        ],
      });
    }
    if (filters.priceMin !== undefined && filters.priceMin > 0) {
      andConditions.push({ prefBudgetMax: { gte: filters.priceMin } });
    }
    if (filters.priceMax !== undefined && filters.priceMax < PRICE_MAX) {
      andConditions.push({ prefBudgetMin: { lte: filters.priceMax } });
    }
    if (filters.completeFirst) {
      const sig = completenessSignals();
      andConditions.push({
        OR: [
          { AND: [sig.photo, sig.social] },
          { AND: [sig.photo, sig.portfolio] },
          { AND: [sig.social, sig.portfolio] },
        ],
      });
    }
    if (andConditions.length) where.AND = andConditions;
    return where;
  }

  /** Pages through `segments` (disjoint, each a subset of `where`) in order, as
   *  if they were one list — offset `skip` spans the segment boundaries. */
  private async findManySegmented<S extends Prisma.CreatorProfileSelect>(
    segments: Prisma.CreatorProfileWhereInput[],
    where: Prisma.CreatorProfileWhereInput,
    skip: number,
    limit: number,
    orderBy: Prisma.CreatorProfileOrderByWithRelationInput[],
    select: S,
  ) {
    const [counts, total] = await Promise.all([
      Promise.all(segments.map((w) => prisma.creatorProfile.count({ where: w }))),
      prisma.creatorProfile.count({ where }),
    ]);
    const queries: Promise<Prisma.CreatorProfileGetPayload<{ select: S }>[]>[] = [];
    let offset = skip;
    let remaining = limit;
    for (let i = 0; i < segments.length && remaining > 0; i++) {
      if (offset >= counts[i]) { offset -= counts[i]; continue; }
      const take = Math.min(remaining, counts[i] - offset);
      queries.push(
        prisma.creatorProfile.findMany({ where: segments[i], skip: offset, take, orderBy, select }) as Promise<
          Prisma.CreatorProfileGetPayload<{ select: S }>[]
        >,
      );
      remaining -= take;
      offset = 0;
    }
    const creators = (await Promise.all(queries)).flat();
    return { creators, total };
  }

  /**
   * Candidate pool for "recommended creators" on a newly-published campaign —
   * category-matched, capped to a generous pool so the caller can rank by
   * distance (when the campaign has coordinates) before trimming to the final
   * on-screen count. Doesn't do the distance math itself since that needs the
   * campaign's lat/lng, which lives outside this repository.
   */
  async findRecommended(category: string) {
    return prisma.creatorProfile.findMany({
      where: { categories: { has: category }, user: { isOnboarded: true } },
      take: 50,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, userId: true, fullName: true, bio: true, avatarUrl: true,
        providerType: true, teamSize: true, industries: true,
        location: true, categories: true, isVerified: true,
        citizenshipStatus: true, companyRegDocStatus: true,
        locationLat: true, locationLng: true,
        // §79 — city/district, used to tier recommendations against the
        // admin-configured launch-priority city (see getRecommendedForCampaign).
        city: true, district: true,
        prefBudgetMin: true, prefBudgetMax: true,
        socialAccounts: { select: { platform: true, followers: true } },
        user: { select: { isEmailVerified: true, isPhoneVerified: true } },
      },
    });
  }

  // CreatorAnalytics has no Prisma relation to CreatorProfile (bare userId PK) —
  // joined in application code by the caller (see CreatorService.getRecommendedForCampaign).
  async findAnalyticsByUserIds(userIds: string[]) {
    return prisma.creatorAnalytics.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, completedCampaigns: true, applicationsAccepted: true, averageRating: true, reviewCount: true },
    });
  }

  async getFilterOptions() {
    const [profiles, accounts] = await Promise.all([
      prisma.creatorProfile.findMany({ select: { categories: true } }),
      prisma.socialAccount.findMany({ select: { platform: true }, distinct: ['platform'] }),
    ]);
    const categories = [...new Set(profiles.flatMap((p) => p.categories))].sort();
    const platforms = accounts.map((a) => a.platform).sort();
    return { categories, platforms };
  }

  async findByUserId(userId: string) {
    return prisma.creatorProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, email: true, phone: true, role: true, isEmailVerified: true, isPhoneVerified: true, isOnboarded: true } },
        socialAccounts: { orderBy: { createdAt: 'asc' } },
        _count: { select: { savedBy: true } },
      },
    });
  }

  async findById(id: string) {
    return prisma.creatorProfile.findUnique({ where: { id } });
  }

  // findFirst rather than findUnique — the extra user.isActive filter means a
  // suspended/self-deactivated creator's profile 404s the same way an unknown
  // handle already does, instead of surfacing a dead account's public page.
  async findByIdPublic(id: string) {
    return prisma.creatorProfile.findFirst({
      where: { id, user: { isActive: true } },
      select: {
        id: true,
        userId: true,
        fullName: true,
        username: true,
        providerType: true,
        teamSize: true,
        industries: true,
        website: true,
        serviceMode: true,
        bio: true,
        avatarUrl: true,
        location: true,
        province: true,
        district: true,
        city: true,
        area: true,
        address: true,
        locationVisibility: true,
        showPublicProfile: true,
        hideContactDetails: true,
        hideSocialLinks: true,
        categories: true,
        isVerified: true,
        citizenshipStatus: true,
        companyRegDocStatus: true,
        prefBudgetMin: true,
        prefBudgetMax: true,
        prefPlatforms: true,
        portfolioLinks: true,
        socialLinks: true,
        socialAccounts: {
          select: { id: true, platform: true, followers: true, profileUrl: true, connectedViaOAuth: true },
          orderBy: { followers: 'desc' },
        },
        user: { select: { isEmailVerified: true, isPhoneVerified: true } },
      },
    });
  }

  async findByUsername(username: string) {
    return prisma.creatorProfile.findUnique({ where: { username } });
  }

  async updateCitizenship(userId: string, docUrl: string) {
    return prisma.creatorProfile.update({
      where: { userId },
      data:  { citizenshipDocUrl: docUrl, citizenshipStatus: 'PENDING', citizenshipUploadedAt: new Date() },
    });
  }

  async updateCompanyRegDoc(userId: string, docUrl: string) {
    return prisma.creatorProfile.update({
      where: { userId },
      data:  { companyRegDocUrl: docUrl, companyRegDocStatus: 'PENDING', companyRegDocUploadedAt: new Date() },
    });
  }

  async updatePan(userId: string, docUrl: string) {
    return prisma.creatorProfile.update({
      where: { userId },
      data:  { panDocUrl: docUrl, panDocStatus: 'PENDING', panDocUploadedAt: new Date() },
    });
  }

  async update(userId: string, data: Partial<{
    username:    string;
    fullName:    string;
    bio:         string;
    location:    string | null;
    locationLat: number | null;
    locationLng: number | null;
    avatarUrl:   string;
    coverImageUrl: string;
    categories:  string[];
    nearbyRadiusKm:        number;
    nearbyUseHomeLocation: boolean;
    providerType: 'INDIVIDUAL' | 'TEAM' | 'AGENCY';
    teamSize: number | null;
    industries: string[];
    website: string | null;
    serviceMode: 'CLIENT_LOCATION' | 'MY_LOCATION' | 'ONLINE' | 'HYBRID' | null;
    panNo: string | null;
    vatNo: string | null;
    companyRegNo: string | null;
    showPublicProfile:  boolean;
    hideContactDetails: boolean;
    hideSocialLinks:    boolean;
    locationVisibility: 'EXACT' | 'CITY' | 'DISTRICT';
  }>) {
    // A new category or industry has to be searchable immediately, not once
    // the vocabulary cache above expires.
    if (data.categories || data.industries) labelVocabulary = null;
    return prisma.creatorProfile.update({ where: { userId }, data });
  }

  async getUserEmailStatus(userId: string) {
    return prisma.user.findUnique({ where: { id: userId }, select: { email: true, isEmailVerified: true } });
  }

  async findUserByEmail(email: string) {
    return prisma.user.findUnique({ where: { email }, select: { id: true } });
  }

  // Sets the account email without marking it verified — verification still
  // happens through the separate request-email-otp/verify-email-otp flow.
  async setAccountEmail(userId: string, email: string) {
    return prisma.user.update({ where: { id: userId }, data: { email } });
  }

  async addPortfolioLink(
    userId: string,
    link: { id: string; label: string; url: string },
    currentLinks: { id: string; label: string; url: string }[]
  ) {
    return prisma.creatorProfile.update({
      where: { userId },
      data: { portfolioLinks: [...currentLinks, link] },
    });
  }

  async removePortfolioLink(
    userId: string,
    linkId: string,
    currentLinks: { id: string; label: string; url: string }[]
  ) {
    return prisma.creatorProfile.update({
      where: { userId },
      data: { portfolioLinks: currentLinks.filter((l) => l.id !== linkId) },
    });
  }

  async updateSocialLinks(userId: string, socialLinks: Record<string, string | null | undefined>) {
    return prisma.creatorProfile.update({ where: { userId }, data: { socialLinks } });
  }

  // ── Social Accounts (structured table) ──────────────────────────────────────

  async findSocialAccountsByUserId(userId: string) {
    const profile = await prisma.creatorProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!profile) return [];
    return prisma.socialAccount.findMany({
      where: { creatorProfileId: profile.id },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findSocialAccountById(id: string) {
    return prisma.socialAccount.findUnique({ where: { id } });
  }

  async addSocialAccount(creatorProfileId: string, data: { platform: string; profileUrl: string; followers: number }) {
    return prisma.socialAccount.create({ data: { creatorProfileId, ...data } });
  }

  async updateSocialAccount(id: string, data: { profileUrl?: string; followers?: number }) {
    return prisma.socialAccount.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
  }

  async deleteSocialAccount(id: string) {
    return prisma.socialAccount.delete({ where: { id } });
  }

  async findSocialAccountByPlatform(creatorProfileId: string, platform: string) {
    return prisma.socialAccount.findUnique({ where: { creatorProfileId_platform: { creatorProfileId, platform } } });
  }

  // Used by OAuth-connect flows (e.g. YouTube) — creates the row on first connect,
  // or refreshes profileUrl/followers/avatar on a reconnect. Also persists whatever
  // token data the platform gave back so the follower count can keep refreshing
  // itself afterwards (see refreshAllSocialAccountFollowers in creator.service.ts)
  // without the creator ever having to reconnect or tap anything.
  async upsertOAuthSocialAccount(
    creatorProfileId: string,
    platform: string,
    data: {
      profileUrl: string;
      followers: number;
      platformUserId: string;
      avatarUrl?: string;
      accessToken?: string;
      refreshToken?: string;
      tokenExpiresAt?: Date;
      oauthConnectionType?: string;
    },
  ) {
    const now = new Date();
    return prisma.socialAccount.upsert({
      where: { creatorProfileId_platform: { creatorProfileId, platform } },
      create: { creatorProfileId, platform, connectedViaOAuth: true, followersSyncedAt: now, ...data },
      update: { connectedViaOAuth: true, followersSyncedAt: now, updatedAt: now, ...data },
    });
  }

  // All OAuth-connected accounts with a stored token, across every creator — used by
  // the scheduled job so follower counts keep drifting toward accurate on their own,
  // with no action needed from the creator.
  async findAllRefreshableSocialAccounts() {
    return prisma.socialAccount.findMany({
      where: { connectedViaOAuth: true, accessToken: { not: null } },
    });
  }

  // This one creator's connected accounts that haven't been synced in a while —
  // used to silently top up stale numbers the moment their Social Accounts screen
  // loads, on top of the scheduled job, so opening the app is itself enough to see
  // current numbers without waiting for the next scheduled run.
  async findStaleSocialAccounts(creatorProfileId: string, staleBefore: Date) {
    return prisma.socialAccount.findMany({
      where: {
        creatorProfileId,
        connectedViaOAuth: true,
        accessToken: { not: null },
        OR: [{ followersSyncedAt: null }, { followersSyncedAt: { lt: staleBefore } }],
      },
    });
  }

  async updateFollowerSync(
    id: string,
    data: { followers: number; accessToken?: string; refreshToken?: string; tokenExpiresAt?: Date },
  ) {
    return prisma.socialAccount.update({
      where: { id },
      data: { ...data, followersSyncedAt: new Date() },
    });
  }

  // ── Payment Methods ──────────────────────────────────────────────────────────

  async updatePaymentMethods(userId: string, methods: string[]) {
    return prisma.creatorProfile.update({ where: { userId }, data: { paymentMethods: methods } });
  }

  async updateCampaignPrefs(userId: string, data: {
    categories?:   string[];
    prefPlatforms?: string[];
    prefLocations?: string[];
    prefBudgetMin?: number;
    prefBudgetMax?: number;
  }) {
    return prisma.creatorProfile.update({ where: { userId }, data });
  }

  // ── Earnings Summary ─────────────────────────────────────────────────────────

  async getEarningsSummary(userId: string) {
    const profile = await prisma.creatorProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!profile) return { totalEarned: 0, pendingEarnings: 0, totalApplications: 0 };

    const [accepted, pending, total] = await Promise.all([
      prisma.application.aggregate({
        where: { creatorId: profile.id, status: 'ACCEPTED' },
        _sum: { proposedRate: true },
      }),
      prisma.application.aggregate({
        where: { creatorId: profile.id, status: 'PENDING' },
        _sum: { proposedRate: true },
      }),
      prisma.application.count({ where: { creatorId: profile.id } }),
    ]);

    return {
      totalEarned:       accepted._sum.proposedRate ?? 0,
      pendingEarnings:   pending._sum.proposedRate  ?? 0,
      totalApplications: total,
    };
  }

  // ── Availability ──────────────────────────────────────────────────────────

  async updateAvailabilityStatus(userId: string, status: 'AVAILABLE' | 'BUSY' | 'UNAVAILABLE') {
    return prisma.creatorProfile.update({ where: { userId }, data: { availabilityStatus: status } });
  }

  async getAvailabilitySchedule(creatorProfileId: string) {
    return prisma.availabilitySchedule.findMany({
      where: { creatorProfileId },
      orderBy: { dayOfWeek: 'asc' },
    });
  }

  // Full replace rather than per-day upsert — the client always submits the
  // complete week, so this avoids leaving stale days behind when one is removed.
  async replaceAvailabilitySchedule(
    creatorProfileId: string,
    days: { dayOfWeek: number; availableFrom: string; availableUntil: string }[],
  ) {
    return prisma.$transaction([
      prisma.availabilitySchedule.deleteMany({ where: { creatorProfileId } }),
      prisma.availabilitySchedule.createMany({
        data: days.map((d) => ({ creatorProfileId, ...d })),
      }),
    ]);
  }

  // ── Invitations ───────────────────────────────────────────────────────────

  async findInvitations(creatorProfileId: string) {
    return prisma.campaignInvitation.findMany({
      // Invitations from an admin-deactivated business are hidden.
      where: { creatorId: creatorProfileId, business: { isActive: true } },
      include: { campaign: true, business: { select: { id: true, businessName: true, logoUrl: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Which of the given campaigns this creator has already applied to — used to
  // surface an "Applied" state on paid-campaign invitations (which skip the
  // accept/decline step and route the creator through the proposal flow).
  async findAppliedCampaignIds(creatorProfileId: string, campaignIds: string[]): Promise<Set<string>> {
    if (campaignIds.length === 0) return new Set();
    const rows = await prisma.application.findMany({
      where: { creatorId: creatorProfileId, campaignId: { in: campaignIds } },
      select: { campaignId: true },
    });
    return new Set(rows.map((r) => r.campaignId));
  }

  async findInvitationById(id: string) {
    return prisma.campaignInvitation.findUnique({
      where: { id },
      include: { campaign: true, business: { select: { id: true, userId: true, businessName: true } } },
    });
  }

  async respondToInvitation(id: string, status: 'ACCEPTED' | 'DECLINED') {
    return prisma.campaignInvitation.update({
      where: { id },
      data: { status, respondedAt: new Date() },
      include: { campaign: true, business: { select: { id: true, businessName: true, logoUrl: true } } },
    });
  }
}
