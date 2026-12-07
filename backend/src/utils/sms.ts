import { env } from '../config/env';
import { logger } from '../config/logger';

// Automated SMS is reserved for phone-number OTPs only — signup / account
// verification and forgot-password (both in auth.service.ts). Do not use this
// for other notifications (verification results, alerts, etc.) — use email /
// in-app notifications instead. The one other sender is admin Bulk Messaging
// (modules/bulk-messaging), which uses sendSmsWithResult() below: a human
// composes and confirms every one of those campaigns.
//
// Two gateways: SMS Pasal (primary) and Sparrow SMS (fallback). sendSms() sends
// via SMS Pasal when SMSPASAL_API_KEY is set; if that call fails it retries via
// Sparrow when SPARROW_SMS_TOKEN is set. When neither is configured the helpers
// below no-op (the OTP flows fall back to the fixed dev code and just log), so
// nothing breaks without a gateway configured.

const SMSPASAL_URL = 'https://sms.smspasal.com/smsapi/index.php';
const DEFAULT_SENDER = 'Kolab';

const SMSPASAL_SENDER = env.SMSPASAL_SENDER_ID?.trim() || DEFAULT_SENDER;
const SPARROW_SENDER = env.SPARROW_SMS_FROM?.trim() || DEFAULT_SENDER;

function isSmsPasalConfigured(): boolean {
  return Boolean(env.SMSPASAL_API_KEY);
}

function isSparrowConfigured(): boolean {
  return Boolean(env.SPARROW_SMS_TOKEN);
}

/** True when a real SMS gateway is configured and sendSms() will actually send. */
export function isSmsConfigured(): boolean {
  return isSmsPasalConfigured() || isSparrowConfigured();
}

// Returns true when the message was accepted by the gateway.
async function sendViaSmsPasal(phone: string, message: string): Promise<boolean> {
  const params = new URLSearchParams({
    key: env.SMSPASAL_API_KEY!,
    type: 'text',
    responsetype: 'json',
    contacts: phone,
    senderid: SMSPASAL_SENDER,
    msg: message,
  });
  if (env.SMSPASAL_CAMPAIGN_ID) params.set('campaign', env.SMSPASAL_CAMPAIGN_ID);
  if (env.SMSPASAL_ROUTE_ID) params.set('routeid', env.SMSPASAL_ROUTE_ID);

  try {
    const res = await fetch(`${SMSPASAL_URL}?${params.toString()}`);
    const body = await res.text();

    // Success: JSON body with response_code 200, or the plain-text
    // "SMS-SHOOT-ID/..." form. Errors come back as "ERR: {MESSAGE}".
    let ok = res.ok && !body.trimStart().startsWith('ERR:');
    if (ok && body.trimStart().startsWith('{')) {
      try {
        ok = JSON.parse(body).response_code === 200;
      } catch {
        // Non-JSON despite the leading brace — treat as a soft success only if
        // it carries a shoot id.
        ok = body.includes('SMS-SHOOT-ID');
      }
    }

    if (!ok) {
      logger.error({ phone, status: res.status, body: body.slice(0, 200) }, 'SMS Pasal send failed');
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ phone, err }, 'SMS Pasal send threw');
    return false;
  }
}

// Returns true when the message was accepted by the gateway.
async function sendViaSparrow(phone: string, message: string): Promise<boolean> {
  try {
    const res = await fetch('https://api.sparrowsms.com/v2/sms/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: env.SPARROW_SMS_TOKEN,
        from: SPARROW_SENDER,
        to: phone,
        text: message,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      logger.error({ phone, status: res.status, body: body.slice(0, 200) }, 'Sparrow SMS send failed');
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ phone, err }, 'Sparrow SMS send threw');
    return false;
  }
}

export async function sendSms(phone: string, message: string): Promise<void> {
  if (isSmsPasalConfigured()) {
    if (await sendViaSmsPasal(phone, message)) return;
    if (isSparrowConfigured()) {
      logger.warn({ phone }, 'SMS Pasal failed — falling back to Sparrow SMS');
    }
  }

  if (isSparrowConfigured()) {
    if (await sendViaSparrow(phone, message)) return;
    logger.error({ phone }, 'All SMS gateways failed — message not delivered');
    return;
  }

  if (!isSmsPasalConfigured()) {
    logger.debug({ phone, message }, 'SMS not sent — no SMS gateway configured');
  }
}

/** Signup / account-verification OTP. */
export async function sendOtpSms(phone: string, code: string): Promise<void> {
  await sendSms(phone, `KOLAB - Account verification code - ${code}`);
}

/** Forgot-password OTP. */
export async function sendPasswordResetOtpSms(phone: string, code: string): Promise<void> {
  await sendSms(phone, `KOLAB - Forgot Password Code - ${code}`);
}

// ── Tracked send (admin Bulk Messaging only) ─────────────────────────────────

export type SmsSendResult =
  | { ok: true; provider: 'smspasal' | 'sparrow'; messageId: string | null }
  | { ok: false; provider: 'smspasal' | 'sparrow' | null; code: string; message: string; retryable: boolean; fatal: boolean };

/** The gateway sendSmsWithResult() will use (primary only — see below). */
export function smsProviderInUse(): 'smspasal' | 'sparrow' | null {
  if (isSmsPasalConfigured()) return 'smspasal';
  if (isSparrowConfigured()) return 'sparrow';
  return null;
}

function classifyGatewayError(text: string): { code: string; retryable: boolean; fatal: boolean } {
  const t = text.toLowerCase();
  if (/balance|credit|insufficient/.test(t)) return { code: 'INSUFFICIENT_CREDIT', retryable: false, fatal: true };
  if (/invalid (api )?key|invalid token|unauthori[sz]ed|authentication|sender ?id/.test(t)) return { code: 'GATEWAY_AUTH', retryable: false, fatal: true };
  if (/invalid (mobile|number|receiver|contact)|not a valid|invalid recipient/.test(t)) return { code: 'INVALID_DESTINATION', retryable: false, fatal: false };
  return { code: 'GATEWAY_ERROR', retryable: true, fatal: false };
}

/**
 * One SMS to one number, reporting the outcome. Unlike sendSms() there is no
 * SMS Pasal → Sparrow fallback: if the primary's answer is ambiguous the
 * message may already be out, and re-sending via a second gateway would
 * double-deliver. Retries are the bulk dispatcher's job. `unicode` must be set
 * for UCS-2 content (Nepali, emoji) — SMS Pasal's panel API sends type=text as
 * GSM-7 and would garble it. Sparrow detects the encoding itself.
 */
export async function sendSmsWithResult(
  phone: string,
  message: string,
  opts: { unicode: boolean; via?: 'smspasal' | 'sparrow' },
): Promise<SmsSendResult> {
  const provider = opts.via ?? smsProviderInUse();
  if (provider === 'smspasal' && !isSmsPasalConfigured()) return { ok: false, provider, code: 'NO_PROVIDER', message: 'SMSPASAL_API_KEY is not set', retryable: false, fatal: true };
  if (provider === 'sparrow' && !isSparrowConfigured()) return { ok: false, provider, code: 'NO_PROVIDER', message: 'SPARROW_SMS_TOKEN is not set', retryable: false, fatal: true };
  if (!provider) return { ok: false, provider: null, code: 'NO_PROVIDER', message: 'No SMS gateway configured', retryable: false, fatal: true };

  try {
    if (provider === 'smspasal') {
      const params = new URLSearchParams({
        key: env.SMSPASAL_API_KEY!,
        type: opts.unicode ? 'unicode' : 'text',
        responsetype: 'json',
        contacts: phone,
        senderid: SMSPASAL_SENDER,
        msg: message,
      });
      if (env.SMSPASAL_CAMPAIGN_ID) params.set('campaign', env.SMSPASAL_CAMPAIGN_ID);
      if (env.SMSPASAL_ROUTE_ID) params.set('routeid', env.SMSPASAL_ROUTE_ID);
      // GET, same as the proven OTP path. The longest allowed message (5
      // Unicode segments) is ~3 KB percent-encoded — well inside URL limits.
      const res = await fetch(`${SMSPASAL_URL}?${params.toString()}`);
      const body = (await res.text()).trim();
      if (res.status >= 500) return { ok: false, provider, code: 'GATEWAY_UNAVAILABLE', message: `HTTP ${res.status}`, retryable: true, fatal: false };
      if (body.startsWith('ERR:') || !res.ok) {
        const msg = body.replace(/^ERR:\s*/, '').slice(0, 300) || `HTTP ${res.status}`;
        return { ok: false, provider, message: msg, ...classifyGatewayError(msg) };
      }
      let id: string | null = body.match(/SMS-SHOOT-ID\/?([\w-]+)/)?.[1] ?? null;
      if (body.startsWith('{')) {
        try {
          const json = JSON.parse(body) as Record<string, unknown>;
          if (json.response_code !== undefined && Number(json.response_code) !== 200) {
            const msg = String(json.response ?? json.message ?? body).slice(0, 300);
            return { ok: false, provider, message: msg, ...classifyGatewayError(msg) };
          }
          const candidate = json.shoot_id ?? json.msg_id ?? json.message_id ?? json.response;
          if (!id && typeof candidate === 'string' && candidate.length <= 120) id = candidate;
        } catch { /* non-JSON success body — keep the regex id */ }
      }
      return { ok: true, provider, messageId: id };
    }

    const res = await fetch('https://api.sparrowsms.com/v2/sms/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: env.SPARROW_SMS_TOKEN, from: SPARROW_SENDER, to: phone, text: message }),
    });
    const raw = await res.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(raw); } catch { /* keep raw */ }
    if (res.ok) return { ok: true, provider, messageId: typeof json.message_id === 'string' ? json.message_id : null };
    if (res.status >= 500) return { ok: false, provider, code: 'GATEWAY_UNAVAILABLE', message: `HTTP ${res.status}`, retryable: true, fatal: false };
    const msg = String(json.response ?? raw).slice(0, 300);
    return { ok: false, provider, message: msg, ...classifyGatewayError(msg) };
  } catch (err) {
    logger.warn({ provider, err: err instanceof Error ? err.message : err }, 'bulk SMS send threw');
    return { ok: false, provider, code: 'NETWORK_ERROR', message: err instanceof Error ? err.message : String(err), retryable: true, fatal: false };
  }
}
