// Provider abstraction for bulk delivery. Campaign management, recipient
// selection, the dispatcher and analytics only see these interfaces; swapping
// Resend for another ESP (or adding an SMS gateway) means one adapter here.
import { env } from '../../config/env';
import { emailProviderInUse, sendEmailWithResult } from '../../utils/email/core';
import { sendSmsWithResult, smsProviderInUse } from '../../utils/sms';

export type ProviderResult =
  | { ok: true; messageId: string | null }
  | { ok: false; code: string; message: string; retryable: boolean; fatal: boolean };

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string;
};

export interface EmailProvider {
  readonly name: string;
  /** Duplicate submissions with the same key are dropped by the provider. */
  readonly supportsIdempotency: boolean;
  /** Sends delivery/bounce/complaint events back (webhooks). */
  readonly reportsDelivery: boolean;
  send(msg: EmailMessage): Promise<ProviderResult>;
}

export interface SmsProvider {
  readonly name: string;
  readonly supportsIdempotency: boolean;
  readonly reportsDelivery: boolean;
  send(to: string, text: string, opts: { unicode: boolean }): Promise<ProviderResult>;
}

const strip = <T extends { provider?: unknown }>(r: T) => {
  const { provider: _p, ...rest } = r;
  return rest as Omit<T, 'provider'>;
};

const resendProvider: EmailProvider = {
  name: 'resend',
  supportsIdempotency: true,
  reportsDelivery: true,
  send: async (m) => strip(await sendEmailWithResult({ ...m, via: 'resend', from: env.BULK_EMAIL_FROM })) as ProviderResult,
};

const smtpProvider: EmailProvider = {
  name: 'smtp',
  supportsIdempotency: false,
  reportsDelivery: false,
  send: async (m) => strip(await sendEmailWithResult({ ...m, via: 'smtp', from: env.BULK_EMAIL_FROM })) as ProviderResult,
};

const smsPasalProvider: SmsProvider = {
  name: 'smspasal',
  supportsIdempotency: false,
  reportsDelivery: false,
  send: async (to, text, o) => strip(await sendSmsWithResult(to, text, { ...o, via: 'smspasal' })) as ProviderResult,
};

const sparrowProvider: SmsProvider = {
  name: 'sparrow',
  supportsIdempotency: false,
  reportsDelivery: false,
  send: async (to, text, o) => strip(await sendSmsWithResult(to, text, { ...o, via: 'sparrow' })) as ProviderResult,
};

let override: { email?: EmailProvider | null; sms?: SmsProvider | null } = {};

/** Tests and the load-test script inject a recording provider here. */
export function setBulkProvidersForTesting(p: { email?: EmailProvider | null; sms?: SmsProvider | null }): void {
  override = p;
}

export function getEmailProvider(): EmailProvider | null {
  if (override.email !== undefined) return override.email;
  const name = env.BULK_EMAIL_PROVIDER ?? emailProviderInUse();
  return name === 'resend' ? resendProvider : name === 'smtp' ? smtpProvider : null;
}

export function getSmsProvider(): SmsProvider | null {
  if (override.sms !== undefined) return override.sms;
  const name = env.BULK_SMS_PROVIDER ?? smsProviderInUse();
  return name === 'smspasal' ? smsPasalProvider : name === 'sparrow' ? sparrowProvider : null;
}

export function getProvider(channel: 'EMAIL' | 'SMS'): EmailProvider | SmsProvider | null {
  return channel === 'EMAIL' ? getEmailProvider() : getSmsProvider();
}
