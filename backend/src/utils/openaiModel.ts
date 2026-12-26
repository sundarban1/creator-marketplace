import { APIError } from 'openai';
import { env } from '../config/env';
import { logger } from '../config/logger';

// The one text model every AI feature uses. OpenAI retires models on a schedule
// (gpt-5-mini was shut down 2026-12-11), so it is overridable via env.
export const OPENAI_MODEL = env.OPENAI_MODEL?.trim() || 'gpt-6.1-terra';

// 400/401/403/404 mean the request itself is broken (retired model, unsupported
// parameter, bad key): every call will fail until someone fixes it, so log those
// as errors. Timeouts, rate limits and 5xx are transient and stay warnings.
const PERMANENT_STATUSES = new Set([400, 401, 403, 404]);

export function logAiFailure(err: unknown, message: string): void {
  const details = { err: err instanceof Error ? err.message : err, model: OPENAI_MODEL };
  if (err instanceof APIError && err.status !== undefined && PERMANENT_STATUSES.has(err.status)) {
    logger.error(details, `${message} (permanent: check OPENAI_MODEL / OPENAI_API_KEY)`);
  } else {
    logger.warn(details, message);
  }
}
