import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Ban, Pause, Play, RotateCcw, Search } from 'lucide-react';
import { api, type BulkCampaignDetail, type BulkRecipientStatus } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { Pagination } from '../../components/Pagination';
import { alertDialog, confirmDialog } from '../../app/ui/confirmDialog';
import { ACTIVE_STATUSES, CAMPAIGN_STATUS, Pill, RECIPIENT_STATUS, cardCls, describeFilters, errMessage, fmtDate, inputCls, selectCls, usePoll } from './shared';

export function BulkCampaignDetailPage() {
  const { id = '' } = useParams();
  const detail = useApi(() => api.admin.bulkMessaging.campaign(id));
  const c = detail.data?.data;
  const live = !!c && (ACTIVE_STATUSES.includes(c.status) || c.status === 'PAUSED');
  usePoll(detail.refetch, live ? 4_000 : 30_000);

  const [busy, setBusy] = useState(false);
  async function act(kind: 'pause' | 'resume' | 'cancel' | 'retry') {
    if (!c) return;
    const copy = {
      pause: { title: 'Pause this campaign?', message: 'Messages already being submitted finish; the rest wait until you resume.', label: 'Pause' },
      resume: { title: 'Resume sending?', message: `${c.pendingCount.toLocaleString()} message(s) will continue sending.`, label: 'Resume' },
      cancel: { title: 'Cancel pending deliveries?', message: `${c.pendingCount.toLocaleString()} message(s) not yet sent will be withdrawn. Messages already sent can't be recalled. This cannot be undone.`, label: 'Cancel campaign' },
      retry: { title: 'Retry failed messages?', message: `${c.retryableFailed.toLocaleString()} failed message(s) with a temporary error will be re-sent. Recipients who have since opted out or been suppressed are skipped. Messages already accepted by the provider are never re-sent.`, label: 'Retry failed' },
    }[kind];
    if (!(await confirmDialog({ title: copy.title, message: copy.message, confirmLabel: copy.label, tone: kind === 'cancel' ? 'danger' : 'warning' }))) return;
    setBusy(true);
    try {
      if (kind === 'retry') {
        const r = await api.admin.bulkMessaging.retryFailed(id);
        void alertDialog({ title: 'Re-queued', message: `${r.data.requeued} message(s) re-queued${r.data.skipped ? `, ${r.data.skipped} skipped (no longer eligible)` : ''}.` });
      } else {
        await api.admin.bulkMessaging[kind](id);
      }
      detail.refetch();
    } catch (e) { void alertDialog({ title: 'Action failed', message: errMessage(e) }); } finally { setBusy(false); }
  }

  if (detail.error) return <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{detail.error}</div>;
  if (!c) return <div className={`${cardCls} p-6`}><div className="h-5 animate-pulse rounded bg-gray-100" /></div>;

  const done = c.sentCount + c.failedCount;
  const progress = c.totalRecipients ? Math.round((done / c.totalRecipients) * 100) : 0;
  const st = CAMPAIGN_STATUS[c.status];

  return (
    <div className="space-y-5">
      <Link to="/admin/bulk-messaging?tab=campaigns" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800"><ArrowLeft size={13} /> All campaigns</Link>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="lp-display text-[1.75rem] leading-tight text-gray-900">{c.title}</h1>
          <p className="mt-1 text-sm text-gray-500">{c.channel === 'EMAIL' ? 'Email' : 'SMS'} · {c.purpose === 'MARKETING' ? 'Promotional' : 'Service announcement'} · by {c.createdBy?.email ?? '—'} · {fmtDate(c.createdAt)}</p>
        </div>
        <Pill cls={st.cls}>{st.label}</Pill>
        <div className="flex flex-wrap gap-2">
          {['QUEUED', 'PROCESSING'].includes(c.status) && <ActionBtn icon={Pause} onClick={() => act('pause')} disabled={busy}>Pause</ActionBtn>}
          {c.status === 'PAUSED' && <ActionBtn icon={Play} onClick={() => act('resume')} disabled={busy}>Resume</ActionBtn>}
          {(['COMPLETED_WITH_ERRORS', 'FAILED', 'PAUSED'].includes(c.status)) && (c.retryableFailed > 0 || (c.status === 'FAILED' && c.pendingCount > 0)) && (
            <ActionBtn icon={RotateCcw} onClick={() => act('retry')} disabled={busy}>Retry failed messages</ActionBtn>
          )}
          {[...ACTIVE_STATUSES, 'PAUSED'].includes(c.status) && <ActionBtn icon={Ban} danger onClick={() => act('cancel')} disabled={busy}>Cancel pending</ActionBtn>}
        </div>
      </div>

      {c.lastError && (() => {
        // Provider quota → auto-paused, resumes on its own: a notice, not an error.
        const quota = c.status === 'PAUSED' && /^(DAILY|MONTHLY)_QUOTA_EXCEEDED:/.test(c.lastError);
        const text = quota ? c.lastError.replace(/^[A-Z_]+:\s*/, '') : c.lastError;
        return (
          <p className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${quota ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-red-200 bg-red-50 text-red-700'}`}>
            <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {text}
          </p>
        );
      })()}
      {c.status === 'SCHEDULED' && <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">Scheduled for {fmtDate(c.scheduledAt)}. The audience is resolved at that time.</p>}

      <div className={`${cardCls} p-5`}>
        <div className="mb-2 flex justify-between text-xs text-gray-500"><span>{done.toLocaleString()} of {c.totalRecipients.toLocaleString()} processed</span><span>{progress}%</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-gray-100"><div className="h-full bg-indigo-500 transition-all" style={{ width: `${progress}%` }} /></div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <Metric label="Selected" value={c.totalSelected} />
          <Metric label="Eligible recipients" value={c.totalRecipients} />
          <Metric label="Sent (accepted)" value={c.sentCount} hint="Accepted by the provider. Not the same as delivered." />
          {c.deliveryTracking ? <Metric label="Delivered" value={c.deliveredCount} good hint="Confirmed by the receiving server (provider webhook)" />
            : <Metric label="Delivered" value="n/a" hint={c.channel === 'SMS' ? 'The SMS gateways do not report delivery' : 'Delivery tracking is not enabled for this provider'} />}
          <Metric label="Bounced / spam" value={c.bouncedCount} bad={c.bouncedCount > 0} />
          <Metric label="Failed" value={c.failedCount} bad={c.failedCount > 0} />
          <Metric label="Pending" value={c.pendingCount} />
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-1 text-xs text-gray-600 sm:grid-cols-2">
          <Row k="Excluded before sending" v={c.excludedCount.toLocaleString()} />
          <Row k="Confirmed" v={fmtDate(c.confirmedAt)} />
          <Row k="Started" v={fmtDate(c.startedAt)} />
          <Row k="Finished" v={fmtDate(c.completedAt)} />
          {c.channel === 'SMS' && <Row k="SMS" v={`${c.smsSegments} segment(s) per recipient · ${c.smsEncoding === 'UCS-2' ? 'Unicode' : 'GSM-7'} · ${c.smsSegmentsSent?.toLocaleString() ?? 0} used${c.smsCostNpr != null ? ` · Rs. ${c.smsCostNpr.toLocaleString()}` : ''}`} />}
          <Row k="Provider latency" v={c.avgLatencyMs != null ? `avg ${c.avgLatencyMs} ms · max ${c.maxLatencyMs} ms` : '—'} />
        </dl>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className={`${cardCls} p-5`}>
          <h3 className="mb-2 text-sm font-semibold text-gray-900">Content</h3>
          {c.subject && <p className="mb-2 text-sm"><span className="text-gray-500">Subject:</span> <b>{c.subject}</b></p>}
          <ContentPreview c={c} />
        </div>
        <div className={`${cardCls} p-5`}>
          <h3 className="mb-2 text-sm font-semibold text-gray-900">Audience</h3>
          <ul className="space-y-1 text-sm text-gray-700">
            {c.audienceFilters.segments.map((s, i) => <li key={i}>• All {s.type === 'CREATOR' ? 'creators' : 'businesses'} — {describeFilters(s.filters)}</li>)}
            {c.audienceFilters.includeUserIds.length > 0 && <li>• {c.audienceFilters.includeUserIds.length} picked individually</li>}
            {c.audienceFilters.excludeUserIds.length > 0 && <li>• {c.audienceFilters.excludeUserIds.length} removed individually</li>}
          </ul>
          {c.errors.length > 0 && (<>
            <h3 className="mb-2 mt-4 text-sm font-semibold text-gray-900">Failure & exclusion reasons</h3>
            <ul className="space-y-1 text-xs text-gray-600">{c.errors.map((e) => <li key={e.code} className="flex justify-between"><span>{e.label}</span><b className="tabular-nums">{e.count}</b></li>)}</ul>
          </>)}
        </div>
      </div>

      <Deliveries id={id} channel={c.channel} refreshKey={`${c.sentCount}-${c.deliveredCount}-${c.failedCount}-${c.pendingCount}`} />
    </div>
  );
}

function ContentPreview({ c }: { c: BulkCampaignDetail }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    if (c.channel !== 'EMAIL' || !c.subject) return;
    api.admin.bulkMessaging.preview({ purpose: c.purpose, subject: c.subject, content: c.content }).then((r) => setHtml(r.data.html)).catch(() => setHtml(null));
  }, [c.id, c.channel]); // eslint-disable-line react-hooks/exhaustive-deps
  if (c.channel === 'SMS') return <p className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-800">{c.content}</p>;
  return html ? <iframe title="Email content" sandbox="" srcDoc={html} className="h-96 w-full rounded-lg border border-gray-200" /> : <div className="h-40 animate-pulse rounded-lg bg-gray-100" />;
}

function Deliveries({ id, channel, refreshKey }: { id: string; channel: 'EMAIL' | 'SMS'; refreshKey: string }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const req = useMemo(() => ({ page, limit: 25, status: status || undefined, q: query || undefined }), [page, status, query]);
  const list = useApi(() => api.admin.bulkMessaging.recipients(id, req));
  useEffect(() => { list.refetch(); }, [req, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = list.data?.data.items ?? [];
  const pg = list.data?.data.pagination;
  return (
    <div className={`${cardCls} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 p-4">
        <h3 className="mr-auto text-sm font-semibold text-gray-900">Recipients</h3>
        <form className="relative" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); setPage(1); }}>
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, address, message ID" className={`${inputCls} w-60 pl-8 text-xs`} />
        </form>
        <select className={selectCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Delivery status">
          <option value="">Any status</option>
          {(Object.keys(RECIPIENT_STATUS) as BulkRecipientStatus[]).filter((s) => channel === 'EMAIL' || !['DELIVERED', 'BOUNCED', 'COMPLAINED'].includes(s)).map((s) => <option key={s} value={s}>{RECIPIENT_STATUS[s].label}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
            <tr>{['Recipient', 'Destination', 'Status', 'Attempts', 'Sent', channel === 'EMAIL' ? 'Delivered' : null, 'Provider message ID', 'Reason'].filter(Boolean).map((h) => <th key={h!} className="whitespace-nowrap px-3 py-2.5 text-left font-semibold first:pl-4">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.length === 0 ? <tr><td colSpan={8} className="px-4 py-10 text-center text-gray-400">{list.loading ? 'Loading…' : 'No recipients match.'}</td></tr>
              : rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5"><div className="font-medium text-gray-900">{r.name ?? '—'}</div><div className="text-[11px] text-gray-400">{r.recipientType === 'CREATOR' ? 'Creator' : 'Business'}</div></td>
                  <td className="px-3 py-2.5 text-xs text-gray-600">{r.destination ?? '—'}</td>
                  <td className="px-3 py-2.5"><Pill cls={RECIPIENT_STATUS[r.status].cls} title={RECIPIENT_STATUS[r.status].hint}>{RECIPIENT_STATUS[r.status].label}</Pill>
                    {r.status === 'PENDING' && r.nextAttemptAt && <div className="mt-0.5 text-[10px] text-gray-400">retry {fmtDate(r.nextAttemptAt)}</div>}</td>
                  <td className="px-3 py-2.5 text-xs tabular-nums">{r.attemptCount}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-gray-500">{fmtDate(r.sentAt)}</td>
                  {channel === 'EMAIL' && <td className="whitespace-nowrap px-3 py-2.5 text-xs text-gray-500">{fmtDate(r.deliveredAt)}</td>}
                  <td className="max-w-[180px] truncate px-3 py-2.5 font-mono text-[11px] text-gray-400" title={r.providerMessageId ?? ''}>{r.providerMessageId ?? '—'}</td>
                  <td className="max-w-xs px-3 py-2.5 text-xs text-gray-600">{r.errorMessage ?? r.errorCode ?? '—'}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {pg && <div className="px-4 pb-4"><Pagination page={pg.page} totalPages={pg.totalPages} total={pg.total} limit={pg.limit} onChange={setPage} /></div>}
    </div>
  );
}

function ActionBtn({ icon: Icon, children, danger, ...p }: { icon: React.ElementType; children: React.ReactNode; danger?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" {...p} className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium disabled:opacity-50 ${danger ? 'bg-red-50 text-red-700 hover:bg-red-100' : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
      <Icon size={15} /> {children}
    </button>
  );
}
function Metric({ label, value, hint, good, bad }: { label: string; value: number | string; hint?: string; good?: boolean; bad?: boolean }) {
  return (
    <div title={hint} className="rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${good ? 'text-emerald-700' : bad ? 'text-red-600' : 'text-gray-900'}`}>{typeof value === 'number' ? value.toLocaleString() : value}</p>
    </div>
  );
}
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3 border-b border-gray-50 py-1"><dt className="text-gray-500">{k}</dt><dd className="text-right">{v}</dd></div>;
}
