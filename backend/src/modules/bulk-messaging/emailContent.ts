// Bulk email content: subject validation, body sanitization, and rendering
// into the shared Kolab layout (utils/email/core.ts wrapLayout — same header,
// footer and socials as every transactional email).
//
// The composer sends Tiptap HTML. It is never trusted: sanitizeEmailBody()
// re-parses it server-side with an allow-list (sanitize-html), so scripts,
// event handlers, iframes, forms, images, styles other than text-align and
// non-http(s)/mailto/tel links cannot survive regardless of what the client
// sent. renderBulkEmail() then adds the inline styles email clients need
// (Gmail/Outlook ignore <style> blocks for most of this).
import sanitizeHtml from 'sanitize-html';
import { escapeHtml, wrapLayout } from '../../utils/email/core';
import type { Purpose } from './contact';

export const SUBJECT_MAX = 200;
export const BODY_HTML_MAX = 50_000; // composed body, before the layout
// Gmail clips messages larger than ~102 KB ("[Message clipped]"), hiding the
// rest — including the footer and unsubscribe link — so the full rendered
// email must stay under it.
export const RENDERED_EMAIL_MAX = 100_000;

export class ContentError extends Error {}

/** Trimmed, single-line, non-empty subject — or a ContentError. */
export function validateSubject(raw: unknown): string {
  if (typeof raw !== 'string') throw new ContentError('Subject is required');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F]/.test(raw)) throw new ContentError('Subject must be a single line without control characters');
  const subject = raw.trim();
  if (!subject) throw new ContentError('Subject is required');
  if (subject.length > SUBJECT_MAX) throw new ContentError(`Subject must be at most ${SUBJECT_MAX} characters`);
  return subject;
}

const ALLOWED_TAGS = ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'a', 'blockquote', 'hr', 'span'];
const ALIGN = [/^(left|right|center|justify)$/];
const ALLOWED_SCHEMES = ['http', 'https', 'mailto', 'tel'];

function isSafeHref(href: string): boolean {
  try {
    const url = new URL(href);
    return ALLOWED_SCHEMES.includes(url.protocol.replace(/:$/, ''));
  } catch {
    return false;
  }
}

/** Allow-list sanitize. Returns the cleaned HTML ('' if nothing meaningful remains). */
export function sanitizeEmailBody(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const html = sanitizeHtml(raw, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href'],
      p: ['style'], h2: ['style'], h3: ['style'], h4: ['style'], li: ['style'],
    },
    allowedStyles: { '*': { 'text-align': ALIGN } },
    allowedSchemes: ALLOWED_SCHEMES,
    allowedSchemesAppliedToAttributes: ['href'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    // Drop the CONTENT of these too, not just the tags.
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'template'],
    transformTags: {
      // Links must be absolute and parse; anything else degrades to plain text.
      a: (tagName, attribs) => {
        const href = (attribs.href ?? '').trim();
        if (!href || !isSafeHref(href)) return { tagName: 'span', attribs: {} as Record<string, string> };
        return { tagName: 'a', attribs: { href } };
      },
    },
  }).trim();
  return hasVisibleText(html) ? html : '';
}

export function hasVisibleText(html: string): boolean {
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;|\s/g, '').length > 0;
}

/** Sanitize + enforce size; throws ContentError for an unusable body. */
export function validateEmailBody(raw: unknown): string {
  if (typeof raw === 'string' && raw.length > BODY_HTML_MAX * 2) throw new ContentError('Message is too long');
  const html = sanitizeEmailBody(raw);
  if (!html) throw new ContentError('Message body is empty');
  if (html.length > BODY_HTML_MAX) throw new ContentError('Message is too long');
  return html;
}

// Inline styles for email clients, keyed by tag. Merged with an allowed
// text-align from the editor.
const INLINE: Record<string, string> = {
  p: 'margin:0 0 14px;color:#374151;font-size:15px;line-height:1.7;',
  h2: 'margin:20px 0 10px;color:#111827;font-size:20px;font-weight:700;line-height:1.35;',
  h3: 'margin:18px 0 8px;color:#111827;font-size:17px;font-weight:700;line-height:1.4;',
  h4: 'margin:16px 0 8px;color:#111827;font-size:15px;font-weight:700;line-height:1.4;',
  ul: 'margin:0 0 14px;padding-left:22px;color:#374151;font-size:15px;line-height:1.7;',
  ol: 'margin:0 0 14px;padding-left:22px;color:#374151;font-size:15px;line-height:1.7;',
  li: 'margin:0 0 4px;',
  a: 'color:#4F46E5;text-decoration:underline;',
  blockquote: 'margin:0 0 14px;padding:4px 0 4px 14px;border-left:3px solid #e5e7eb;color:#4b5563;',
  hr: 'border:none;border-top:1px solid #e5e7eb;margin:20px 0;',
};

function emailize(cleanHtml: string): string {
  const transform = (tag: string) => (tagName: string, attribs: Record<string, string>) => {
    const out: Record<string, string> = { ...attribs, style: `${INLINE[tag] ?? ''}${attribs.style ? `${attribs.style};` : ''}` };
    if (tag === 'a') { out.target = '_blank'; out.rel = 'noopener noreferrer'; }
    return { tagName, attribs: out };
  };
  return sanitizeHtml(cleanHtml, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { '*': ['style'], a: ['href', 'target', 'rel', 'style'] },
    allowedSchemes: ALLOWED_SCHEMES,
    allowProtocolRelative: false,
    // Input is already sanitized; this pass only adds our own inline styles.
    parseStyleAttributes: false,
    transformTags: Object.fromEntries(Object.keys(INLINE).map((t) => [t, transform(t)])),
  });
}

export type RenderedEmail = { subject: string; html: string };

/**
 * The exact email a recipient gets: sanitized body inside the shared layout,
 * with a purpose-specific footer line. MARKETING carries an unsubscribe link;
 * ANNOUNCEMENT (essential service information) explains why it can't be
 * unsubscribed from.
 */
export function renderBulkEmail(input: {
  subject: string;
  bodyHtml: string;
  purpose: Purpose;
  unsubscribeUrl?: string | null;
  test?: boolean;
}): RenderedEmail {
  const body = emailize(sanitizeEmailBody(input.bodyHtml));
  const footerNote = input.purpose === 'MARKETING'
    ? `You received this email because you have an account on Kolab.<br>` +
      (input.unsubscribeUrl
        ? `<a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline;">Unsubscribe from Kolab promotional emails</a>`
        : 'To stop promotional emails, turn off Email notifications in Kolab settings.')
    : 'You received this service announcement because you have an account on Kolab.';
  const banner = input.test
    ? `<div style="margin:0 0 20px;padding:10px 14px;border-radius:8px;background:#FEF3C7;color:#92400E;font-size:13px;font-weight:600;">TEST — this is a preview of a bulk message. It was sent only to you.</div>`
    : '';
  const html = wrapLayout(`${banner}${body}`, { footerNote });
  const subject = input.test ? `[TEST] ${input.subject}` : input.subject;
  if (html.length > RENDERED_EMAIL_MAX) throw new ContentError('The email is too large — Gmail would clip it. Shorten the message.');
  return { subject, html };
}

// ── Personalization ─────────────────────────────────────────────────────────
// Supported merge tags: {{name}} and {{first_name}} (spaces inside the braces
// allowed). Values are the recipient's display name snapshot, HTML-escaped in
// HTML context; a missing name falls back to "there" ("Hi there").
const MERGE_TAG = /\{\{\s*(name|first_name)\s*\}\}/gi;
export const MERGE_TAGS = ['{{name}}', '{{first_name}}'] as const;

export function personalize(text: string, name: string | null | undefined, mode: 'html' | 'text'): string {
  // eslint-disable-next-line no-control-regex
  const clean = (name ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return text.replace(MERGE_TAG, (_m, tag: string) => {
    const value = !clean ? 'there' : tag.toLowerCase() === 'first_name' ? clean.split(/\s+/)[0]! : clean;
    return mode === 'html' ? escapeHtml(value) : value;
  });
}
