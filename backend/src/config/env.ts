import { z } from 'zod';
import { config } from 'dotenv';
import { resolve } from 'path';

// Load .env from the project root (works regardless of cwd)
config({ path: resolve(__dirname, '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('3000'),
  DATABASE_URL: z.string({
    required_error: 'DATABASE_URL is required',
  }),
  JWT_ACCESS_SECRET: z.string({
    required_error: 'JWT_ACCESS_SECRET is required',
  }),
  JWT_REFRESH_SECRET: z.string({
    required_error: 'JWT_REFRESH_SECRET is required',
  }),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('90d'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  // Gmail SMTP (preferred)
  EMAIL_HOST:     z.string().optional(),
  EMAIL_PORT:     z.string().optional(),
  EMAIL_SECURE:   z.string().optional(),
  EMAIL_USERNAME: z.string().optional(),
  EMAIL_PASSWORD: z.string().optional(),
  // "From" address for the SMTP path — separate from EMAIL_USERNAME because the
  // SMTP auth username isn't always a real mailbox (e.g. AWS SES's SMTP
  // credentials are an opaque access-key-style string, not an email address).
  // Falls back to noreply@kolab.com.np when unset.
  EMAIL_FROM: z.string().optional(),
  // Resend (HTTP API) — preferred in production, since it isn't blocked by
  // Render's free-tier restriction on outbound SMTP ports.
  RESEND_API_KEY: z.string().optional(),
  // Signing secret of the Resend webhook (whsec_…, Resend dashboard →
  // Webhooks) pointed at POST /api/webhooks/resend. Without it the endpoint
  // rejects every call, and bulk emails stay at "Sent" (never "Delivered" /
  // "Bounced") because nothing reports delivery.
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  // Public origin of THIS API (e.g. https://kolab-api.onrender.com). Optional:
  // when set, promotional bulk emails carry a one-click List-Unsubscribe
  // header (RFC 8058) that mail apps POST to directly; the in-body unsubscribe
  // link (on FRONTEND_URL) works either way.
  PUBLIC_API_URL: z.string().optional(),
  // Bulk Messaging send pacing, per API instance. Resend's default account
  // limit is 2 requests/second shared with OTP/transactional mail, so bulk
  // stays below it by default.
  BULK_EMAIL_RATE_PER_SEC: z.string().optional(),
  // Provider selection for bulk sends (default: auto — Resend, else SMTP; SMS
  // Pasal, else Sparrow). Changing provider needs no code change elsewhere.
  BULK_EMAIL_PROVIDER: z.enum(['resend', 'smtp']).optional(),
  BULK_SMS_PROVIDER: z.enum(['smspasal', 'sparrow']).optional(),
  // From address for bulk email, ideally on a dedicated sending subdomain
  // (e.g. "Kolab <news@mail.kolab.com.np>") so promotional reputation is kept
  // apart from OTP/transactional mail. Must be verified in Resend (SPF/DKIM).
  // Defaults to the transactional sender.
  BULK_EMAIL_FROM: z.string().optional(),
  // Where delivery runs. "inline" (default): the API process also runs the
  // bulk workers — fine for the current single web service. "external": the
  // API only enqueues; a separate `npm run worker:bulk` process (scalable to
  // N instances) does all preparation, sending and webhook processing.
  BULK_WORKER_MODE: z.enum(['inline', 'external']).default('inline'),
  // Per-worker job concurrency per queue (global send RATE is enforced
  // separately, across all workers, by BULK_*_RATE_PER_SEC).
  BULK_EMAIL_CONCURRENCY: z.string().optional(),
  BULK_SMS_CONCURRENCY: z.string().optional(),
  BULK_BATCH_SIZE: z.string().optional(),
  BULK_SMS_RATE_PER_SEC: z.string().optional(),
  // Optional NPR price per SMS segment, from the gateway contract. When unset
  // the composer shows no cost estimate (neither gateway exposes pricing).
  SMS_COST_PER_SEGMENT_NPR: z.string().optional(),
  ADMIN_EMAIL:    z.string().optional(),
  // Comma-separated admin emails allowed to use competition MODERATION tools
  // (view private submissions, flag/suspend). Ordinary admins only get the
  // competition oversight summary. Kept in env (not a platform setting) so an
  // admin can't grant themselves access from the dashboard.
  // Comma-separated inboxes that get an email for URGENT UGC reports
  // (threats, exploitation, minors). The moderation queue + admin bell are the
  // source of truth; this is an extra out-of-app alert. Unset = no emails.
  MODERATION_ALERT_EMAILS: z.string().optional(),
  COMPETITION_MODERATOR_EMAILS: z.string().optional(),
  // Competition prize payments. Kolab-managed prize funding (business pays the
  // prize pool to Kolab, Kolab pays winners) stays OFF until the collection +
  // payout arrangement is approved by the payment provider and a Nepal adviser.
  // Off: businesses can only choose "Pay winners directly".
  COMPETITION_KOLAB_PAYMENTS_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // Comma-separated admin emails allowed to act on competition prize money
  // (approve/record payouts, verify disputed direct payments, record refunds).
  // Other admins see the payment overview read-only. Env, not a dashboard
  // setting, so an admin can't grant themselves access.
  COMPETITION_PAYMENT_ADMIN_EMAILS: z.string().optional(),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).optional(),
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  // Cloudflare R2 (S3-compatible) — primary storage for chat/deliverable video
  // and chat voice recordings only (see utils/r2Media.ts). All optional: when
  // unset, those two flows transparently fall back to the Cloudinary signed-
  // upload path above instead of failing.
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  // Public base URL the `R2_BUCKET_NAME` bucket is reachable at (R2.dev
  // subdomain or a custom domain, with public access enabled) — required for
  // uploaded video/voice to actually be viewable; without it, uploads still
  // succeed but stored URLs won't resolve.
  R2_PUBLIC_URL: z.string().optional(),
  R2_PRESIGNED_URL_EXPIRY: z.string().default('900'),
  OPENAI_API_KEY: z.string().optional(),
  // Text model for all AI features; default lives in utils/openaiModel.ts.
  OPENAI_MODEL: z.string().optional(),
  // Stock-photo search for AI-generated campaign/event drafts (see utils/imageSearch.ts).
  // Optional: without it drafts simply carry no featureImageUrl and the mobile client
  // falls back to its local category photo map. A free Demo app at
  // https://unsplash.com/developers is capped at 50 requests/hour.
  UNSPLASH_ACCESS_KEY: z.string().optional(),
  // TikTok Login Kit (creator social-account OAuth connect)
  TIKTOK_CLIENT_KEY: z.string().optional(),
  TIKTOK_CLIENT_SECRET: z.string().optional(),
  TIKTOK_REDIRECT_URI: z.string().optional(),
  // Instagram API with Instagram Login (direct connect — no Facebook account/Page
  // required, unlike the Facebook Login + Pages flow above). A separate product
  // under the same Meta App, with its own Instagram App ID/Secret.
  INSTAGRAM_APP_ID: z.string().optional(),
  INSTAGRAM_APP_SECRET: z.string().optional(),
  INSTAGRAM_REDIRECT_URI: z.string().optional(),
  // Facebook Login (creator social-account OAuth connect) — the mobile app only
  // needs the App ID (public), but exchanging the client's short-lived user token
  // for a long-lived one (so follower counts can keep auto-refreshing for months
  // instead of ~2 hours) has to happen server-side with the App Secret.
  FACEBOOK_APP_ID: z.string().optional(),
  FACEBOOK_APP_SECRET: z.string().optional(),
  // Google OAuth (YouTube connect) — only needed server-side to mint a fresh access
  // token from a stored refresh token once the original one expires; the initial
  // connect itself happens entirely client-side and needs no secret.
  // On native (Android/iOS), the refresh token is minted under the platform-specific
  // client ID (a public client, no secret) rather than the Web client — refreshing it
  // later has to use that SAME client ID or Google rejects it with invalid_client. Web
  // client ID/secret are only relevant for the implicit-flow web connect, which never
  // actually receives a refresh token in the first place (see useGoogleAccessToken.ts).
  GOOGLE_WEB_CLIENT_ID: z.string().optional(),
  // Server-side YouTube Data API key (Google Cloud console → YouTube Data API v3).
  // Subscriber counts are public, so with this set the follower refresh can read
  // a channel's count by id even when its OAuth token has expired with no
  // refresh token to renew it (every web connect — the implicit flow above never
  // returns one). Unset = token-only refresh, as before.
  YOUTUBE_API_KEY: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_ANDROID_CLIENT_ID: z.string().optional(),
  GOOGLE_IOS_CLIENT_ID: z.string().optional(),
  // Sign in with Apple. APPLE_CLIENT_ID is the iOS Bundle ID (com.sundarban.kolab)
  // and is the `aud` the identity token is verified against — sign-in fails
  // outright without it. TEAM_ID / KEY_ID / PRIVATE_KEY (the .p8 contents, with
  // literal \n) are only needed for the server-side client-secret JWT used by
  // token revocation and server-to-server notifications — not wired up yet.
  APPLE_CLIENT_ID: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  APPLE_PRIVATE_KEY: z.string().optional(),
  // Custom URL scheme the TikTok/Instagram callbacks redirect back into on mobile (see app.json "scheme")
  APP_SCHEME: z.string().default('kolab'),
  // Khalti ePayment (KPG-2) — business pays to start a paid application (see
  // utils/khalti.ts). Optional: without KHALTI_SECRET_KEY, selecting Khalti at
  // pay time fails with a clear error instead of the app crashing.
  KHALTI_SECRET_KEY: z.string().optional(),
  KHALTI_BASE_URL: z.string().default('https://dev.khalti.com/api/v2'),
  // Full absolute URL to CampaignController.khaltiCallback (Khalti redirects the
  // user's browser here directly after payment, no Authorization header — same
  // pattern as TIKTOK_REDIRECT_URI/INSTAGRAM_REDIRECT_URI above).
  KHALTI_RETURN_URL: z.string().optional(),
  // eSewa ePay v2 — business pays to start a paid application (see utils/esewa.ts),
  // same role as the Khalti block above. Optional: without ESEWA_SECRET_KEY /
  // ESEWA_RETURN_BASE_URL, selecting eSewa at pay time fails with a clear error.
  ESEWA_SECRET_KEY: z.string().optional(),
  ESEWA_MERCHANT_CODE: z.string().default('EPAYTEST'),
  ESEWA_BASE_URL: z.string().default('https://rc-epay.esewa.com.np/api/epay/main/v2/form'),
  ESEWA_STATUS_URL: z.string().default('https://rc.esewa.com.np/api/epay/transaction/status/'),
  // Absolute origin of this backend — used to build the checkout/success/failure
  // URLs eSewa's browser flow needs (unlike Khalti, eSewa gives no single
  // "initiate" API call that returns a hosted URL for us).
  ESEWA_RETURN_BASE_URL: z.string().optional(),
  // connectIPS (NCHL) e-payment — same role as eSewa above (see utils/connectips.ts).
  // Optional as a block: without MERCHANT_ID / APP_ID / PRIVATE_KEY / RETURN_BASE_URL,
  // selecting connectIPS at pay time fails with a clear error. The success/failure
  // URLs are NOT sent per-request — NCHL registers them against the merchant, so
  // give NCHL `${CONNECTIPS_RETURN_BASE_URL}/api/payments/connectips/success` and
  // `/failure`.
  CONNECTIPS_MERCHANT_ID: z.string().optional(),
  CONNECTIPS_APP_ID: z.string().optional(),
  CONNECTIPS_APP_NAME: z.string().default('Kolab'),
  // Basic-auth password for the validatetxn API (username = APP_ID).
  CONNECTIPS_APP_PASSWORD: z.string().optional(),
  // RSA private key from NCHL's CREDITOR.pfx, as PEM. Accepts literal "\n"
  // escapes or the whole PEM base64-encoded, so it fits a single env line.
  // Convert with: openssl pkcs12 -in CREDITOR.pfx -nocerts -nodes -legacy -out key.pem
  CONNECTIPS_PRIVATE_KEY: z.string().optional(),
  CONNECTIPS_GATEWAY_URL: z.string().default('https://uat.connectips.com/connectipswebgw/loginpage'),
  CONNECTIPS_VALIDATE_URL: z.string().default('https://uat.connectips.com/connectipswebws/api/creditor/validatetxn'),
  // Absolute public origin of this backend — builds the checkout page URL.
  CONNECTIPS_RETURN_BASE_URL: z.string().optional(),
  // SMS gateways (Nepal). sendSms() tries SMS Pasal first, then falls back to
  // Sparrow SMS. It only sends when at least one is configured — otherwise it
  // logs and no-ops, so the signup / forgot-password OTP flows keep working
  // without a gateway. SMS is used for those two OTPs only, never for other
  // notifications.
  //
  // SMS Pasal (primary). Configured by SMSPASAL_API_KEY.
  SMSPASAL_API_KEY: z.string().optional(),
  // Approved sender identity for SMS Pasal. Falls back to "Kolab" when unset.
  SMSPASAL_SENDER_ID: z.string().optional(),
  // Optional campaign / route overrides (account defaults are used when unset).
  SMSPASAL_CAMPAIGN_ID: z.string().optional(),
  SMSPASAL_ROUTE_ID: z.string().optional(),
  // Sparrow SMS (fallback). Configured by SPARROW_SMS_TOKEN.
  SPARROW_SMS_TOKEN: z.string().optional(),
  // Sender name shown on the SMS. Falls back to "Kolab" when unset; override
  // only if a different sender identity has been approved with Sparrow.
  SPARROW_SMS_FROM: z.string().optional(),
  // Socket.IO cross-instance broadcast — required whenever the backend runs as more
  // than one process/instance (e.g. Render autoscaling). Without it, each instance
  // only knows about the sockets connected to itself, so a message/typing event from
  // a user on instance A silently never reaches a user on instance B. Optional because
  // local dev and any single-instance deployment work fine with Socket.IO's default
  // in-memory adapter.
  REDIS_URL: z.string().optional(),
  // Second, non-evicting Redis for BullMQ job queues, the notification queue,
  // the OTP fast path and counters (see config/redis.ts getQueueRedis()).
  // Optional and fully independent of REDIS_URL: when unset, queued work runs
  // inline and OTP verification reads straight from Postgres exactly as before.
  REDIS_QUEUE_URL: z.string().optional(),
  // Per-instance Prisma connection-pool size (see prisma.ts). Optional —
  // defaults to 5. Raise only after confirming instances × limit stays under
  // the Postgres connection ceiling, or when pointing DATABASE_URL at a
  // transaction-mode pooler (then the pool can be larger).
  DB_CONNECTION_LIMIT: z.string().optional(),
  // Queries at or above this many milliseconds are logged at warn in
  // non-development environments (see prisma.ts). Optional — defaults to 300.
  SLOW_QUERY_LOG_MS: z.string().optional(),
  // Sentry performance tracing sample rate (0–1). Optional — defaults to 0
  // (tracing off). A small value like 0.1 gives useful latency/APM data at
  // negligible cost for this traffic volume.
  SENTRY_TRACES_SAMPLE_RATE: z.string().optional(),

  // ── Resource threshold alerts (see jobs/resourceAlerts.ts) ────────────────
  // Where the "you're approaching a plan limit" email goes.
  ALERT_EMAIL: z.string().default('sundarban007@gmail.com'),
  // How often the checker runs, and how long it waits before re-alerting on
  // the same resource once it's already fired (resets early if the resource
  // drops back under threshold and re-crosses it).
  RESOURCE_ALERT_CHECK_MINUTES: z.string().optional(),
  RESOURCE_ALERT_COOLDOWN_MINUTES: z.string().optional(),
  // Render Postgres disk size for the `kolab-db` plan, in MB — set this to
  // match whatever plan is actually selected in the dashboard (unknown from
  // here; kolab-db is dashboard-managed, not declared in render.yaml).
  // Defaults to 1024 (1 GB) as a placeholder.
  DB_STORAGE_ALERT_LIMIT_MB: z.string().optional(),
  // Postgres max_connections for the kolab-db plan. Defaults to 97, Render's
  // typical Basic-tier default — adjust to match the actual plan.
  DB_MAX_CONNECTIONS: z.string().optional(),
  // Both Redis instances are on the free 25 MB plan (render.yaml) — raise
  // these only if the plan is upgraded.
  REDIS_CACHE_LIMIT_MB: z.string().optional(),
  REDIS_QUEUE_LIMIT_MB: z.string().optional(),
  // kolab-api is on the starter plan (0.5 CPU / 512 MB, render.yaml).
  WEB_MEMORY_LIMIT_MB: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

/**
 * FRONTEND_URL doubles as the comma-separated CORS allow-list, so anything
 * that builds a user-facing link must use only the first (canonical) origin.
 */
export const frontendBaseUrl = env.FRONTEND_URL.split(',')[0].trim().replace(/\/+$/, '');
