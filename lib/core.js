// Shared helpers: storage (Upstash Redis REST), sessions, JSON I/O.
import crypto from 'node:crypto';

// Vercel's Upstash integration may add a custom prefix (e.g. STORAGE_KV_REST_API_URL), so look for any match.
const envFind = re => { for (const [k, v] of Object.entries(process.env)) if (re.test(k) && v) return v; return ''; };
const RURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || envFind(/(^|_)(KV|UPSTASH_REDIS)_REST_API_URL$|_REST_URL$/);
const RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || envFind(/(^|_)(KV|UPSTASH_REDIS)_REST_API_TOKEN$|UPSTASH_REDIS_REST_TOKEN$/);

export async function redis(...cmd) {
  if (!RURL || !RTOK) throw Object.assign(new Error('Storage is not set up: connect Upstash for Redis to this project in Vercel (Storage tab), then Redeploy. Found settings: ' + (Object.keys(process.env).filter(k => /KV|REDIS|UPSTASH/i.test(k)).join(', ') || 'none')), { status: 500 });
  const r = await fetch(RURL, { method: 'POST', headers: { Authorization: 'Bearer ' + RTOK, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error('Storage: ' + j.error);
  return j.result;
}

// ---- documents: one Redis hash per collection path ----
const okPath = p => typeof p === 'string' && p.length < 300 && /^[\w\-./]+$/.test(p) && !p.includes('..');
const ckey = p => 'col:' + p;
export async function docGet(col, id) { const v = await redis('HGET', ckey(col), id); return v ? JSON.parse(v) : null; }
export async function docSet(col, id, data) { await redis('HSET', ckey(col), id, JSON.stringify(data)); }
export async function docDel(col, id) { await redis('HDEL', ckey(col), id); }
export async function colAll(col) { const a = await redis('HGETALL', ckey(col)) || []; const out = []; for (let i = 0; i < a.length; i += 2) { try { out.push({ id: a[i], ...JSON.parse(a[i + 1]) }); } catch {} } return out; }
export { okPath };

// ---- secrets vault (API keys), AES-256-GCM with MASTER_KEY ----
function master() { const k = process.env.MASTER_KEY || ''; if (k.length < 32) throw Object.assign(new Error('MASTER_KEY is not set (32+ characters) in Vercel environment variables.'), { status: 500 }); return crypto.createHash('sha256').update(k).digest(); }
export function seal(text) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', master(), iv); const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64'); }
export function unseal(b64) { const b = Buffer.from(b64, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', master(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
export async function getSecret(name) { const v = await redis('HGET', 'secrets', name); if (v) { try { return unseal(v); } catch {} } return process.env[name] || ''; }
export async function setSecret(name, value) { if (value) await redis('HSET', 'secrets', name, seal(value)); else await redis('HDEL', 'secrets', name); }
export async function secretNames() { const k = await redis('HKEYS', 'secrets') || []; return k; }

// ---- passwords ----
export function hashPw(pw) { const salt = crypto.randomBytes(16); const h = crypto.scryptSync(String(pw), salt, 32); return salt.toString('hex') + ':' + h.toString('hex'); }
export function checkPw(pw, stored) { try { const [s, h] = String(stored).split(':'); const x = crypto.scryptSync(String(pw), Buffer.from(s, 'hex'), 32); return crypto.timingSafeEqual(x, Buffer.from(h, 'hex')); } catch { return false; } }

// ---- sessions: signed cookie ----
function sessKey() { const k = process.env.SESSION_SECRET || ''; if (k.length < 32) throw Object.assign(new Error('SESSION_SECRET is not set (32+ characters) in Vercel environment variables.'), { status: 500 }); return k; }
const b64u = b => Buffer.from(b).toString('base64url');
export function makeSession(user) { const body = b64u(JSON.stringify({ uid: user.uid, email: user.email, role: user.role, exp: Date.now() + 14 * 864e5 })); const sig = crypto.createHmac('sha256', sessKey()).update(body).digest('base64url'); return body + '.' + sig; }
export function readSession(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)marz_s=([^;]+)/); if (!m) return null;
  const [body, sig] = m[1].split('.'); if (!body || !sig) return null;
  const good = crypto.createHmac('sha256', sessKey()).update(body).digest('base64url');
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  const s = JSON.parse(Buffer.from(body, 'base64url').toString()); if (!s.exp || s.exp < Date.now()) return null; return s;
}
export const cookie = v => `marz_s=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${v ? 14 * 86400 : 0}`;

// ---- request helpers ----
export async function body(req) { if (req.body && typeof req.body === 'object') return req.body; let s = ''; for await (const c of req) s += c; try { return JSON.parse(s || '{}'); } catch { return {}; } }
export function send(res, status, obj) { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); }
export function guard(fn, opts = {}) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST' && !opts.get) return send(res, 405, { error: 'POST only' });
      if (req.method === 'POST') { const o = req.headers.origin; const h = req.headers.host; if (o && h && new URL(o).host !== h) return send(res, 403, { error: 'Cross-site request refused' }); }
      const s = readSession(req);
      if (!opts.public && !s) return send(res, 401, { error: 'Sign in first', code: 'signed_out' });
      if (opts.admin && s?.role !== 'Admin') return send(res, 403, { error: 'Admins only' });
      await fn(req, res, s);
    } catch (e) { send(res, e.status || 500, { error: String(e.message || e).slice(0, 500), code: e.code || 'error' }); }
  };
}
