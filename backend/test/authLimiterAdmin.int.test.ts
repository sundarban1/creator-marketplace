import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { hasDb, resetDb } from './helpers';
import prisma from '../src/prisma';
import { authLimiter } from '../src/middleware/rateLimit';

// Super-admin logins are exempt from the IP-based "Too many attempts" limiter;
// everyone else still hits it. Outside production the limit floor is 200.
const d = hasDb ? describe : describe.skip;

d('authLimiter super-admin exemption (integration)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth/login', authLimiter);
  app.post('/api/auth/login', (_req, res) => { res.status(401).json({ success: false }); });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/login`;
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  beforeEach(async () => { await resetDb(); });

  const post = (email: string) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'wrong' }) }).then((r) => r.status);

  it('locks out a normal user after the limit but never an admin on the same IP', async () => {
    const adminEmail = `admin-${randomUUID()}@test.dev`;
    await prisma.user.create({ data: { email: adminEmail, password: 'x', role: 'ADMIN' } });
    const creatorEmail = `creator-${randomUUID()}@test.dev`;
    await prisma.user.create({ data: { email: creatorEmail, password: 'x', role: 'CREATOR' } });

    let last = 0;
    for (let i = 0; i < 201; i++) last = await post(creatorEmail);
    expect(last).toBe(429);
    expect(await post(`nobody-${randomUUID()}@test.dev`)).toBe(429);

    // Same IP, bucket exhausted — admin still reaches the login handler
    // (any casing of the email).
    expect(await post(adminEmail)).toBe(401);
    expect(await post(adminEmail.toUpperCase())).toBe(401);
  }, 60_000);
});
