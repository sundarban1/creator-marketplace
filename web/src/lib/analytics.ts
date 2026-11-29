// GA4 for kolab.com.np — loader + a typed, PII-free `track()`.
//
// Config: VITE_GA_ID (set in .env.production). Unset → analytics is a no-op.
// GA only loads on the production host (kolab.com.np), so local dev, the
// *.onrender.com develop copy and preview builds never pollute the real
// property even though they build with the same .env.production.
//
// Privacy rules (enforced by the EventParams type below — keep it that way):
//   - never send names, emails, phone numbers, user/creator/business ids,
//     handles, message text or amounts — only coarse enums (role, method,
//     page type, campaign type);
//   - GA never loads on entry URLs that carry tokens or codes in the query
//     string (/impersonate, OAuth callbacks, payment results) or on /admin.
//     The sign-up flow keeps email/phone in router state, not the URL.
// Nepal has no GDPR-style consent requirement today; if a consent banner is
// ever added, gate initAnalytics() behind it — every event goes through here.

const GA_ID = (import.meta.env.VITE_GA_ID as string | undefined)?.trim() || '';
const PRODUCTION_HOSTS = ['kolab.com.np'];
const NO_ANALYTICS_PATHS = ['/admin', '/impersonate', '/oauth', '/auth/', '/payment-result'];

type Role = 'creator' | 'business';
type Method = 'email' | 'phone' | 'google' | 'apple' | 'tiktok';
export type PageType =
  | 'creator_profile'
  | 'creator_search'
  | 'creator_directory'
  | 'city'
  | 'industry'
  | 'platform'
  | 'business_landing'
  | 'creator_landing';

// Event name → allowed params. GA4 recommended names (sign_up) where one fits.
interface EventParams {
  /** Account created, waiting on OTP / role choice. */
  sign_up_start: { role?: Role; method: Method };
  /** Account created and verified (GA4 recommended event) — mark as key event. */
  sign_up: { role?: Role; method: Method };
  /** Profile onboarding finished — the "registration completed" conversion. Key event. */
  onboarding_complete: { role: Role };
  campaign_create_start: Record<string, never>;
  campaign_draft_saved: { campaign_type: 'paid' | 'open_event' };
  /** Business submitted a campaign to go live (may still pass admin review). Key event. */
  campaign_publish: { campaign_type: 'paid' | 'open_event' };
  /** Discovery / landing page visit, tagged by page type (not by entity). */
  page_type_view: { page_type: PageType };
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let enabled = false;

function shouldLoad(): boolean {
  if (!GA_ID || typeof window === 'undefined') return false;
  // The build-time prerenderer drives a headless browser; never bake a GA tag
  // into the static snapshot (it would load twice once served).
  if (navigator.webdriver) return false;
  if (!PRODUCTION_HOSTS.includes(window.location.hostname)) return false;
  const path = window.location.pathname;
  return !NO_ANALYTICS_PATHS.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`));
}

/** Call once at startup (main.tsx). Safe to call more than once. */
export function initAnalytics(): void {
  if (enabled || !shouldLoad()) return;
  if (!document.querySelector(`script[data-ga="${GA_ID}"]`)) {
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
    s.dataset.ga = GA_ID;
    document.head.appendChild(s);
  }
  window.dataLayer = window.dataLayer || [];
  // gtag must push the `arguments` object itself, not an array copy.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag('js', new Date());
  // Page views stay on GA4's enhanced measurement (incl. SPA history changes),
  // exactly as before this module existed — no manual page_view here.
  window.gtag('config', GA_ID);
  enabled = true;
}

export function track<E extends keyof EventParams>(event: E, params: EventParams[E]): void {
  if (!enabled || !window.gtag) return;
  try {
    window.gtag('event', event, params);
  } catch {
    // analytics must never break the product
  }
}

export const toRole = (r?: string | null): Role | undefined =>
  r === 'CREATOR' ? 'creator' : r === 'BUSINESS' ? 'business' : undefined;
