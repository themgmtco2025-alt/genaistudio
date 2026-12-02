// Sign in / out / who am I. First admin comes from ADMIN_EMAIL + ADMIN_PASSWORD env vars.
import crypto from 'node:crypto';
import { redis, guard, body, send, makeSession, readSession, cookie, hashPw, checkPw } from '../lib/core.js';

async function getUser(email) { const v = await redis('HGET', 'users', email); return v ? JSON.parse(v) : null; }

export default guard(async (req, res) => {
  const b = await body(req); const act = b.action;
  if (act === 'me') { const s = readSession(req); if (!s) return send(res, 200, { user: null }); const u = await getUser(s.email); if (!u) return send(res, 200, { user: null }); return send(res, 200, { user: { uid: u.uid, email: u.email, name: u.name || '', role: u.role } }); }
  if (act === 'config') return send(res, 200, { google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) });
  if (act === 'logout') { res.setHeader('Set-Cookie', cookie('')); return send(res, 200, { ok: true }); }
  if (act === 'login') {
    const email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    if (!email || !pw) return send(res, 400, { error: 'Email and password, please.' });
    const lockKey = 'fail:' + email; const fails = Number(await redis('GET', lockKey) || 0);
    if (fails >= 8) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    let u = await getUser(email);
    if (!u && email === String(process.env.ADMIN_EMAIL || '').toLowerCase() && process.env.ADMIN_PASSWORD && pw === process.env.ADMIN_PASSWORD) {
      u = { uid: 'u' + crypto.randomBytes(6).toString('hex'), email, name: 'Admin', role: 'Admin', pw: hashPw(pw), ts: Date.now() };
      await redis('HSET', 'users', email, JSON.stringify(u));
    }
    if (!u || !u.pw || !checkPw(pw, u.pw)) { await redis('SET', lockKey, String(fails + 1), 'EX', '900'); return send(res, 401, { error: 'Email or password is wrong.' }); }
    await redis('DEL', lockKey);
    res.setHeader('Set-Cookie', cookie(makeSession(u)));
    return send(res, 200, { user: { uid: u.uid, email: u.email, name: u.name || '', role: u.role } });
  }
  send(res, 400, { error: 'Unknown action' });
}, { public: true });
