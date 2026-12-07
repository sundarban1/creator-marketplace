import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Eye, FlaskConical, Mail, Megaphone, MessageSquare, Monitor, Save, Send, ShieldCheck, Smartphone, X } from 'lucide-react';
import { api, type BulkAudience, type BulkChannel, type BulkOptions, type BulkPurpose, type BulkValidation } from '../../lib/api';
import { Modal } from '../../app/ui/Modal';
import { alertDialog, confirmDialog } from '../../app/ui/confirmDialog';
import { Pagination } from '../../components/Pagination';
import { EmailEditor } from './EmailEditor';
import { RecipientPicker } from './RecipientPicker';
import { analyzeSms } from './smsEncoding';
import { cardCls, emptyAudience, errMessage, inputCls, Pill } from './shared';

const SUBJECT_MAX = 200;
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const stripHtml = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export function ComposeTab({ options, draftId, onDraftConsumed }: { options: BulkOptions | null; draftId: string | null; onDraftConsumed: () => void }) {
  const navigate = useNavigate();
  const [channel, setChannel] = useState<BulkChannel>('EMAIL');
  const [purpose, setPurpose] = useState<BulkPurpose>('ANNOUNCEMENT');
  const [title, setTitle] = useState('');
  // Separate drafts per channel: switching never discards what was written.
  const [email, setEmail] = useState({ subject: '', html: '' });
  const [sms, setSms] = useState('');
  const [audience, setAudience] = useState<BulkAudience>(emptyAudience);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [scheduleOn, setScheduleOn] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');
  const [attempted, setAttempted] = useState(false);
  // One key per compose session: a double-click or a retry after a timeout
  // hits the same campaign on the server instead of creating a second one.
  const idemKey = useRef(newKey());

  // ── Load a draft ──
  useEffect(() => {
    if (!draftId) return;
    api.admin.bulkMessaging.campaign(draftId).then((r) => {
      const d = r.data;
      if (d.status !== 'DRAFT') return;
      setSavedDraftId(d.id); setChannel(d.channel); setPurpose(d.purpose); setTitle(d.title === 'Untitled message' ? '' : d.title);
      if (d.channel === 'EMAIL') setEmail({ subject: d.subject ?? '', html: d.content ?? '' }); else setSms(d.content ?? '');
      if (d.audienceFilters) setAudience({ ...emptyAudience(), ...d.audienceFilters });
    }).catch((e) => void alertDialog({ title: 'Could not load draft', message: errMessage(e) })).finally(onDraftConsumed);
  }, [draftId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Live selected count (server-side, debounced) ──
  const [count, setCount] = useState<{ total: number; creators: number; businesses: number } | null>(null);
  const [countLoading, setCountLoading] = useState(false);
  const audienceKey = JSON.stringify(audience);
  useEffect(() => {
    setCountLoading(true);
    const t = setTimeout(() => {
      api.admin.bulkMessaging.audienceSummary(audience).then((r) => setCount(r.data)).catch(() => setCount(null)).finally(() => setCountLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [audienceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Validation (eligibility) ──
  const [validation, setValidation] = useState<BulkValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationKey, setValidationKey] = useState('');
  const [exPage, setExPage] = useState(1);
  const [exReason, setExReason] = useState('');
  const currentKey = `${channel}|${purpose}|${audienceKey}|${channel === 'SMS' ? sms : ''}`;
  const validationStale = !!validation && validationKey !== currentKey;

  async function runValidation(page = 1, reason = exReason): Promise<BulkValidation | null> {
    setValidating(true);
    try {
      const r = await api.admin.bulkMessaging.validate({ channel, purpose, audience, content: channel === 'SMS' ? sms : undefined, exclusionsPage: page, exclusionReason: reason || undefined });
      setValidation(r.data); setValidationKey(currentKey); setExPage(page);
      return r.data;
    } catch (e) {
      void alertDialog({ title: 'Validation failed', message: errMessage(e) });
      return null;
    } finally { setValidating(false); }
  }

  // ── Content checks (client-side mirror; the server is authoritative) ──
  const smsInfo = useMemo(() => analyzeSms(sms.replace(/\r\n?/g, '\n').trim()), [sms]);
  const maxSeg = options?.capabilities.smsMaxSegments ?? 5;
  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (channel === 'EMAIL') {
      const s = email.subject.trim();
      if (!s) e.subject = 'Subject is required';
      else if (s.length > SUBJECT_MAX) e.subject = `At most ${SUBJECT_MAX} characters`;
      if (!stripHtml(email.html)) e.body = 'Write a message';
    } else {
      if (!sms.trim()) e.sms = 'Write a message';
      else if (/<\/?[a-z][^>]*>/i.test(sms)) e.sms = 'SMS must be plain text — remove the HTML tags';
      else if (smsInfo.segments > maxSeg) e.sms = `Too long: ${smsInfo.segments} segments (max ${maxSeg}). Shorten the message.`;
    }
    if (!count?.total) e.audience = 'Select at least one recipient';
    if (scheduleOn && (!scheduleAt || new Date(scheduleAt).getTime() < Date.now())) e.schedule = 'Pick a future date and time';
    return e;
  }, [channel, email, sms, smsInfo, maxSeg, count, scheduleOn, scheduleAt]);
  const show = (k: string) => (attempted ? errors[k] : undefined);

  const compose = () => ({
    channel, purpose, title: title.trim() || undefined,
    subject: channel === 'EMAIL' ? email.subject.trim() : undefined,
    content: channel === 'EMAIL' ? email.html : sms,
  });
  const provider = channel === 'EMAIL' ? options?.capabilities.email : options?.capabilities.sms;

  // ── Preview / test ──
  const [preview, setPreview] = useState<{ subject: string; html: string; sampleName: string } | null>(null);
  const [previewWidth, setPreviewWidth] = useState<'desktop' | 'mobile'>('desktop');
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);

  async function openPreview() {
    setAttempted(true);
    if (errors.subject || errors.body) return;
    try {
      const r = await api.admin.bulkMessaging.preview({ purpose, subject: email.subject, content: email.html });
      setPreview(r.data);
    } catch (e) { void alertDialog({ title: 'Preview failed', message: errMessage(e) }); }
  }

  async function sendTest() {
    setAttempted(true);
    if (channel === 'EMAIL' ? errors.subject || errors.body : errors.sms) return;
    if (channel === 'SMS' && !testTo.trim()) { void alertDialog({ title: 'Test number needed', message: 'Enter the Nepal mobile number to send the test SMS to.' }); return; }
    setTesting(true);
    try {
      const r = await api.admin.bulkMessaging.test({ ...compose(), to: testTo.trim() || undefined });
      void alertDialog({ title: 'Test sent', message: `Sent to ${r.data.to} via ${r.data.provider}. It isn't part of any campaign and doesn't count towards statistics.` });
    } catch (e) { void alertDialog({ title: 'Test failed', message: errMessage(e) }); } finally { setTesting(false); }
  }

  // ── Drafts ──
  const [savingDraft, setSavingDraft] = useState(false);
  async function saveDraft() {
    setSavingDraft(true);
    try {
      const r = await api.admin.bulkMessaging.saveDraft({ ...compose(), id: savedDraftId ?? undefined, audience });
      setSavedDraftId(r.data.id);
      void alertDialog({ title: 'Draft saved', message: 'Find it under Drafts to continue later.' });
    } catch (e) { void alertDialog({ title: 'Could not save draft', message: errMessage(e) }); } finally { setSavingDraft(false); }
  }

  // ── Review & send ──
  const [reviewOpen, setReviewOpen] = useState(false);
  const [sending, setSending] = useState(false);

  async function openReview() {
    setAttempted(true);
    if (Object.keys(errors).length) {
      document.querySelector('[data-error="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const v = await runValidation(1, '');
    if (!v) return;
    if (!v.summary.valid) { void alertDialog({ title: 'No eligible recipients', message: 'Every selected recipient was excluded. Check the exclusion reasons in step 4.' }); return; }
    setReviewOpen(true);
  }

  async function confirmAndSend() {
    if (!validation || sending) return;
    const n = validation.summary.valid;
    const when = scheduleOn ? ` on ${new Date(scheduleAt).toLocaleString()}` : '';
    const ok = await confirmDialog({
      title: scheduleOn ? 'Schedule this message?' : 'Send this message?',
      message: `You're about to ${scheduleOn ? 'schedule' : 'send'} this ${channel === 'EMAIL' ? 'email' : 'SMS'} to ${n.toLocaleString()} recipient${n === 1 ? '' : 's'}${when}. This action cannot be undone. Do you want to continue?`,
      confirmLabel: scheduleOn ? 'Schedule' : 'Confirm & Send',
      tone: 'warning',
    });
    if (!ok) return;
    setSending(true);
    try {
      const r = await api.admin.bulkMessaging.confirm({
        ...compose(), audience, idempotencyKey: idemKey.current, draftId: savedDraftId ?? undefined,
        scheduledAt: scheduleOn ? new Date(scheduleAt).toISOString() : null,
      });
      idemKey.current = newKey();
      navigate(`/admin/bulk-messaging/campaigns/${r.data.campaign.id}`);
    } catch (e) {
      void alertDialog({ title: 'Not sent', message: errMessage(e) });
    } finally { setSending(false); }
  }

  const smsTotal = validation?.summary.valid != null ? smsInfo.segments * validation.summary.valid : null;
  const costPer = options?.capabilities.smsCostPerSegment ?? null;

  return (
    <div className="space-y-5">
      {/* 1. Channel */}
      <Section n={1} title="Message channel">
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="Channel" className="inline-flex rounded-xl bg-gray-100 p-1">
            {([['EMAIL', Mail, 'Email'], ['SMS', MessageSquare, 'SMS']] as const).map(([c, Icon, label]) => (
              <button key={c} role="tab" aria-selected={channel === c} type="button" onClick={() => setChannel(c)}
                className={`inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-medium transition ${channel === c ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>
                <Icon size={15} /> {label}
              </button>
            ))}
          </div>
          {provider ? (
            <span className="text-xs text-gray-500">Provider: <b className="text-gray-700">{provider.provider}</b>{!provider.reportsDelivery && ' · reports “sent” (accepted) only, no delivery confirmation'}</span>
          ) : options && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600"><AlertTriangle size={13} /> No {channel === 'EMAIL' ? 'email provider' : 'SMS gateway'} is configured — sending is unavailable.</span>
          )}
        </div>
        <p className="mt-2 text-xs text-gray-500">Your recipient selection and both drafts are kept when you switch channels.</p>
      </Section>

      {/* 2. Recipients */}
      <Section n={2} title="Recipients" error={show('audience')}>
        <RecipientPicker audience={audience} onChange={setAudience} options={options} selectedCount={count} countLoading={countLoading} />
      </Section>

      {/* 3. Message */}
      <Section n={3} title="Message">
        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          <PurposeCard active={purpose === 'ANNOUNCEMENT'} onClick={() => setPurpose('ANNOUNCEMENT')} icon={ShieldCheck} title="Service announcement"
            body="Essential account or platform information. Sent even to people who opted out of promotions." />
          <PurposeCard active={purpose === 'MARKETING'} onClick={() => setPurpose('MARKETING')} icon={Megaphone} title="Promotional"
            body="Offers, news, campaigns. Skips anyone who opted out; emails include an unsubscribe link." />
        </div>
        <label className="mb-4 block text-xs font-semibold text-gray-700">Internal name <span className="font-normal text-gray-400">(optional, shown in history)</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. December creator newsletter" className={`${inputCls} mt-1 w-full`} />
        </label>

        {channel === 'EMAIL' ? (
          <div className="space-y-4">
            <div data-error={!!show('subject')}>
              <div className="mb-1 flex items-baseline justify-between">
                <label htmlFor="bm-subject" className="text-xs font-semibold text-gray-700">Subject <span className="text-red-500">*</span></label>
                <span className={`text-[11px] tabular-nums ${email.subject.trim().length > SUBJECT_MAX ? 'font-semibold text-red-600' : 'text-gray-400'}`}>{email.subject.trim().length} / {SUBJECT_MAX}</span>
              </div>
              <input id="bm-subject" value={email.subject} onChange={(e) => setEmail((v) => ({ ...v, subject: e.target.value.replace(/[\r\n]+/g, ' ') }))}
                placeholder="What's this email about?" className={`${inputCls} w-full ${show('subject') ? 'border-red-400' : ''}`} />
              {show('subject') && <p className="mt-1 text-[13px] font-medium text-red-600">{show('subject')}</p>}
            </div>
            <div data-error={!!show('body')}>
              <p className="mb-1 text-xs font-semibold text-gray-700">Message <span className="text-red-500">*</span></p>
              <EmailEditor value={email.html} onChange={(html) => setEmail((v) => ({ ...v, html }))} error={show('body')} placeholder="Write your message…" />
              <p className="mt-1.5 text-[11px] text-gray-500">
                Personalize with <code className="rounded bg-gray-100 px-1">{'{{name}}'}</code> or <code className="rounded bg-gray-100 px-1">{'{{first_name}}'}</code> (falls back to “there”).
                The Kolab header, footer and {purpose === 'MARKETING' ? 'unsubscribe link' : 'contact details'} are added automatically.
              </p>
            </div>
          </div>
        ) : (
          <div data-error={!!show('sms')}>
            <div className="mb-1 flex items-baseline justify-between">
              <label htmlFor="bm-sms" className="text-xs font-semibold text-gray-700">SMS message <span className="text-red-500">*</span></label>
            </div>
            <textarea id="bm-sms" value={sms} onChange={(e) => setSms(e.target.value)} rows={5} placeholder="Plain text only…"
              className={`w-full rounded-xl border bg-white px-3 py-2.5 text-[15px] leading-relaxed text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-200 ${show('sms') ? 'border-red-400' : 'border-gray-200'}`} />
            {show('sms') && <p className="mt-1 text-[13px] font-medium text-red-600">{show('sms')}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Message length" value={`${smsInfo.characters} characters`} />
              <Stat label="Encoding" value={smsInfo.encoding === 'UCS-2' ? 'Unicode' : 'GSM-7'} />
              <Stat label="Estimated segments" value={String(smsInfo.segments)} warn={smsInfo.segments > 1} />
              <Stat label="Left in this segment" value={smsInfo.segments ? String(smsInfo.remainingInSegment) : '—'} />
            </div>
            {smsInfo.segments > 1 && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle size={13} className="mt-0.5 shrink-0" />
                This message is {smsInfo.segments} SMS segments ({smsInfo.perSegment} {smsInfo.encoding === 'UCS-2' ? 'units' : 'characters'} each); every recipient is billed {smsInfo.segments}×.
              </p>
            )}
            {smsInfo.encoding === 'UCS-2' && smsInfo.unicodeChars.length > 0 && (
              <p className="mt-1 text-xs text-gray-500">Unicode (70 per SMS) because of: {smsInfo.unicodeChars.slice(0, 12).map((c) => <code key={c} className="mx-0.5 rounded bg-gray-100 px-1">{c === ' ' ? '␠' : c}</code>)}{smsInfo.unicodeChars.length > 12 && '…'}</p>
            )}
            {count?.total ? (
              <p className="mt-1 text-xs text-gray-500">Estimated total: {smsInfo.segments} × {(validation?.summary.valid ?? count.total).toLocaleString()} {validation ? 'valid' : 'selected'} recipients = <b>{(smsInfo.segments * (validation?.summary.valid ?? count.total)).toLocaleString()} SMS</b>
                {costPer != null && <> · ≈ Rs. {(smsInfo.segments * (validation?.summary.valid ?? count.total) * costPer).toLocaleString(undefined, { maximumFractionDigits: 2 })}</>}
              </p>
            ) : null}
            {purpose === 'MARKETING' && <p className="mt-1 text-xs text-gray-500">Promotional SMS skips recipients who opted out of promotional SMS.</p>}
          </div>
        )}
      </Section>

      {/* 4. Preview & validation */}
      <Section n={4} title="Preview & validation">
        <div className="flex flex-wrap items-end gap-2">
          {channel === 'EMAIL' && (
            <button type="button" onClick={openPreview} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:border-indigo-300 hover:text-indigo-700">
              <Eye size={15} /> Preview email
            </button>
          )}
          <div className="flex items-end gap-2">
            <label className="text-xs font-semibold text-gray-700">Send a test to
              <input value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={channel === 'EMAIL' ? 'your admin email (default)' : '98XXXXXXXX'}
                className={`${inputCls} mt-1 block w-60`} />
            </label>
            <button type="button" onClick={sendTest} disabled={testing || !provider} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50">
              <FlaskConical size={15} /> {testing ? 'Sending…' : `Send test ${channel === 'EMAIL' ? 'email' : 'SMS'}`}
            </button>
          </div>
          <button type="button" onClick={() => runValidation(1, '')} disabled={validating || !count?.total} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-gray-900 px-3 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-40">
            <CheckCircle2 size={15} /> {validating ? 'Checking…' : validation ? 'Re-check recipients' : 'Check recipients'}
          </button>
        </div>

        {validationStale && <p className="mt-3 text-xs font-medium text-amber-700">Selection, channel or message changed since this check — re-check before sending.</p>}
        {validation && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Total selected" value={validation.summary.totalSelected.toLocaleString()} />
              <Stat label="Valid recipients" value={validation.summary.valid.toLocaleString()} good />
              <Stat label="Excluded" value={validation.summary.excluded.toLocaleString()} warn={validation.summary.excluded > 0} />
              {validation.sms ? <Stat label="Total SMS" value={`${validation.sms.totalSegments.toLocaleString()}${validation.sms.estimatedCostNpr != null ? ` · Rs. ${validation.sms.estimatedCostNpr.toLocaleString()}` : ''}`} />
                : <Stat label="Creators / businesses" value={`${validation.summary.validCreators.toLocaleString()} / ${validation.summary.validBusinesses.toLocaleString()}`} />}
            </div>
            {validation.summary.excluded > 0 && (
              <div className={`${cardCls} overflow-hidden`}>
                <div className="flex flex-wrap gap-1.5 border-b border-gray-100 p-3">
                  <button type="button" onClick={() => { setExReason(''); void runValidation(1, ''); }} className={`rounded-full px-2.5 py-1 text-xs ${!exReason ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600'}`}>All excluded ({validation.summary.excluded})</button>
                  {Object.entries(validation.summary.byReason).map(([k, n]) => (
                    <button key={k} type="button" onClick={() => { setExReason(k); void runValidation(1, k); }}
                      className={`rounded-full px-2.5 py-1 text-xs ${exReason === k ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                      {validation.reasonLabels[k] ?? k} ({n})
                    </button>
                  ))}
                </div>
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-gray-100">
                    {validation.exclusions.items.map((x) => (
                      <tr key={x.userId}>
                        <td className="px-4 py-2 font-medium text-gray-800">{x.name ?? '—'}</td>
                        <td className="px-3 py-2 text-xs text-gray-500">{x.type === 'CREATOR' ? 'Creator' : 'Business'}</td>
                        <td className="px-3 py-2 text-xs text-gray-600">{x.destination ?? '—'}</td>
                        <td className="px-3 py-2"><Pill cls="bg-gray-100 text-gray-600">{x.reasonLabel}</Pill></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="px-3 pb-3">
                  <Pagination page={exPage} totalPages={validation.exclusions.pagination.totalPages} total={validation.exclusions.pagination.total} limit={validation.exclusions.pagination.limit} onChange={(p) => void runValidation(p)} />
                </div>
              </div>
            )}
          </div>
        )}
      </Section>

      {/* 5. Confirm */}
      <Section n={5} title="Confirm & send">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={scheduleOn} onChange={(e) => setScheduleOn(e.target.checked)} className="h-4 w-4 accent-indigo-600" /> Send later
          </label>
          {scheduleOn && (
            <div data-error={!!show('schedule')}>
              <input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} className={`${inputCls} ${show('schedule') ? 'border-red-400' : ''}`} aria-label="Send at" />
              {show('schedule') && <p className="mt-1 text-[13px] font-medium text-red-600">{show('schedule')}</p>}
            </div>
          )}
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={saveDraft} disabled={savingDraft} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              <Save size={15} /> {savingDraft ? 'Saving…' : savedDraftId ? 'Update draft' : 'Save draft'}
            </button>
            <button type="button" onClick={openReview} disabled={validating || !provider} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
              <Send size={15} /> Review & send
            </button>
          </div>
        </div>
        {attempted && Object.keys(errors).length > 0 && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">Fix the highlighted fields before sending: {Object.values(errors).join(' · ')}</p>
        )}
      </Section>

      {/* Email preview */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Email preview">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide text-gray-400">Subject</p>
                <p className="truncate font-semibold text-gray-900">{preview.subject}</p>
              </div>
              <div className="inline-flex rounded-lg bg-gray-100 p-0.5">
                <button type="button" onClick={() => setPreviewWidth('desktop')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs ${previewWidth === 'desktop' ? 'bg-white shadow-sm' : 'text-gray-500'}`}><Monitor size={13} /> Desktop</button>
                <button type="button" onClick={() => setPreviewWidth('mobile')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs ${previewWidth === 'mobile' ? 'bg-white shadow-sm' : 'text-gray-500'}`}><Smartphone size={13} /> Mobile</button>
              </div>
              <button type="button" onClick={() => setPreview(null)} className="inline-flex items-center gap-1 rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-medium text-white"><X size={13} /> Back to editing</button>
            </div>
            <div className="flex-1 overflow-auto bg-gray-100 p-4">
              {/* sandbox="" → no scripts, no navigation from inside the preview */}
              <iframe title="Email preview" sandbox="" srcDoc={preview.html}
                className="mx-auto block h-[70vh] rounded-lg border border-gray-200 bg-white transition-[width]"
                style={{ width: previewWidth === 'desktop' ? '100%' : 375 }} />
            </div>
            <p className="border-t border-gray-100 px-5 py-2 text-[11px] text-gray-400">Rendered exactly as sent, with sample name “{preview.sampleName}”.</p>
          </div>
        </div>
      )}

      {/* Review */}
      <Modal open={reviewOpen} onClose={() => !sending && setReviewOpen(false)} title="Review campaign" size="lg"
        footer={(
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReviewOpen(false)} disabled={sending} className="h-10 rounded-lg border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50">Back to edit</button>
            <button type="button" onClick={confirmAndSend} disabled={sending || validationStale} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
              <Send size={15} /> {sending ? 'Sending…' : scheduleOn ? 'Confirm & schedule' : 'Confirm & Send'}
            </button>
          </div>
        )}>
        {validation && (
          <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-gray-500">Channel</dt><dd className="font-medium">{channel === 'EMAIL' ? 'Email' : 'SMS'} · {purpose === 'MARKETING' ? 'Promotional' : 'Service announcement'}</dd>
            {channel === 'EMAIL' && (<><dt className="text-gray-500">Subject</dt><dd className="font-medium">{email.subject.trim()}</dd></>)}
            <dt className="text-gray-500">Message</dt>
            <dd className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-50 p-2 text-gray-700">{channel === 'EMAIL' ? stripHtml(email.html).slice(0, 600) : sms.trim()}</dd>
            <dt className="text-gray-500">Recipient types</dt><dd>{[validation.summary.validCreators && 'Creators', validation.summary.validBusinesses && 'Businesses'].filter(Boolean).join(' + ') || '—'}</dd>
            <dt className="text-gray-500">Total selected</dt><dd>{validation.summary.totalSelected.toLocaleString()}</dd>
            <dt className="text-gray-500">Valid recipients</dt><dd className="font-semibold text-emerald-700">{validation.summary.valid.toLocaleString()}</dd>
            <dt className="text-gray-500">Excluded</dt><dd>{validation.summary.excluded.toLocaleString()}</dd>
            {channel === 'SMS' && (<>
              <dt className="text-gray-500">SMS per recipient</dt><dd>{smsInfo.segments} ({smsInfo.encoding === 'UCS-2' ? 'Unicode' : 'GSM-7'})</dd>
              <dt className="text-gray-500">Total SMS</dt><dd>{smsTotal?.toLocaleString()}{costPer != null && smsTotal != null && ` · ≈ Rs. ${(smsTotal * costPer).toLocaleString(undefined, { maximumFractionDigits: 2 })}`}</dd>
            </>)}
            <dt className="text-gray-500">When</dt><dd>{scheduleOn ? new Date(scheduleAt).toLocaleString() : 'Immediately (in the background)'}</dd>
          </dl>
        )}
        <p className="mt-4 text-xs text-gray-500">The audience is frozen when you confirm; eligibility is checked again on the server before anything is queued.</p>
      </Modal>
    </div>
  );
}

function Section({ n, title, error, children }: { n: number; title: string; error?: string; children: React.ReactNode }) {
  return (
    <section className={`${cardCls} p-5`} data-error={!!error}>
      <h2 className="mb-4 flex items-center gap-2.5 text-[15px] font-semibold text-gray-900">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">{n}</span>{title}
      </h2>
      {children}
      {error && <p className="mt-3 text-[13px] font-medium text-red-600">{error}</p>}
    </section>
  );
}

function PurposeCard({ active, onClick, icon: Icon, title, body }: { active: boolean; onClick: () => void; icon: React.ElementType; title: string; body: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`flex gap-3 rounded-xl border p-3 text-left transition ${active ? 'border-indigo-400 bg-indigo-50/60 ring-1 ring-indigo-200' : 'border-gray-200 hover:border-gray-300'}`}>
      <Icon size={18} className={active ? 'text-indigo-600' : 'text-gray-400'} />
      <span><span className="block text-sm font-semibold text-gray-900">{title}</span><span className="block text-xs text-gray-500">{body}</span></span>
    </button>
  );
}

function Stat({ label, value, warn, good }: { label: string; value: string; warn?: boolean; good?: boolean }) {
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`text-sm font-semibold tabular-nums ${warn ? 'text-amber-700' : good ? 'text-emerald-700' : 'text-gray-900'}`}>{value}</p>
    </div>
  );
}
