// Admin only: people (logins) and provider keys. Keys are write-only: never returned.
import crypto from 'node:crypto';
import { secretStatus, redis, guard, body, send, hashPw, setSecret, secretNames } from '../lib/core.js';

export const PROVIDERS = {
  ANTHROPIC_API_KEY: 'Claude API key',
  MAGNIFIC_API_KEY: 'Magnific API key',
  HIGGSFIELD_API_KEY: 'Higgsfield API key (ID:SECRET)',
  FAL_KEY: 'fal API key',
  FRAMEIO_TOKEN: 'Frame.io token',
  SLACK_BOT_TOKEN: 'Slack bot token'
};

export default guard(async (req, res, s) => {
  const b = await body(req); const act = b.action;
  if (act === 'users') { const a = await redis('HGETALL', 'users') || []; const L = []; for (let i = 0; i < a.length; i += 2) { const u = JSON.parse(a[i + 1]); L.push({ uid: u.uid, email: u.email, name: u.name || '', role: u.role }); } return send(res, 200, { users: L }); }
  if (act === 'adduser') {
    const email = String(b.email || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'A valid email, please.' });
    const role = b.role === 'Admin' ? 'Admin' : 'Artist'; const pw = String(b.password || ''); if (pw && pw.length < 10) return send(res, 400, { error: 'Password must be 10+ characters, or leave it empty for Google sign-in only.' });
    const old = await redis('HGET', 'users', email); const prev = old ? JSON.parse(old) : null;
    const u = { uid: prev?.uid || 'u' + crypto.randomBytes(6).toString('hex'), email, name: String(b.name || prev?.name || '').slice(0, 80), role, pw: pw ? hashPw(pw) : (prev?.pw || null), ts: Date.now() };
    await redis('HSET', 'users', email, JSON.stringify(u)); return send(res, 200, { ok: true, uid: u.uid });
  }
  if (act === 'deluser') { const email = String(b.email || '').toLowerCase(); if (email === s.email) return send(res, 400, { error: 'You cannot remove yourself.' }); await redis('HDEL', 'users', email); return send(res, 200, { ok: true }); }
  if (act === 'resetlink') {
    const email = String(b.email || '').toLowerCase(); if (!await redis('HGET', 'users', email)) return send(res, 404, { error: 'No such person.' });
    const token = crypto.randomBytes(24).toString('base64url');
    await redis('SET', 'reset:' + crypto.createHash('sha256').update(token).digest('hex'), email, 'EX', '86400');
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return send(res, 200, { link: 'https://' + host + '/?reset=' + token });
  }
  if (act === 'info') { let sa = ''; try { sa = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '{}').client_email || ''; } catch {} return send(res, 200, { serviceAccount: sa, bucket: process.env.GCS_BUCKET || '' }); }
  if (act === 'keys') { const keys = []; for (const [k, label] of Object.entries(PROVIDERS)) { const st = await secretStatus(k); keys.push({ name: k, label, set: st === 'ok' || st === 'env', locked: st === 'locked' }); } return send(res, 200, { keys }); }
  if (act === 'setkey') { if (!PROVIDERS[b.name]) return send(res, 400, { error: 'Unknown key' }); await setSecret(b.name, String(b.value || '').trim()); return send(res, 200, { ok: true }); }
  if (act === 'usage') { const month = new Date().toISOString().slice(0, 7); const a = await redis('HGETALL', 'usage:' + month) || []; const rows = []; for (let i = 0; i < a.length; i += 2) { const [uid, model] = a[i].split('|'); rows.push({ uid, model, usd: Number(a[i + 1]) }); } return send(res, 200, { month, rows }); }
  send(res, 400, { error: 'Unknown action' });
}, { admin: true });
