// "Sign in with Google": GET /api/google starts, Google sends the person back to /api/google?code=...
// Only people already added in Server admin › People (or ADMIN_EMAIL) can get in.
import crypto from 'node:crypto';
import { redis, makeSession, cookie, hashPw } from '../lib/core.js';

const origin = req => 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
const back = (res, msg) => { res.statusCode = 302; res.setHeader('Location', '/?signin=' + encodeURIComponent(msg)); res.end(); };

export default async function handler(req, res) {
  try {
    const id = process.env.GOOGLE_CLIENT_ID, secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!id || !secret) return back(res, 'Google sign-in is not set up yet.');
    const u = new URL(req.url, origin(req)); const redirect = origin(req) + '/api/google';
    const stateCookie = (String(req.headers.cookie || '').match(/(?:^|;\s*)marz_g=([^;]+)/) || [])[1];
    if (!u.searchParams.get('code')) {
      if (u.searchParams.get('error')) return back(res, 'Google sign-in was cancelled.');
      const state = crypto.randomBytes(16).toString('hex');
      res.setHeader('Set-Cookie', `marz_g=${state}; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
      const q = new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
      res.statusCode = 302; res.setHeader('Location', 'https://accounts.google.com/o/oauth2/v2/auth?' + q); return res.end();
    }
    if (!stateCookie || u.searchParams.get('state') !== stateCookie) return back(res, 'Sign-in expired. Try again.');
    const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: u.searchParams.get('code'), client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: 'authorization_code' }) });
    const tj = await tr.json(); if (!tr.ok || !tj.id_token) return back(res, 'Google did not confirm the sign-in.');
    // The id_token came straight from Google's token endpoint over HTTPS, so its claims can be read directly.
    const claims = JSON.parse(Buffer.from(tj.id_token.split('.')[1], 'base64url').toString());
    if (claims.aud !== id || !claims.email_verified) return back(res, 'That Google account could not be verified.');
    const email = String(claims.email).toLowerCase();
    let raw = await redis('HGET', 'users', email); let user = raw ? JSON.parse(raw) : null;
    if (!user && email === String(process.env.ADMIN_EMAIL || '').toLowerCase()) {
      user = { uid: 'u' + crypto.randomBytes(6).toString('hex'), email, name: claims.name || 'Admin', role: 'Admin', pw: null, ts: Date.now() };
      await redis('HSET', 'users', email, JSON.stringify(user));
    }
    if (!user) return back(res, email + ' does not have access. Ask an admin to add you in Server admin › People.');
    if (!user.name && claims.name) { user.name = claims.name; await redis('HSET', 'users', email, JSON.stringify(user)); }
    res.setHeader('Set-Cookie', [cookie(makeSession(user)), 'marz_g=; Path=/api/google; Max-Age=0']);
    res.statusCode = 302; res.setHeader('Location', '/'); res.end();
  } catch (e) { back(res, 'Google sign-in failed: ' + String(e.message || e).slice(0, 120)); }
}
