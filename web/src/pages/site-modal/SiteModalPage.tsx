import { useEffect, useState } from 'react';
import { CheckCircle, Eye, Loader2, Save } from 'lucide-react';
import { api } from '../../lib/api';
import { PageHeader } from '../../components/PageHeader';
import { RichTextEditor } from '../../app/ui/RichTextEditor';
import { confirmImageUpload } from '../../app/ui/uploadPreview';
import { FieldError, FormErrorBanner } from '../../app/ui/FieldError';
import { AnnouncementDialog } from '../landing/components/LaunchAnnouncementModal';

const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024;
const TITLE_MAX = 150;

/**
 * Admin → Messaging → Modal Message: the popup shown on the public landing
 * page. Off = nobody sees it. Each save bumps the version, so visitors who
 * closed the previous message see the edited one once.
 */
export function SiteModalPage() {
  const [enabled, setEnabled] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.admin.siteModal()
      .then((res) => {
        if (cancelled) return;
        setEnabled(res.data.enabled);
        setTitle(res.data.title);
        setBody(res.data.body);
        setUpdatedAt(res.data.updatedAt);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message || 'Failed to load the modal message.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // Title/body are only required while the modal is switched on.
  const titleError = enabled && !title.trim() ? 'Title is required to turn the modal on.' : title.length > TITLE_MAX ? `Keep the title under ${TITLE_MAX} characters.` : '';
  const bodyError = enabled && !body.trim() ? 'Body is required to turn the modal on.' : '';

  async function uploadImage(file: File): Promise<string> {
    if (!ALLOWED_TYPES.includes(file.type)) throw new Error('Use a JPG, PNG or WebP image.');
    if (file.size > MAX_SIZE_BYTES) throw new Error('Images must be 5 MB or smaller.');
    if (!(await confirmImageUpload(file))) throw new Error('Upload cancelled.');
    const res = await api.admin.uploadSiteModalImage(file);
    return res.data.url;
  }

  async function save(nextEnabled = enabled) {
    setSubmitted(true);
    const needsContent = nextEnabled && (!title.trim() || !body.trim());
    if (needsContent || title.length > TITLE_MAX) {
      if (nextEnabled !== enabled) setEnabled(nextEnabled);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await api.admin.saveSiteModal({ enabled: nextEnabled, title: title.trim(), body });
      setEnabled(res.data.enabled);
      setUpdatedAt(res.data.updatedAt);
      setSaved(true);
      setSubmitted(false);
      setTimeout(() => setSaved(false), 3000);
    } catch (e) {
      setError((e as Error).message || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeader title="Modal Message" />
        <div className="max-w-3xl h-80 rounded-2xl border border-gray-200 bg-white adm-card animate-pulse" />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Modal Message"
        subtitle="A popup shown to visitors on the kolab.com.np home page while it's switched on."
      />

      <div className="max-w-3xl space-y-5">
        {/* Visibility toggle — saves immediately so turning it off is one click. */}
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-gray-200 bg-white p-5 adm-card">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Show modal on the website</h3>
            <p className="mt-0.5 text-xs text-gray-500">
              {enabled ? 'On: visitors see this message when they open the home page.' : 'Off: the modal is hidden from everyone.'}
              {updatedAt && <> · Last saved {new Date(updatedAt).toLocaleString()}</>}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Show modal on the website"
            disabled={saving}
            onClick={() => void save(!enabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${enabled ? 'bg-indigo-600' : 'bg-gray-300'}`}
          >
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5 adm-card">
          <div className="mb-4">
            <label htmlFor="site-modal-title" className="mb-1.5 block text-xs font-medium text-gray-600">
              Title {enabled && <span className="text-red-500">*</span>}
            </label>
            <input
              id="site-modal-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={TITLE_MAX + 20}
              placeholder="e.g. Kolab is live on the App Store"
              aria-invalid={submitted && !!titleError}
              className={`w-full rounded-lg border px-3 py-2 text-sm transition focus:border-transparent focus:outline-none focus:ring-2 focus:ring-indigo-500 ${submitted && titleError ? 'border-red-400' : 'border-gray-200'}`}
            />
            {submitted && <FieldError message={titleError} />}
          </div>

          <RichTextEditor
            label={enabled ? 'Body *' : 'Body'}
            value={body}
            onChange={setBody}
            placeholder="Write the message. Use the image button (or paste / drop an image) to add pictures."
            hint="Bold, headings, lists, links and images are supported."
            error={submitted ? bodyError : undefined}
            minHeight={220}
            enableLinks
            onUploadImage={uploadImage}
          />
        </div>

        <FormErrorBanner message={error} />

        <div className="flex items-center justify-end gap-3">
          {saved && (
            <span className="flex items-center gap-1.5 text-sm text-green-600">
              <CheckCircle size={15} /> Saved
            </span>
          )}
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            disabled={!title.trim() && !body.trim()}
            className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-50"
          >
            <Eye size={15} /> Preview
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            Save changes
          </button>
        </div>
      </div>

      <AnnouncementDialog open={previewOpen} title={title} body={body} onClose={() => setPreviewOpen(false)} />
    </div>
  );
}
