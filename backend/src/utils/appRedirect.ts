import type { Response } from 'express';

// Hands a payment-gateway browser tab back to the mobile app's custom URL
// scheme (kolab://…).
//
// A bare `302 Location: kolab://…` is not enough: Android Chrome / Custom Tabs
// block navigation to an external app scheme unless it comes from a user
// gesture, and gateways like eSewa reach our callback via their own automatic
// redirect — so the tab just sat on the callback URL ("stuck"). This page
// tries the redirect immediately (JS + meta refresh, which iOS's
// ASWebAuthenticationSession and most Android browsers honour) and always
// shows a "Return to Kolab" button — a real tap satisfies Chrome's gesture
// rule. The payment itself is already confirmed server-side before this runs.
export function sendAppRedirect(res: Response, appUrl: string): void {
  const safe = appUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const jsUrl = JSON.stringify(appUrl).replace(/</g, '\\u003c');

  // Helmet's default CSP forbids the inline script; scope a permissive-enough
  // policy to this one response (same approach as esewaCheckoutCsp).
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'");
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).type('html').send(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="refresh" content="0;url=${safe}" />
    <title>Returning to Kolab…</title>
  </head>
  <body style="font-family:-apple-system,system-ui,sans-serif;text-align:center;padding:64px 24px;color:#111827;">
    <p style="font-size:17px;margin:0 0 24px;">Returning you to the Kolab app…</p>
    <a href="${safe}" style="display:inline-block;background:#4F46E5;color:#fff;text-decoration:none;padding:14px 28px;border-radius:12px;font-size:16px;font-weight:600;">Return to Kolab</a>
    <script>window.location.replace(${jsUrl});</script>
  </body>
</html>`);
}
