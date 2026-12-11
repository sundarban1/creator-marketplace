import { Role } from '@prisma/client';
import prisma from '../../prisma';
import { COMPLETED_ONBOARDING_WHERE } from '../business/business.repository';

export class PublicRepository {
  async getLandingStats() {
    const [totalCreators, totalBusinesses, categories] = await Promise.all([
      // Only accounts that finished onboarding count toward the landing numbers.
      prisma.user.count({ where: { role: Role.CREATOR, isOnboarded: true } }),
      // Businesses must also have actually filled in their profile — same rule
      // as the public business listing, so the number matches what's shown.
      prisma.businessProfile.count({ where: { user: { isOnboarded: true }, ...COMPLETED_ONBOARDING_WHERE } }),
      prisma.category.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true, icon: true, color: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { totalCreators, totalBusinesses, categories };
  }

  // Per-store "Coming Soon" state for the landing page. Each store falls back to
  // the legacy single 'platform.comingSoon' flag when it has no explicit value,
  // so an existing install that only ever set the old key keeps behaving the
  // same until an admin touches the new toggles.
  async getComingSoon(): Promise<{ ios: boolean; android: boolean }> {
    const rows = await prisma.platformSetting.findMany({
      where: { key: { in: ['platform.comingSoon', 'platform.comingSoon.ios', 'platform.comingSoon.android'] } },
    });
    const read = (key: string): boolean | undefined => {
      const row = rows.find((r) => r.key === key);
      if (!row) return undefined;
      try { return JSON.parse(row.value) === true; } catch { return false; }
    };
    const legacy = read('platform.comingSoon') ?? false;
    return {
      ios:     read('platform.comingSoon.ios') ?? legacy,
      android: read('platform.comingSoon.android') ?? legacy,
    };
  }
}
