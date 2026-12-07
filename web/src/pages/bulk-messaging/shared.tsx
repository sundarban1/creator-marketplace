import type { BulkAudience, BulkCampaignStatus, BulkFilters, BulkRecipientStatus } from '../../lib/api';

export { usePoll } from '../moderation/usePoll';

export const CAMPAIGN_STATUS: Record<BulkCampaignStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Draft', cls: 'bg-gray-100 text-gray-600' },
  SCHEDULED: { label: 'Scheduled', cls: 'bg-sky-50 text-sky-700' },
  VALIDATING: { label: 'Validating', cls: 'bg-indigo-50 text-indigo-700' },
  QUEUED: { label: 'Queued', cls: 'bg-indigo-50 text-indigo-700' },
  PROCESSING: { label: 'Sending', cls: 'bg-indigo-100 text-indigo-800' },
  PAUSED: { label: 'Paused', cls: 'bg-amber-50 text-amber-700' },
  COMPLETED: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700' },
  COMPLETED_WITH_ERRORS: { label: 'Completed with errors', cls: 'bg-amber-50 text-amber-800' },
  FAILED: { label: 'Failed', cls: 'bg-red-50 text-red-700' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-gray-100 text-gray-500' },
};

export const RECIPIENT_STATUS: Record<BulkRecipientStatus, { label: string; cls: string; hint: string }> = {
  PENDING: { label: 'Pending', cls: 'bg-gray-100 text-gray-600', hint: 'Waiting to be sent (or waiting to retry)' },
  SENDING: { label: 'Sending', cls: 'bg-indigo-50 text-indigo-700', hint: 'Being submitted to the provider' },
  SENT: { label: 'Sent', cls: 'bg-sky-50 text-sky-700', hint: 'Accepted by the provider — not yet confirmed delivered' },
  DELIVERED: { label: 'Delivered', cls: 'bg-emerald-50 text-emerald-700', hint: 'The receiving mail server confirmed delivery' },
  BOUNCED: { label: 'Bounced', cls: 'bg-red-50 text-red-700', hint: 'Rejected by the receiving server; address suppressed' },
  COMPLAINED: { label: 'Spam complaint', cls: 'bg-red-50 text-red-700', hint: 'Recipient marked it as spam; address suppressed' },
  FAILED: { label: 'Failed', cls: 'bg-red-50 text-red-700', hint: 'The provider did not accept it' },
  EXCLUDED: { label: 'Excluded', cls: 'bg-gray-100 text-gray-500', hint: 'Not eligible — never queued' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-gray-100 text-gray-500', hint: 'Withdrawn when the campaign was cancelled' },
};

export function Pill({ cls, children, title }: { cls: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${cls}`}>{children}</span>;
}

export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export const errMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export const ACTIVE_STATUSES: BulkCampaignStatus[] = ['SCHEDULED', 'VALIDATING', 'QUEUED', 'PROCESSING'];

export const emptyAudience = (): BulkAudience => ({ segments: [], includeUserIds: [], excludeUserIds: [] });

const FILTER_LABELS: Partial<Record<keyof BulkFilters, string>> = {
  province: 'Province', district: 'District', city: 'City', providerType: 'Type', organizationType: 'Org type',
  representingType: 'Representing',
};

/** Human summary of a segment's filters ("Active · Sunsari · Verified"). */
export function describeFilters(f: BulkFilters): string {
  const parts: string[] = [];
  if (f.accountStatus && f.accountStatus !== 'ACTIVE') parts.push(f.accountStatus === 'ALL' ? 'Any status' : f.accountStatus.toLowerCase());
  for (const k of ['province', 'district', 'city', 'providerType', 'organizationType', 'representingType'] as const) {
    if (f[k]) parts.push(`${FILTER_LABELS[k]}: ${String(f[k]).replace(/_/g, ' ').toLowerCase()}`);
  }
  if (f.verified) parts.push(f.verified === 'yes' ? 'Verified' : 'Not verified');
  if (f.onboarded) parts.push(f.onboarded === 'yes' ? 'Onboarded' : 'Not onboarded');
  if (f.hasEmail) parts.push(f.hasEmail === 'yes' ? 'Has verified email' : 'No verified email');
  if (f.hasPhone) parts.push(f.hasPhone === 'yes' ? 'Has verified phone' : 'No verified phone');
  if (f.marketplaceVisible) parts.push(f.marketplaceVisible === 'yes' ? 'Visible in marketplace' : 'Hidden from marketplace');
  if (f.categories?.length) parts.push(`Category: ${f.categories.join(', ')}`);
  if (f.createdFrom || f.createdTo) parts.push(`Joined ${f.createdFrom ?? '…'} → ${f.createdTo?.slice(0, 10) ?? '…'}`);
  if (f.q) parts.push(`“${f.q}”`);
  return parts.join(' · ') || 'Active accounts';
}

export const inputCls = 'h-9 rounded-lg border border-gray-200 bg-white px-2.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-200';
export const selectCls = 'h-9 rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-200';
export const cardCls = 'bg-white rounded-2xl border border-gray-200 adm-card';
