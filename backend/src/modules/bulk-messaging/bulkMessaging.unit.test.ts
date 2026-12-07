import { describe, it, expect } from 'vitest';
import { analyzeSms, SMS_MAX_SEGMENTS } from './smsEncoding';
import { checkPhone, evaluateRecipient, isValidEmail, normalizeEmail, type RecipientCandidate } from './contact';
import { ContentError, personalize, renderBulkEmail, sanitizeEmailBody, validateEmailBody, validateSubject } from './emailContent';
import { unsubscribeToken, verifyUnsubscribeToken } from './unsubscribe';
import { windowFor } from './rateLimiter';
import { backoffMs, isQuotaCode, lastErrorCode } from './dispatcher';

describe('SMS encoding', () => {
  it('plain ASCII is GSM-7, 160 per single SMS', () => {
    const r = analyzeSms('a'.repeat(160));
    expect(r).toMatchObject({ encoding: 'GSM-7', units: 160, segments: 1, remainingInSegment: 0 });
  });
  it('161 GSM chars → 2 segments of 153', () => {
    expect(analyzeSms('a'.repeat(161))).toMatchObject({ segments: 2, perSegment: 153 });
    expect(analyzeSms('a'.repeat(306)).segments).toBe(2);
    expect(analyzeSms('a'.repeat(307)).segments).toBe(3);
  });
  it('GSM extension chars cost 2 septets and are never split across segments', () => {
    expect(analyzeSms('€'.repeat(80))).toMatchObject({ encoding: 'GSM-7', characters: 80, units: 160, segments: 1 });
    expect(analyzeSms('€'.repeat(81)).segments).toBe(2);
    // 152 plain + one € (2 septets) can't fit in 153 → the € starts segment 2.
    const s = analyzeSms(`${'a'.repeat(152)}€${'a'.repeat(10)}`);
    expect(s.segments).toBe(2);
    expect(s.remainingInSegment).toBe(153 - 12);
  });
  it('GSM basic set includes accented letters and Greek capitals', () => {
    expect(analyzeSms('Ça été à Ωmega £5 ¥ ¿?').encoding).toBe('GSM-7');
  });
  it('Nepali text forces UCS-2 (70 / 67)', () => {
    const msg = 'नमस्ते! कोलाबमा स्वागत छ।';
    const r = analyzeSms(msg);
    expect(r.encoding).toBe('UCS-2');
    expect(r.units).toBe(msg.length);
    expect(analyzeSms('क'.repeat(70)).segments).toBe(1);
    expect(analyzeSms('क'.repeat(71)).segments).toBe(2);
    expect(analyzeSms('क'.repeat(134)).segments).toBe(2);
    expect(analyzeSms('क'.repeat(135)).segments).toBe(3);
  });
  it('one smart quote switches the whole message to UCS-2 and is reported', () => {
    const r = analyzeSms('It’s here');
    expect(r.encoding).toBe('UCS-2');
    expect(r.unicodeChars).toEqual(['’']);
  });
  it('emoji are surrogate pairs (2 units) and are never split', () => {
    expect(analyzeSms('😀')).toMatchObject({ encoding: 'UCS-2', characters: 1, units: 2 });
    expect(analyzeSms('😀'.repeat(35)).segments).toBe(1); // 70 units
    expect(analyzeSms(`${'a'.repeat(66)}😀`)).toMatchObject({ units: 68, segments: 1 }); // ≤ 70 fits one SMS
    // Concatenated: 66 units, then the pair can't fit the 67-unit segment → it starts segment 2.
    const r = analyzeSms(`${'a'.repeat(66)}😀${'a'.repeat(4)}`);
    expect(r).toMatchObject({ units: 72, segments: 2, remainingInSegment: 67 - 6 });
    const r2 = analyzeSms(`${'a'.repeat(66)}😀${'a'.repeat(66)}`);
    expect(r2.segments).toBe(3);
  });
  it('empty message has zero segments', () => {
    expect(analyzeSms('').segments).toBe(0);
  });
  it('max segment cap is sane', () => {
    expect(SMS_MAX_SEGMENTS).toBeGreaterThanOrEqual(3);
  });
});

describe('contact validation', () => {
  it('emails', () => {
    expect(isValidEmail(normalizeEmail('  Ram.Bahadur@Example.COM '))).toBe(true);
    for (const bad of ['a@b', 'no-at.com', 'a@@b.com', 'a b@c.com', '.a@b.com', 'a..b@c.com', 'a@-b.com', `${'x'.repeat(65)}@b.com`]) {
      expect(isValidEmail(bad), bad).toBe(false);
    }
  });
  it('phones → E.164 Nepal only', () => {
    expect(checkPhone('9841234567')).toEqual({ ok: true, e164: '+9779841234567' });
    expect(checkPhone('+977 984-123-4567')).toEqual({ ok: true, e164: '+9779841234567' });
    expect(checkPhone('00977 9741234567')).toEqual({ ok: true, e164: '+9779741234567' });
    expect(checkPhone('9641234567')).toEqual({ ok: false, reason: 'INVALID_PHONE' });
    expect(checkPhone('984123456')).toEqual({ ok: false, reason: 'INVALID_PHONE' });
    expect(checkPhone('+14155550100')).toEqual({ ok: false, reason: 'UNSUPPORTED_DESTINATION' });
    expect(checkPhone('')).toEqual({ ok: false, reason: 'MISSING_PHONE' });
    expect(checkPhone(null)).toEqual({ ok: false, reason: 'MISSING_PHONE' });
  });

  const base: RecipientCandidate = {
    id: 'u1', role: 'CREATOR', email: 'Ram@Example.com', emailIsPlaceholder: false, isEmailVerified: true,
    phone: '+9779841234567', isPhoneVerified: true, isActive: true, suspendedAt: null,
    emailNotificationsEnabled: true, marketingEmailsEnabled: true, marketingSmsEnabled: true,
  };
  const none = new Set<string>();
  it('eligible recipients get a normalized destination', () => {
    expect(evaluateRecipient(base, 'EMAIL', 'MARKETING', none)).toEqual({ ok: true, destination: 'ram@example.com' });
    expect(evaluateRecipient(base, 'SMS', 'MARKETING', none)).toEqual({ ok: true, destination: '+9779841234567' });
  });
  it('excludes ineligible accounts with a reason', () => {
    const r = (o: Partial<RecipientCandidate>, ch: 'EMAIL' | 'SMS' = 'EMAIL', p: 'MARKETING' | 'ANNOUNCEMENT' = 'MARKETING', sup = none) =>
      evaluateRecipient({ ...base, ...o }, ch, p, sup);
    expect(r({ role: 'ADMIN' })).toMatchObject({ ok: false, reason: 'NOT_A_RECIPIENT' });
    expect(r({ suspendedAt: new Date(), isActive: false })).toMatchObject({ ok: false, reason: 'ACCOUNT_SUSPENDED' });
    expect(r({ isActive: false })).toMatchObject({ ok: false, reason: 'ACCOUNT_INACTIVE' });
    expect(r({ emailIsPlaceholder: true })).toMatchObject({ ok: false, reason: 'MISSING_EMAIL' });
    expect(r({ email: 'apple_x@placeholder.invalid' })).toMatchObject({ ok: false, reason: 'MISSING_EMAIL' });
    expect(r({ email: 'broken@' })).toMatchObject({ ok: false, reason: 'INVALID_EMAIL' });
    expect(r({ isEmailVerified: false })).toMatchObject({ ok: false, reason: 'EMAIL_NOT_VERIFIED' });
    expect(r({ marketingEmailsEnabled: false })).toMatchObject({ ok: false, reason: 'UNSUBSCRIBED' });
    expect(r({ emailNotificationsEnabled: false })).toMatchObject({ ok: false, reason: 'UNSUBSCRIBED' });
    expect(r({}, 'EMAIL', 'MARKETING', new Set(['ram@example.com']))).toMatchObject({ ok: false, reason: 'SUPPRESSED' });
    expect(r({ phone: null }, 'SMS')).toMatchObject({ ok: false, reason: 'MISSING_PHONE' });
    expect(r({ phone: '+441234567890' }, 'SMS')).toMatchObject({ ok: false, reason: 'UNSUPPORTED_DESTINATION' });
    expect(r({ isPhoneVerified: false }, 'SMS')).toMatchObject({ ok: false, reason: 'PHONE_NOT_VERIFIED' });
    expect(r({ marketingSmsEnabled: false }, 'SMS')).toMatchObject({ ok: false, reason: 'UNSUBSCRIBED' });
    expect(r({}, 'SMS', 'MARKETING', new Set(['+9779841234567']))).toMatchObject({ ok: false, reason: 'SUPPRESSED' });
  });
  it('announcements ignore marketing opt-outs but not suppressions', () => {
    expect(evaluateRecipient({ ...base, marketingEmailsEnabled: false, emailNotificationsEnabled: false }, 'EMAIL', 'ANNOUNCEMENT', none).ok).toBe(true);
    expect(evaluateRecipient({ ...base, marketingSmsEnabled: false }, 'SMS', 'ANNOUNCEMENT', none).ok).toBe(true);
    expect(evaluateRecipient(base, 'EMAIL', 'ANNOUNCEMENT', new Set(['ram@example.com'])).ok).toBe(false);
  });
});

describe('email content', () => {
  it('subject rules', () => {
    expect(validateSubject('  Hello  ')).toBe('Hello');
    expect(() => validateSubject('   ')).toThrow(ContentError);
    expect(() => validateSubject('a\nb')).toThrow(ContentError);
    expect(() => validateSubject('a\u0007b')).toThrow(ContentError);
    expect(() => validateSubject('x'.repeat(201))).toThrow(ContentError);
    expect(() => validateSubject(undefined)).toThrow(ContentError);
  });

  it('strips scripts, handlers, iframes, forms, images and unsafe links', () => {
    const dirty = `
      <p onclick="steal()" style="color:red;text-align:center">Hi <strong>there</strong></p>
      <script>alert(1)</script><iframe src="https://evil"></iframe>
      <form action="x"><input name="p"></form><img src="x" onerror="alert(1)">
      <a href="javascript:alert(1)">bad</a> <a href="JaVaScRiPt:alert(1)">bad2</a>
      <a href="data:text/html;base64,xx">data</a> <a href="//evil.com">proto-rel</a>
      <a href="https://kolab.com.np/x?a=1&b=2" onmouseover="x()">good</a>
      <style>body{display:none}</style><svg><script>1</script></svg>`;
    const clean = sanitizeEmailBody(dirty);
    expect(clean).not.toMatch(/script|onclick|onerror|onmouseover|iframe|<form|<input|<img|javascript|data:|<style|<svg|evil/i);
    expect(clean).toContain('<p style="text-align:center">Hi <strong>there</strong></p>');
    expect(clean).toContain('<a href="https://kolab.com.np/x?a=1&amp;b=2">good</a>');
    expect(clean).toContain('<span>bad</span>');
  });

  it('rejects bodies that are empty after sanitization', () => {
    expect(() => validateEmailBody('<p>   </p><script>x</script>')).toThrow('Message body is empty');
    expect(() => validateEmailBody('<p><br></p>')).toThrow(ContentError);
    expect(validateEmailBody('<p>ok</p>')).toBe('<p>ok</p>');
  });

  it('renders inside the shared Kolab layout with the purpose footer', () => {
    const mk = renderBulkEmail({ subject: 'News', bodyHtml: '<h2>Big</h2><p>Body <a href="https://x.com">link</a></p>', purpose: 'MARKETING', unsubscribeUrl: 'https://kolab.com.np/unsubscribe?u=1&t=2' });
    expect(mk.subject).toBe('News');
    expect(mk.html).toContain('⚡ Kolab'); // shared header
    expect(mk.html).toContain('Kolab Pvt. Ltd.'); // shared footer
    expect(mk.html).toContain('facebook.com/kolabnepal'); // shared socials
    expect(mk.html).toContain('href="https://kolab.com.np/unsubscribe?u=1&amp;t=2"');
    expect(mk.html).toMatch(/<a href="https:\/\/x\.com"[^>]*target="_blank"/);
    expect(mk.html).toMatch(/<h2 style="margin:20px 0/);
    const ann = renderBulkEmail({ subject: 'Notice', bodyHtml: '<p>x</p>', purpose: 'ANNOUNCEMENT' });
    expect(ann.html).toContain('service announcement');
    expect(ann.html).not.toContain('Unsubscribe');
    const test = renderBulkEmail({ subject: 'S', bodyHtml: '<p>x</p>', purpose: 'ANNOUNCEMENT', test: true });
    expect(test.subject).toBe('[TEST] S');
    expect(test.html).toContain('TEST');
  });

  it('rejects an email that would be clipped by Gmail', () => {
    const big = `<p>${'x'.repeat(49_000)}</p>`;
    expect(() => renderBulkEmail({ subject: 's', bodyHtml: big + big + big, purpose: 'ANNOUNCEMENT' })).toThrow(ContentError);
  });

  it('personalizes merge tags safely', () => {
    expect(personalize('Hi {{ first_name }}, {{name}}!', 'Sita <b>Rai</b>', 'html')).toBe('Hi Sita, Sita &lt;b&gt;Rai&lt;/b&gt;!');
    expect(personalize('Hi {{NAME}}', null, 'text')).toBe('Hi there');
  });
});

describe('unsubscribe tokens', () => {
  it('verify only for the same user and channel', () => {
    const t = unsubscribeToken('user-1', 'EMAIL');
    expect(verifyUnsubscribeToken('user-1', 'EMAIL', t)).toBe(true);
    expect(verifyUnsubscribeToken('user-2', 'EMAIL', t)).toBe(false);
    expect(verifyUnsubscribeToken('user-1', 'SMS', t)).toBe(false);
    expect(verifyUnsubscribeToken('user-1', 'EMAIL', `${t.slice(0, -1)}x`)).toBe(false);
    expect(verifyUnsubscribeToken('user-1', 'EMAIL', '')).toBe(false);
  });
});

describe('delivery pacing + retry policy', () => {
  it('rate windows', () => {
    expect(windowFor(2)).toEqual({ windowMs: 1000, capacity: 2 });
    expect(windowFor(0.5)).toEqual({ windowMs: 2000, capacity: 1 });
  });
  it('exponential backoff', () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([30_000, 60_000, 120_000]);
  });
});

describe('provider quota → auto-pause', () => {
  it('recognises quota codes only', () => {
    expect(isQuotaCode('DAILY_QUOTA_EXCEEDED')).toBe(true);
    expect(isQuotaCode('MONTHLY_QUOTA_EXCEEDED')).toBe(true);
    expect(isQuotaCode('INVALID_API_KEY')).toBe(false);
    expect(isQuotaCode(null)).toBe(false);
  });
  it('reads the code from lastError', () => {
    expect(lastErrorCode('DAILY_QUOTA_EXCEEDED: Daily email quota reached.')).toBe('DAILY_QUOTA_EXCEEDED');
    expect(lastErrorCode('Could not render email')).toBeNull();
    expect(lastErrorCode(null)).toBeNull();
  });
});
