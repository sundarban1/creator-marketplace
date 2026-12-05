import type { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../../prisma';
import { OPEN_STATUSES } from './moderation.rules';

// Evidence hold — an account can't be hard-deleted (by its owner OR an admin)
// while it is the subject of moderation evidence we may need to keep:
//   • any OPEN report against the user (NEW / UNDER_REVIEW / NEEDS_MORE_INFO), or
//   • any report against the user a moderator verified VALID at URGENT
//     priority (exploitation, age-inappropriate, violence, illegal content —
//     see priorityForReason), even after it's closed.
// A hard delete cascades the user's messages, portfolio, uploads, etc., so
// without this a reported offender could wipe the evidence by deleting
// their account. Public commitment: web /child-safety §9 + docs/CHILD_SAFETY_COMPLIANCE.md.
// No retention period has been decided yet, so the URGENT+VALID hold has no
// expiry; once one is, add a `reviewedAt > now - retention` bound here.

type Db = PrismaClient | Prisma.TransactionClient;

export interface EvidenceHold {
  openReports: number;
  confirmedSerious: number;
}

export async function findEvidenceHold(userId: string, db: Db = prisma): Promise<EvidenceHold | null> {
  const [openReports, confirmedSerious] = await Promise.all([
    db.report.count({ where: { reportedUserId: userId, status: { in: OPEN_STATUSES } } }),
    db.report.count({ where: { reportedUserId: userId, verification: 'VALID', priority: 'URGENT' } }),
  ]);
  return openReports > 0 || confirmedSerious > 0 ? { openReports, confirmedSerious } : null;
}
