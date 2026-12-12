// Audience selection for bulk campaigns. Everything is evaluated on the
// server against the live database — the browser never holds the full user
// list. A selection is:
//
//   segments        "all creators/businesses matching these filters" — the
//                   admin's "Select all N matching" (spans every page)
//   includeUserIds  individually ticked rows
//   excludeUserIds  rows un-ticked out of a segment
//
// resolved as (∪ segments ∪ includes) − excludes, de-duplicated by user.
import { z } from 'zod';
import { OrganizationType, Prisma } from '@prisma/client';
import prisma from '../../prisma';
import type { RecipientCandidate } from './contact';

export const MAX_INDIVIDUAL_IDS = 5_000;
export const MAX_AUDIENCE = 50_000;

const str = z.string().trim().max(80);
const yesNo = z.enum(['yes', 'no']);

export const filtersSchema = z.object({
  q: z.string().trim().max(120).optional(),
  accountStatus: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED', 'ALL']).default('ACTIVE'),
  province: str.optional(),
  district: str.optional(),
  city: str.optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
  verified: yesNo.optional(),
  onboarded: yesNo.optional(),
  hasEmail: yesNo.optional(),
  hasPhone: yesNo.optional(),
  categories: z.array(str).max(20).optional(),
  // Creator-only
  providerType: z.enum(['INDIVIDUAL', 'TEAM', 'AGENCY']).optional(),
  // Business-only
  representingType: z.enum(['ORGANIZATION', 'INDIVIDUAL']).optional(),
  organizationType: z.nativeEnum(OrganizationType).optional(),
  marketplaceVisible: yesNo.optional(),
}).strict();
export type AudienceFilters = z.infer<typeof filtersSchema>;

export const audienceTypeSchema = z.enum(['CREATOR', 'BUSINESS']);
export type AudienceType = z.infer<typeof audienceTypeSchema>;

const idList = z.array(z.string().trim().min(1).max(64)).max(MAX_INDIVIDUAL_IDS);

export const audienceSchema = z.object({
  segments: z.array(z.object({ type: audienceTypeSchema, filters: filtersSchema })).max(10).default([]),
  includeUserIds: idList.default([]),
  excludeUserIds: idList.default([]),
});
export type Audience = z.infer<typeof audienceSchema>;

const ci = (v: string) => ({ equals: v, mode: 'insensitive' as const });
const contains = (v: string) => ({ contains: v, mode: 'insensitive' as const });

/** The Prisma `where` for one audience type + filter set. */
export function buildUserWhere(type: AudienceType, f: AudienceFilters): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [{ role: type }];

  if (f.accountStatus === 'ACTIVE') and.push({ isActive: true, suspendedAt: null });
  else if (f.accountStatus === 'SUSPENDED') and.push({ suspendedAt: { not: null } });
  else if (f.accountStatus === 'DEACTIVATED') and.push({ isActive: false, suspendedAt: null });

  if (f.createdFrom || f.createdTo) and.push({ createdAt: { ...(f.createdFrom && { gte: f.createdFrom }), ...(f.createdTo && { lte: f.createdTo }) } });
  if (f.onboarded) and.push({ isOnboarded: f.onboarded === 'yes' });
  if (f.hasEmail === 'yes') and.push({ isEmailVerified: true, emailIsPlaceholder: false });
  if (f.hasEmail === 'no') and.push({ OR: [{ isEmailVerified: false }, { emailIsPlaceholder: true }] });
  if (f.hasPhone === 'yes') and.push({ phone: { not: null }, isPhoneVerified: true });
  if (f.hasPhone === 'no') and.push({ OR: [{ phone: null }, { isPhoneVerified: false }] });

  if (type === 'CREATOR') {
    const p: Prisma.CreatorProfileWhereInput = {};
    if (f.province) p.province = ci(f.province);
    // Many profiles only have the free-text `location` (onboarding doesn't
    // fill structured city/district), so match that too.
    const loc: Prisma.CreatorProfileWhereInput[] = [];
    if (f.district) loc.push({ OR: [{ district: ci(f.district) }, { location: contains(f.district) }] });
    if (f.city) loc.push({ OR: [{ city: ci(f.city) }, { location: contains(f.city) }] });
    if (loc.length) p.AND = loc;
    if (f.verified) p.isVerified = f.verified === 'yes';
    if (f.categories?.length) p.categories = { hasSome: f.categories };
    if (f.providerType) p.providerType = f.providerType;
    if (Object.keys(p).length) and.push({ creatorProfile: { is: p } });
  } else {
    const p: Prisma.BusinessProfileWhereInput = {};
    if (f.province) p.province = ci(f.province);
    // Many profiles only have the free-text `location` (onboarding doesn't
    // fill structured city/district), so match that too.
    const loc: Prisma.BusinessProfileWhereInput[] = [];
    if (f.district) loc.push({ OR: [{ district: ci(f.district) }, { location: contains(f.district) }] });
    if (f.city) loc.push({ OR: [{ city: ci(f.city) }, { location: contains(f.city) }] });
    if (loc.length) p.AND = loc;
    if (f.verified) p.isVerified = f.verified === 'yes';
    if (f.categories?.length) p.categories = { hasSome: f.categories };
    if (f.representingType) p.representingType = f.representingType;
    if (f.organizationType) p.organizationType = f.organizationType;
    if (f.marketplaceVisible) p.isActive = f.marketplaceVisible === 'yes';
    if (Object.keys(p).length) and.push({ businessProfile: { is: p } });
  }

  if (f.q) {
    const q = f.q;
    const or: Prisma.UserWhereInput[] = [
      { email: contains(q) },
      { phone: { contains: q.replace(/[\s\-()]/g, '') } },
      { id: q },
    ];
    if (type === 'CREATOR') {
      or.push({ creatorProfile: { is: { fullName: contains(q) } } }, { creatorProfile: { is: { username: contains(q.replace(/^@/, '')) } } });
    } else {
      or.push({ businessProfile: { is: { businessName: contains(q) } } }, { businessProfile: { is: { contactPersonName: contains(q) } } });
    }
    and.push({ OR: or });
  }
  return { AND: and };
}

/** Browsing across one or both types ('ALL' = creators OR businesses). */
export function buildBrowseWhere(type: AudienceType | 'ALL', f: AudienceFilters): Prisma.UserWhereInput {
  if (type !== 'ALL') return buildUserWhere(type, f);
  return { OR: [buildUserWhere('CREATOR', f), buildUserWhere('BUSINESS', f)] };
}

/**
 * `frozenAt` freezes segment matches to accounts that existed at confirm time
 * — someone who signs up between "Confirm & Send" and preparation isn't
 * swept in. Individually picked ids are explicit and need no freeze.
 */
function audienceWhere(a: Audience, frozenAt?: Date): Prisma.UserWhereInput | null {
  const or: Prisma.UserWhereInput[] = a.segments.map((s) => {
    const w = buildUserWhere(s.type, s.filters);
    return frozenAt ? { AND: [w, { createdAt: { lte: frozenAt } }] } : w;
  });
  if (a.includeUserIds.length) or.push({ id: { in: a.includeUserIds }, role: { in: ['CREATOR', 'BUSINESS'] } });
  if (!or.length) return null;
  const where: Prisma.UserWhereInput = { OR: or };
  return a.excludeUserIds.length ? { AND: [where, { id: { notIn: a.excludeUserIds } }] } : where;
}

const candidateSelect = {
  id: true, role: true, email: true, emailIsPlaceholder: true, isEmailVerified: true,
  phone: true, isPhoneVerified: true, isActive: true, suspendedAt: true,
  emailNotificationsEnabled: true, marketingEmailsEnabled: true, marketingSmsEnabled: true,
  creatorProfile: { select: { fullName: true, username: true } },
  businessProfile: { select: { businessName: true } },
} satisfies Prisma.UserSelect;

export type ResolvedCandidate = RecipientCandidate & { name: string | null; type: AudienceType };

export class AudienceTooLargeError extends Error {}

const RESOLVE_PAGE = 5_000;

/**
 * Every selected user with the fields eligibility needs. Fetched in keyset
 * pages of 5k (by id), not one query: a single 50k-row findMany with the
 * profile relations makes Prisma hold the whole result plus 50k-id IN lists
 * at once, which pushed worker RSS past 800 MB in load tests.
 */
export async function resolveAudience(a: Audience, frozenAt?: Date): Promise<ResolvedCandidate[]> {
  const where = audienceWhere(a, frozenAt);
  if (!where) return [];
  const out: ResolvedCandidate[] = [];
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.user.findMany({
      where, select: candidateSelect, orderBy: { id: 'asc' }, take: RESOLVE_PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const u of rows) {
      out.push({
        id: u.id, role: u.role, email: u.email, emailIsPlaceholder: u.emailIsPlaceholder, isEmailVerified: u.isEmailVerified,
        phone: u.phone, isPhoneVerified: u.isPhoneVerified, isActive: u.isActive, suspendedAt: u.suspendedAt,
        emailNotificationsEnabled: u.emailNotificationsEnabled, marketingEmailsEnabled: u.marketingEmailsEnabled, marketingSmsEnabled: u.marketingSmsEnabled,
        type: u.role as AudienceType,
        name: u.role === 'CREATOR' ? (u.creatorProfile?.fullName ?? u.creatorProfile?.username ?? null) : (u.businessProfile?.businessName ?? null),
      });
    }
    if (out.length > MAX_AUDIENCE) throw new AudienceTooLargeError(`Audience is larger than ${MAX_AUDIENCE.toLocaleString()} recipients — narrow the filters.`);
    if (rows.length < RESOLVE_PAGE) return out;
    cursor = rows[rows.length - 1].id;
  }
}

/** Selected-recipient counts without loading contact details. */
export async function countAudience(a: Audience): Promise<{ total: number; creators: number; businesses: number }> {
  const where = audienceWhere(a);
  if (!where) return { total: 0, creators: 0, businesses: 0 };
  const groups = await prisma.user.groupBy({ by: ['role'], where, _count: { _all: true } });
  const creators = groups.find((g) => g.role === 'CREATOR')?._count._all ?? 0;
  const businesses = groups.find((g) => g.role === 'BUSINESS')?._count._all ?? 0;
  return { total: creators + businesses, creators, businesses };
}

/** Of `ids`, which are covered by a segment (so the table can show them ticked). */
export async function idsInSegments(a: Audience, ids: string[]): Promise<Set<string>> {
  if (!a.segments.length || !ids.length) return new Set();
  const rows = await prisma.user.findMany({
    where: { AND: [{ id: { in: ids } }, { OR: a.segments.map((s) => buildUserWhere(s.type, s.filters)) }] },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}
