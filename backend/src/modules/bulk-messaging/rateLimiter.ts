// Provider-aware send pacing that holds across every worker process.
//
// Two layers per channel:
//  - a local pacer spreads this process's sends evenly (no bursts), and
//  - a fixed-window counter on the queue Redis caps the GLOBAL rate, so
//    scaling the bulk worker to N instances doesn't multiply the provider
//    request rate by N.
// Without Redis (local dev) only the local pacer applies. A Redis error
// degrades to local pacing rather than stopping delivery.
import { env } from '../../config/env';
import { getQueueRedis } from '../../config/redis';
import { logger } from '../../config/logger';

type Channel = 'EMAIL' | 'SMS';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function configuredRate(channel: Channel): number {
  const raw = Number(channel === 'EMAIL' ? env.BULK_EMAIL_RATE_PER_SEC : env.BULK_SMS_RATE_PER_SEC);
  const fallback = channel === 'EMAIL' ? 1 : 2;
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 100) : fallback;
}

class LocalPacer {
  private nextSlot = 0;
  constructor(private readonly perSec: number) {}
  async wait(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + 1000 / this.perSec;
    if (slot > now) await sleep(slot - now);
  }
}

const local: Record<Channel, LocalPacer> = { EMAIL: new LocalPacer(configuredRate('EMAIL')), SMS: new LocalPacer(configuredRate('SMS')) };

/** Window/capacity so fractional rates (0.5/s) and integer rates both work. */
export function windowFor(perSec: number): { windowMs: number; capacity: number } {
  return perSec >= 1 ? { windowMs: 1000, capacity: Math.floor(perSec) } : { windowMs: Math.ceil(1000 / perSec), capacity: 1 };
}

let disabled = false;
export function disableGlobalRateLimitForTesting(v = true): void { disabled = v; }

/** Resolves when this process may submit one more message on `channel`. */
export async function acquireSendSlot(channel: Channel): Promise<void> {
  await local[channel].wait();
  if (disabled) return;
  const client = await getQueueRedis();
  if (!client) return;
  const { windowMs, capacity } = windowFor(configuredRate(channel));
  for (let i = 0; i < 600; i++) {
    const now = Date.now();
    const bucket = Math.floor(now / windowMs);
    const key = `bulk-rate:${channel}:${bucket}`;
    try {
      const n = await client.incr(key);
      if (n === 1) await client.pExpire(key, windowMs * 2);
      if (n <= capacity) return;
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : err }, 'bulk rate limiter unavailable — local pacing only');
      return;
    }
    // Window full: wait for the next one, with jitter so workers don't stampede.
    await sleep((bucket + 1) * windowMs - now + Math.floor(Math.random() * 50));
  }
}
