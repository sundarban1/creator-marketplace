// Signed, stateless unsubscribe links for promotional bulk messages. The token
// is an HMAC of (userId, channel) under a key derived from the JWT access
// secret with a purpose label, so it can't be minted without the server
// secret and can't be replayed as any other kind of token.
import { createHmac, timingSafeEqual } from 'crypto';
import { env, frontendBaseUrl } from '../../config/env';
import type { Channel } from './contact';

const KEY = createHmac('sha256', env.JWT_ACCESS_SECRET).update('kolab:bulk-unsubscribe:v1').digest();

export function unsubscribeToken(userId: string, channel: Channel): string {
  return createHmac('sha256', KEY).update(`${userId}.${channel}`).digest('base64url').slice(0, 32);
}

export function verifyUnsubscribeToken(userId: string, channel: Channel, token: string): boolean {
  const expected = Buffer.from(unsubscribeToken(userId, channel));
  const given = Buffer.from(token ?? '');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function query(userId: string, channel: Channel): string {
  return new URLSearchParams({ u: userId, c: channel.toLowerCase(), t: unsubscribeToken(userId, channel) }).toString();
}

/** Human-facing page (web /unsubscribe) — asks for a click, so link scanners can't unsubscribe anyone. */
export function unsubscribePageUrl(userId: string, channel: Channel): string {
  return `${frontendBaseUrl}/unsubscribe?${query(userId, channel)}`;
}

/** RFC 8058 one-click endpoint on the API, or null when PUBLIC_API_URL is unset. */
export function oneClickUnsubscribeUrl(userId: string, channel: Channel): string | null {
  const base = env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  return base ? `${base}/api/communications/unsubscribe/one-click?${query(userId, channel)}` : null;
}
