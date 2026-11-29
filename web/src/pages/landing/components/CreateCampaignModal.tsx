import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Megaphone, Ticket, Trophy, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLandingLanguage } from '../context/LanguageContext';
import { pillCtaClass } from './PillCta';

// Opened by the hero's "Create Campaign" pill for signed-out visitors:
// the three ways a business works with creators on Kolab, then business
// signup. Styled in the landing page's own language — navy surface, thin
// display headline with a gradient-bold phrase, hairline-divided columns —
// rather than a generic card-stack modal.
//
// Portalled to <body>: the hero animates its children with transforms, and a
// `position: fixed` element inside a transformed ancestor is positioned
// against that ancestor instead of the viewport.

const TYPE_ICONS = [Megaphone, Ticket, Trophy] as const;
const ICON_TONES = ['text-lp-brinjal dark:text-[#8B8BFF]', 'text-lp-orange', 'text-lp-green-ink'] as const;

export function CreateCampaignModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { lang, d } = useLandingLanguage();
  const copy = d.createCampaignModal;
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          data-lenis-prevent
          className={`fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6 ${lang === 'ne' ? 'lp-ne' : ''}`}
          onClick={onClose}
        >
          <motion.div
            ref={panelRef}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-campaign-title"
            tabIndex={-1}
            // Scrolls only if a very small screen can't fit it — scrollbar hidden.
            className="relative max-h-[calc(100dvh-24px)] w-full max-w-[880px] overflow-y-auto rounded-[28px] border border-lp-fg/10 bg-lp-navy font-body text-lp-fg shadow-[0_40px_120px_-30px_rgba(0,0,0,0.6)] outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {/* Same brinjal wash the hero sits on, kept faint. */}
            <div aria-hidden className="pointer-events-none absolute left-1/2 top-[-40%] h-[360px] w-[680px] -translate-x-1/2 rounded-full bg-lp-brinjal/20 blur-[110px]" />

            <button
              type="button"
              onClick={onClose}
              aria-label={copy.close}
              className="absolute right-5 top-5 z-10 rounded-full p-1.5 text-lp-fg/60 transition-colors hover:bg-lp-fg/10 hover:text-lp-fg"
            >
              <X size={20} />
            </button>

            <div className="relative px-6 pt-7 sm:px-10 sm:pt-11">
              <h2 id="create-campaign-title" className="lp-display pr-8 text-[clamp(1.75rem,4vw,2.75rem)] leading-[1.08]">
                {copy.title} <span className="lp-gradient-text whitespace-nowrap font-semibold">{copy.titleAccent}</span>
              </h2>
              <p className="mt-3 max-w-xl text-[15px] font-light leading-relaxed text-lp-fg/70 sm:mt-4 sm:text-[16px]">{copy.subtitle}</p>

              <ul className="mt-6 grid border-t border-lp-fg/10 sm:mt-10 sm:grid-cols-3">
                {copy.types.map((type, i) => {
                  const Icon = TYPE_ICONS[i];
                  return (
                    <li
                      key={type.title}
                      className={`py-4 sm:py-6 ${i > 0 ? 'border-t border-lp-fg/10 sm:border-l sm:border-t-0 sm:pl-6' : ''} ${i < 2 ? 'sm:pr-6' : ''}`}
                    >
                      <h3 className="lp-heading flex items-center gap-2.5 text-[17px]">
                        <Icon size={20} strokeWidth={1.75} className={`${ICON_TONES[i]} shrink-0`} aria-hidden />
                        {type.title}
                      </h3>
                      <p className="mt-2 text-[14px] font-light leading-relaxed text-lp-fg/65">{type.description}</p>
                    </li>
                  );
                })}
              </ul>

              {/* Pinned to the panel bottom on small screens so the CTA is always in view. */}
              <div className="sticky bottom-0 -mx-6 flex flex-col gap-3 border-t border-lp-fg/10 bg-lp-navy px-6 pb-6 pt-5 sm:static sm:mx-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:bg-transparent sm:px-0 sm:pb-9 sm:pt-6">
                <p className="text-[16px] text-lp-fg/85">{copy.joinLine}</p>
                <Link to="/signup?role=business" onClick={onClose} className={`${pillCtaClass('gradient', 'lg')} w-full shrink-0 sm:w-auto`}>
                  {copy.cta}
                </Link>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
