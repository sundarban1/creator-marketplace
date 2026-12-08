import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, type PublicSiteModal } from '../../../lib/api';
import { MarkdownText } from '../../../app/ui/MarkdownText';

// The home-page announcement modal. Its content used to be the hard-coded
// launch lucky-draw copy (see git history); it now comes from
// Admin → Messaging → Modal Message, and is shown only while that toggle is on.

const SHOW_DELAY_MS = 900;
// Set by "Don't show again": once saved in this browser, the modal never shows
// here again (whatever the admin posts later).
const HIDDEN_KEY = 'kolab.siteModal.hidden';

/** The modal shell + admin content. Presentational: the admin page's Preview
 *  renders it too, so it doesn't depend on the landing-page providers. */
export function AnnouncementDialog({
  open, title, body, onClose, onDontShowAgain,
}: {
  open: boolean;
  title: string;
  body: string;
  onClose: () => void;
  /** Shows the small "Don't show again" button next to Close. */
  onDontShowAgain?: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          data-lenis-prevent
          className="fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(10,10,15,0.55)] p-3 backdrop-blur-sm sm:p-4"
          onClick={onClose}
        >
          <motion.div
            ref={panelRef}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="launch-announcement-title"
            tabIndex={-1}
            className="relative flex max-h-[90vh] w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[24px] border border-ink/10 bg-white text-left shadow-2xl outline-none sm:max-h-[85vh] sm:w-[calc(100vw-40px)] sm:max-w-[600px] sm:rounded-[28px] dark:border-white/10 dark:bg-ink-elevated"
          >
            {/* Ambient background tint */}
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-violet/[0.05] via-transparent to-brand-orange/[0.04]" />
            <div
              aria-hidden
              className="mesh-blob pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-violet/[0.08] blur-[80px]"
            />
            <div
              aria-hidden
              className="mesh-blob pointer-events-none absolute -left-14 top-24 h-44 w-44 rounded-full bg-brand-orange/[0.07] blur-[80px]"
              style={{ animationDelay: '3s' }}
            />

            {/* Header: title + close */}
            <div className="relative flex items-start justify-between gap-3 px-5 pt-5 sm:px-7 sm:pt-6">
              <h2
                id="launch-announcement-title"
                className="text-balance font-serif text-[24px] font-medium leading-[1.15] text-ink sm:text-[30px] dark:text-white"
              >
                {title}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/5 text-lg leading-none text-ink-soft transition-colors hover:bg-ink/10 hover:text-ink dark:bg-white/10 dark:text-white/70 dark:hover:bg-white/15 dark:hover:text-white"
              >
                ×
              </button>
            </div>

            {/* Scrollable body (admin Markdown: text, lists, links, images) */}
            <div className="relative overflow-y-auto px-5 pb-5 pt-3 sm:px-7">
              <MarkdownText className="text-[15px] leading-relaxed text-ink-soft dark:text-white/75 dark:[&_a]:text-brand-orange dark:[&_h3]:text-white dark:[&_strong]:text-white">
                {body}
              </MarkdownText>
            </div>

            {/* Footer */}
            <div className="relative flex shrink-0 items-center gap-3 border-t border-ink/10 px-5 py-3.5 sm:px-7 sm:py-4 dark:border-white/10">
              {onDontShowAgain && (
                <button
                  type="button"
                  onClick={onDontShowAgain}
                  className="h-[48px] shrink-0 rounded-2xl border border-ink/10 px-4 text-[13px] font-semibold text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink dark:border-white/15 dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  Don&rsquo;t show again
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex h-[48px] flex-1 items-center justify-center rounded-2xl bg-gradient-to-r from-violet to-brand-orange text-[15px] font-bold text-white shadow-[0_10px_24px_-10px_rgba(123,92,245,0.55)] transition-all duration-200 hover:-translate-y-0.5 hover:opacity-90 active:translate-y-0"
              >
                Close
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Home-page popup, shown on every home-page load while the admin toggle is on,
 *  unless this browser chose "Don't show again". Renders
 *  nothing while the toggle is off (the API returns null). */
export function LaunchAnnouncementModal() {
  const [message, setMessage] = useState<PublicSiteModal | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    api.public.siteModal()
      .then((res) => {
        const m = res.data;
        if (cancelled || !m || !m.title) return;
        let hidden = false;
        try { hidden = localStorage.getItem(HIDDEN_KEY) === '1'; } catch { /* private mode */ }
        if (hidden) return;
        setMessage(m);
        timer = setTimeout(() => setOpen(true), SHOW_DELAY_MS);
      })
      .catch(() => { /* no modal on failure */ });
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);

  function close() {
    setOpen(false);
  }

  function dontShowAgain() {
    setOpen(false);
    try { localStorage.setItem(HIDDEN_KEY, '1'); } catch { /* ignore */ }
  }

  if (!message) return null;
  return <AnnouncementDialog open={open} title={message.title} body={message.body} onClose={close} onDontShowAgain={dontShowAgain} />;
}
