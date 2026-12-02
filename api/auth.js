// Sign in / out / who am I. First admin comes from ADMIN_EMAIL + ADMIN_PASSWORD env vars.
import crypto from 'node:crypto';
import { redis, guard, body, send, makeSession, readSession, cookie, hashPw, checkPw } from '../lib/core.js';

async function getUser(email) { const v = await redis('HGET', 'users', email); return v ? JSON.parse(v) : null; }

export default guard(async (req, res) => {
  const b = await body(req); const act = b.action;
  if (act === 'me') { const s = readSession(req); if (!s) return send(res, 200, { user: null }); const u = await getUser(s.email); if (!u) return send(res, 200, { user: null }); return send(res, 200, { user: { uid: u.uid, email: u.email, name: u.name || '', role: u.role, hasPw: !!u.pw } }); }
  if (act === 'config') return send(res, 200, { google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) });
  if (act === 'logout') { res.setHeader('Set-Cookie', cookie('')); return send(res, 200, { ok: true }); }
  if (act === 'login') {
    const email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    if (!email || !pw) return send(res, 400, { error: 'Email and password, please.' });
    const lockKey = 'fail:' + email; const fails = Number(await redis('GET', lockKey) || 0);
    if (fails >= 8) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    let u = await getUser(email);
    // ADMIN_EMAIL + ADMIN_PASSWORD in Vercel always let the main admin in (and act as their recovery key).
    const clean = v => String(v || '').trim().replace(/^(['"])(.*)\1$/, '$2');
    const aEmail = clean(process.env.ADMIN_EMAIL).toLowerCase(), aPw = clean(process.env.ADMIN_PASSWORD);
    if (email === aEmail && aPw && pw === aPw && (!u || !u.pw || !checkPw(pw, u.pw))) {
      u = u ? { ...u, role: 'Admin', pw: hashPw(pw) } : { uid: 'u' + crypto.randomBytes(6).toString('hex'), email, name: 'Admin', role: 'Admin', pw: hashPw(pw), ts: Date.now() };
      await redis('HSET', 'users', email, JSON.stringify(u));
    }
    if (!u || !u.pw) console.log('login: no usable account', JSON.stringify({ adminEmailSet: !!aEmail, adminEmailMatches: email === aEmail, adminPasswordSet: !!aPw, userExists: !!u }));
    if (!u || !u.pw || !checkPw(pw, u.pw)) { await redis('SET', lockKey, String(fails + 1), 'EX', '900'); return send(res, 401, { error: 'Email or password is wrong.' }); }
    await redis('DEL', lockKey);
    res.setHeader('Set-Cookie', cookie(makeSession(u)));
    return send(res, 200, { user: { uid: u.uid, email: u.email, name: u.name || '', role: u.role } });
  }
  if (act === 'reset') {
    // One-time link made by an admin in Server admin › People. Good for 24 hours, works once.
    const token = String(b.token || ''), pw = String(b.password || '');
    if (pw.length < 10) return send(res, 400, { error: 'Password must be 10+ characters.' });
    const key = 'reset:' + crypto.createHash('sha256').update(token).digest('hex');
    const email = token && await redis('GET', key);
    if (!email) return send(res, 400, { error: 'This reset link has expired or was already used. Ask an admin for a new one.' });
    const u = await getUser(email); if (!u) return send(res, 400, { error: 'This account no longer exists.' });
    u.pw = hashPw(pw); u.pwTs = Date.now();
    await redis('HSET', 'users', email, JSON.stringify(u)); await redis('DEL', key); await redis('DEL', 'fail:' + email);
    res.setHeader('Set-Cookie', cookie(makeSession(u)));
    return send(res, 200, { user: { uid: u.uid, email: u.email, name: u.name || '', role: u.role } });
  }
  if (act === 'changepw') {
    const s = readSession(req); if (!s) return send(res, 401, { error: 'Please sign in first.' });
    const u = await getUser(s.email); if (!u) return send(res, 401, { error: 'Please sign in first.' });
    const cur = String(b.current || ''), pw = String(b.password || '');
    if (u.pw && !checkPw(cur, u.pw)) return send(res, 400, { error: 'Current password is wrong.' });
    if (pw.length < 10) return send(res, 400, { error: 'New password must be 10+ characters.' });
    u.pw = hashPw(pw); u.pwTs = Date.now(); await redis('HSET', 'users', s.email, JSON.stringify(u));
    return send(res, 200, { ok: true });
  }
  send(res, 400, { error: 'Unknown action' });
}, { public: true });
