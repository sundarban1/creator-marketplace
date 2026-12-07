// SMS encoding + segment calculator (GSM 03.38 / UCS-2).
//
// Pure and dependency-free: a verbatim copy lives at
// web/src/pages/bulk-messaging/smsEncoding.ts so the composer's live counter
// and the server's authoritative check always agree. Change both together.
//
// Rules implemented:
//  - GSM-7 when every character is in the GSM 03.38 basic set or its
//    extension table. Extension characters (^ { } \ [ ~ ] | € and form feed)
//    take two septets (ESC + char). 160 septets in one SMS; a concatenated SMS
//    spends 7 septets on the UDH, leaving 153 per segment — and an ESC pair is
//    never split across two segments.
//  - Anything else (Devanagari/Nepali, emoji, smart quotes, …) forces UCS-2
//    for the WHOLE message: 70 UTF-16 code units in one SMS, 67 per segment
//    when concatenated. Characters outside the BMP (most emoji) are a
//    surrogate pair = 2 units, and a pair is never split across segments.

const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENSION = '^{}\\[~]|€\f';

const BASIC = new Set(Array.from(GSM_BASIC));
const EXTENSION = new Set(Array.from(GSM_EXTENSION));

export type SmsEncoding = 'GSM-7' | 'UCS-2';

export interface SmsInfo {
  encoding: SmsEncoding;
  /** User-perceived characters (code points). */
  characters: number;
  /** Septets (GSM-7) or UTF-16 code units (UCS-2) the message occupies. */
  units: number;
  segments: number;
  /** Capacity of one segment at the current length (160/153 or 70/67). */
  perSegment: number;
  /** Units still free in the last segment before another one is needed. */
  remainingInSegment: number;
  /** Distinct characters that forced UCS-2 (empty for GSM-7). */
  unicodeChars: string[];
}

export const SMS_LIMITS = {
  'GSM-7': { single: 160, multi: 153 },
  'UCS-2': { single: 70, multi: 67 },
} as const;

/**
 * Upper bound on segments for one bulk SMS. Neither Nepal gateway in use (SMS
 * Pasal, Sparrow) documents a concatenation limit, so this is a conservative
 * cap: 5 segments = 765 GSM-7 / 335 Unicode characters. It also bounds cost —
 * every segment is billed per recipient.
 */
export const SMS_MAX_SEGMENTS = 5;

function charUnits(ch: string, encoding: SmsEncoding): number {
  if (encoding === 'UCS-2') return ch.length; // 1, or 2 for a surrogate pair
  return EXTENSION.has(ch) ? 2 : 1;
}

export function analyzeSms(text: string): SmsInfo {
  const chars = Array.from(text);
  const unicode = new Set<string>();
  for (const ch of chars) if (!BASIC.has(ch) && !EXTENSION.has(ch)) unicode.add(ch);
  const encoding: SmsEncoding = unicode.size ? 'UCS-2' : 'GSM-7';
  const limits = SMS_LIMITS[encoding];

  let units = 0;
  for (const ch of chars) units += charUnits(ch, encoding);

  if (units === 0) {
    return { encoding, characters: 0, units: 0, segments: 0, perSegment: limits.single, remainingInSegment: limits.single, unicodeChars: [] };
  }
  if (units <= limits.single) {
    return { encoding, characters: chars.length, units, segments: 1, perSegment: limits.single, remainingInSegment: limits.single - units, unicodeChars: [...unicode] };
  }

  // Concatenated: fill segments greedily without splitting a multi-unit char.
  let segments = 1;
  let used = 0;
  for (const ch of chars) {
    const u = charUnits(ch, encoding);
    if (used + u > limits.multi) { segments += 1; used = 0; }
    used += u;
  }
  return { encoding, characters: chars.length, units, segments, perSegment: limits.multi, remainingInSegment: limits.multi - used, unicodeChars: [...unicode] };
}
