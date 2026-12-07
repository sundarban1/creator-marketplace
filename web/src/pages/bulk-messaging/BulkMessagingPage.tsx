import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Activity, AlertTriangle, Mail, MessageSquare, Search, Server, Trash2 } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { Pagination } from '../../components/Pagination';
import { api, type BulkOps, type BulkOptions } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { alertDialog, confirmDialog } from '../../app/ui/confirmDialog';
import { ComposeTab } from './ComposeTab';
import { ACTIVE_STATUSES, CAMPAIGN_STATUS, Pill, cardCls, errMessage, fmtDate, inputCls, selectCls, usePoll } from './shared';

// Admin › Bulk Messaging — compose + send email/SMS to creators and
// businesses, campaign history with delivery tracking, and delivery ops.

type Tab = 'compose' | 'campaigns' | 'drafts' | 'ops';
const TABS: Array<[Tab, string]> = [['compose', 'Compose'], ['campaigns', 'Campaigns'], ['drafts', 'Drafts'], ['ops', 'Operations']];

export function BulkMessagingPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'compose') as Tab;
  const draftId = params.get('draft');
  const [options, setOptions] = useState<BulkOptions | null>(null);

  useEffect(() => { api.admin.bulkMessaging.options().then((r) => setOptions(r.data)).catch(() => {}); }, []);

  return (
    <div>
      <PageHeader title="Send a Message" subtitle="Reach Kolab creators and businesses through email and SMS." />
      <div className="mb-5 flex gap-1 border-b border-gray-200">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setParams(k === 'compose' ? {} : { tab: k })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${tab === k ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            {label}
          </button>
        ))}
      </div>
      {/* Compose stays mounted so switching tabs never loses a message in progress. */}
      <div hidden={tab !== 'compose'}>
        <ComposeTab key={draftId ?? 'new'} options={options} draftId={draftId} onDraftConsumed={() => {}} />
      </div>
      {tab === 'campaigns' && <CampaignsTab />}
      {tab === 'drafts' && <DraftsTab />}
      {tab === 'ops' && <OpsTab />}
    </div>
  );
}

function CampaignsTab() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const req = useMemo(() => ({ page, limit: 20, status: status || undefined, channel: channel || undefined, q: query || undefined }), [page, status, channel, query]);
  const list = useApi(() => api.admin.bulkMessaging.campaigns(req));
  useEffect(() => { list.refetch(); }, [req]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = list.data?.data.items ?? [];
  const active = rows.some((r) => ACTIVE_STATUSES.includes(r.status));
  usePoll(list.refetch, active ? 5_000 : 60_000);
  const pg = list.data?.data.pagination;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form className="relative" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); setPage(1); }}>
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Campaign name, subject or ID" className={`${inputCls} w-72 pl-8 text-xs`} />
        </form>
        <select className={selectCls} value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); }} aria-label="Channel">
          <option value="">All channels</option><option value="EMAIL">Email</option><option value="SMS">SMS</option>
        </select>
        <select className={selectCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(CAMPAIGN_STATUS).filter(([k]) => k !== 'DRAFT').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>
      {list.error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{list.error}</div>}
      <div className={`${cardCls} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
              <tr>
                {['Campaign', 'Channel', 'Audience', 'Recipients', 'Sent', 'Delivered', 'Failed', 'Pending', 'Created by', 'Created', 'Status'].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-3 text-left font-semibold first:pl-4">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {list.loading && !rows.length ? Array.from({ length: 4 }).map((_, i) => (
                <tr key={i}><td colSpan={11} className="px-4 py-4"><div className="h-5 animate-pulse rounded bg-gray-100" /></td></tr>
              )) : rows.length === 0 ? (
                <tr><td colSpan={11} className="px-4 py-14 text-center text-gray-400">No campaigns yet.</td></tr>
              ) : rows.map((c) => (
                <tr key={c.id} onClick={() => navigate(`/admin/bulk-messaging/campaigns/${c.id}`)} className="cursor-pointer hover:bg-gray-50">
                  <td className="max-w-xs px-4 py-3"><div className="truncate font-medium text-gray-900">{c.title}</div>{c.subject && c.subject !== c.title && <div className="truncate text-xs text-gray-400">{c.subject}</div>}</td>
                  <td className="px-3 py-3">{c.channel === 'EMAIL' ? <span className="inline-flex items-center gap-1 text-xs"><Mail size={13} /> Email</span> : <span className="inline-flex items-center gap-1 text-xs"><MessageSquare size={13} /> SMS</span>}</td>
                  <td className="px-3 py-3 text-xs text-gray-600">{c.audienceTypes.length === 2 ? 'Both' : c.audienceTypes[0] === 'CREATOR' ? 'Creators' : c.audienceTypes[0] === 'BUSINESS' ? 'Businesses' : '—'}</td>
                  <td className="px-3 py-3 tabular-nums">{c.totalRecipients.toLocaleString()}</td>
                  <td className="px-3 py-3 tabular-nums">{c.sentCount.toLocaleString()}</td>
                  <td className="px-3 py-3 tabular-nums">{c.channel === 'SMS' ? <span className="text-gray-300" title="SMS gateways don't report delivery">n/a</span> : c.deliveredCount.toLocaleString()}</td>
                  <td className="px-3 py-3 tabular-nums">{(c.failedCount + c.bouncedCount) ? <span className="text-red-600">{(c.failedCount + c.bouncedCount).toLocaleString()}</span> : 0}</td>
                  <td className="px-3 py-3 tabular-nums">{c.pendingCount.toLocaleString()}</td>
                  <td className="px-3 py-3 text-xs text-gray-500">{c.createdBy?.email ?? '—'}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-xs text-gray-500">{fmtDate(c.createdAt)}</td>
                  <td className="px-3 py-3"><Pill cls={CAMPAIGN_STATUS[c.status].cls}>{CAMPAIGN_STATUS[c.status].label}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {pg && <Pagination page={pg.page} totalPages={pg.totalPages} total={pg.total} limit={pg.limit} onChange={setPage} />}
    </>
  );
}

function DraftsTab() {
  const [, setParams] = useSearchParams();
  const list = useApi(() => api.admin.bulkMessaging.campaigns({ drafts: 'true', limit: 50 }));
  const rows = list.data?.data.items ?? [];
  async function remove(id: string) {
    if (!(await confirmDialog({ title: 'Delete this draft?', tone: 'danger', confirmLabel: 'Delete' }))) return;
    try { await api.admin.bulkMessaging.deleteDraft(id); list.refetch(); } catch (e) { void alertDialog({ title: 'Could not delete', message: errMessage(e) }); }
  }
  return (
    <div className={`${cardCls} divide-y divide-gray-100`}>
      {list.loading && !rows.length ? <div className="p-6"><div className="h-5 animate-pulse rounded bg-gray-100" /></div>
        : rows.length === 0 ? <div className="py-14 text-center text-sm text-gray-400">No saved drafts.</div>
        : rows.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-3 p-4">
            {d.channel === 'EMAIL' ? <Mail size={16} className="text-gray-400" /> : <MessageSquare size={16} className="text-gray-400" />}
            <div className="min-w-0 flex-1"><p className="truncate font-medium text-gray-900">{d.title}</p><p className="text-xs text-gray-400">Saved {fmtDate(d.createdAt)} by {d.createdBy?.email ?? '—'}</p></div>
            <button type="button" onClick={() => setParams({ draft: d.id })} className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Continue editing</button>
            <button type="button" onClick={() => remove(d.id)} aria-label="Delete draft" className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={15} /></button>
          </div>
        ))}
    </div>
  );
}

const pct = (n: number | null) => (n == null ? '—' : `${(n * 100).toFixed(2)}%`);

function OpsTab() {
  const ops = useApi(() => api.admin.bulkMessaging.ops());
  usePoll(ops.refetch, 15_000);
  const o: BulkOps | undefined = ops.data?.data;
  if (ops.error) return <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{ops.error}</div>;
  if (!o) return <div className={`${cardCls} p-6`}><div className="h-5 animate-pulse rounded bg-gray-100" /></div>;
  const warn: string[] = [];
  if (!o.queueEnabled) warn.push('REDIS_QUEUE_URL is not set — delivery runs in-process via the per-minute sweep (development only).');
  if (o.mode === 'external' && o.queueEnabled && !o.workers.length) warn.push('No bulk worker has reported in the last 90 seconds — start the worker service (npm run worker:bulk).');
  if (o.providers.email && o.providers.email.reportsDelivery && !o.providers.email.webhookConfigured) warn.push('RESEND_WEBHOOK_SECRET is not set — emails will stay at “Sent”; delivery, bounces and complaints are not tracked.');
  if (!o.providers.email) warn.push('No email provider configured.');
  if (!o.providers.sms) warn.push('No SMS gateway configured.');

  return (
    <div className="space-y-4">
      {warn.map((w) => <p key={w} className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {w}</p>)}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${cardCls} p-5`}>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-900"><Server size={15} /> Workers & queues</h3>
          <p className="mb-2 text-xs text-gray-500">Mode <b>{o.mode}</b> · {o.activeCampaigns} active campaign(s) · backlog {(o.backlog.PENDING ?? 0).toLocaleString()} pending / {(o.backlog.SENDING ?? 0).toLocaleString()} sending</p>
          <table className="w-full text-xs">
            <thead className="text-gray-400"><tr><th className="py-1 text-left font-medium">Queue</th>{['waiting', 'active', 'delayed', 'failed'].map((h) => <th key={h} className="py-1 text-right font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {Object.entries(o.queues).map(([name, c]) => (
                <tr key={name} className="border-t border-gray-100"><td className="py-1.5 font-mono">{name}</td>
                  {['waiting', 'active', 'delayed', 'failed'].map((k) => <td key={k} className="py-1.5 text-right tabular-nums">{c ? c[k] ?? 0 : '—'}</td>)}</tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 space-y-1">
            {o.workers.length ? o.workers.map((w) => (
              <p key={w.id} className="text-xs text-gray-600"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500" /> {w.host} · pid {w.pid} · {w.mode} · {w.rssMb} MB · seen {fmtDate(w.at)}</p>
            )) : <p className="text-xs text-gray-400">No worker heartbeats.</p>}
          </div>
        </div>
        <div className={`${cardCls} p-5`}>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-900"><Activity size={15} /> Providers</h3>
          <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-xs">
            <dt className="text-gray-500">Email</dt><dd>{o.providers.email ? `${o.providers.email.name} · ${o.providers.email.ratePerSec}/s · delivery tracking ${o.providers.email.reportsDelivery && o.providers.email.webhookConfigured ? 'on' : 'off'}` : 'not configured'}</dd>
            <dt className="text-gray-500">SMS</dt><dd>{o.providers.sms ? `${o.providers.sms.name} · ${o.providers.sms.ratePerSec}/s · accepted-only (no delivery reports)` : 'not configured'}</dd>
            <dt className="text-gray-500">Bounce rate 7d</dt><dd className={o.last7d.emailBounceRate != null && o.last7d.emailBounceRate > 0.05 ? 'font-semibold text-red-600' : ''}>{pct(o.last7d.emailBounceRate)}</dd>
            <dt className="text-gray-500">Complaints 7d</dt><dd className={o.last7d.emailComplaintRate != null && o.last7d.emailComplaintRate > 0.003 ? 'font-semibold text-red-600' : ''}>{pct(o.last7d.emailComplaintRate)}</dd>
            <dt className="text-gray-500">SMS used 7d</dt><dd>{o.last7d.smsSegments.toLocaleString()} segments{o.last7d.smsCostNpr != null && ` · Rs. ${o.last7d.smsCostNpr.toLocaleString()}`}</dd>
          </dl>
        </div>
      </div>
      <div className={`${cardCls} overflow-x-auto p-5`}>
        <h3 className="mb-3 text-sm font-semibold text-gray-900">Delivery</h3>
        <table className="w-full text-xs">
          <thead className="text-gray-400"><tr>{['Window', 'Channel', 'Sent (accepted)', 'Delivered', 'Bounced', 'Complaints', 'Failed', 'Retried', 'Avg latency', 'p95 latency'].map((h) => <th key={h} className="py-1 text-left font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {(['last24h', 'last7d'] as const).flatMap((w) => (['EMAIL', 'SMS'] as const).map((ch) => {
              const s = o[w][ch];
              return (
                <tr key={`${w}-${ch}`} className="border-t border-gray-100">
                  <td className="py-1.5">{w === 'last24h' ? '24 hours' : '7 days'}</td><td>{ch}</td>
                  <td className="tabular-nums">{s.sent}</td><td className="tabular-nums">{ch === 'SMS' ? 'n/a' : s.delivered}</td><td className="tabular-nums">{s.bounced}</td>
                  <td className="tabular-nums">{s.complained}</td><td className="tabular-nums">{s.failed}</td><td className="tabular-nums">{s.retried} ({s.extraAttempts} extra attempts)</td>
                  <td className="tabular-nums">{s.avgLatencyMs != null ? `${s.avgLatencyMs} ms` : '—'}</td><td className="tabular-nums">{s.p95LatencyMs != null ? `${s.p95LatencyMs} ms` : '—'}</td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
