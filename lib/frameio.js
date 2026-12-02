// Frame.io V4 through Adobe sign-in. An admin connects once; the refresh token is kept encrypted and renewed automatically.
import { redis, seal, unseal, getSecret, setSecret } from './core.js';

const IMS = 'https://ims-na1.adobelogin.com/ims';
export const FIO_SCOPES = 'openid,AdobeID,profile,email,offline_access,additional_info.roles';
const err = (m, status = 503, code = 'server_not_connected') => Object.assign(new Error(m), { status, code });
export function creds() {
  const id = String(process.env.FRAMEIO_CLIENT_ID || '').trim(), secret = String(process.env.FRAMEIO_CLIENT_SECRET || '').trim();
  if (!id || !secret) throw err('Frame.io is not set up: add FRAMEIO_CLIENT_ID and FRAMEIO_CLIENT_SECRET (Adobe OAuth Web App) in Vercel, redeploy, then press Connect Frame.io in Server admin.');
  return { id, secret };
}
export const authorizeUrl = (redirect, state) => { const { id } = creds(); return `${IMS}/authorize/v2?` + new URLSearchParams({ client_id: id, scope: FIO_SCOPES, response_type: 'code', redirect_uri: redirect, state }); };

async function ims(params) {
  const { id, secret } = creds();
  const r = await fetch(`${IMS}/token/v3`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.access_token) throw err('Adobe sign-in failed: ' + (j.error_description || j.error || r.status));
  return j;
}
async function keep(j) {
  if (j.refresh_token) await setSecret('FRAMEIO_REFRESH_TOKEN', j.refresh_token);
  const secs = Math.max(300, Number(j.expires_in) > 100000 ? Number(j.expires_in) / 1000 : Number(j.expires_in) || 3600); // IMS may report ms or s
  await redis('SET', 'fio:access', seal(j.access_token), 'EX', String(Math.floor(secs - 120)));
  return j.access_token;
}
export async function connectWithCode(code, redirect) { const j = await ims({ grant_type: 'authorization_code', code, redirect_uri: redirect }); await keep(j); return j; }
export async function disconnect() { await setSecret('FRAMEIO_REFRESH_TOKEN', ''); await redis('DEL', 'fio:access'); await redis('DEL', 'fio:who'); }
export async function accessToken(force = false) {
  if (!force) { const c = await redis('GET', 'fio:access'); if (c) { try { return unseal(c); } catch {} } }
  const rt = await getSecret('FRAMEIO_REFRESH_TOKEN');
  if (!rt) throw err('Frame.io is not connected. An admin presses Connect Frame.io in Server admin and signs in with the MARZ Frame.io login.');
  try { return await keep(await ims({ grant_type: 'refresh_token', refresh_token: rt })); }
  catch (e) { throw err('Frame.io sign-in expired or was revoked. An admin presses Connect Frame.io in Server admin again. (' + e.message + ')'); }
}
// Call the V4 API. Retries once with a fresh token, and once with the experimental version header if media links are refused.
export async function fio(method, path, body) {
  let tok = await accessToken(); let exp = false;
  for (let i = 0; i < 3; i++) {
    const h = { Authorization: 'Bearer ' + tok, Accept: 'application/json' }; if (body) h['Content-Type'] = 'application/json'; if (exp) h['api-version'] = 'experimental';
    const r = await fetch('https://api.frame.io' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && i === 0) { tok = await accessToken(true); continue; }
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : {}; } catch {}
    if (!r.ok && !exp && /media_links|include/i.test(t)) { exp = true; continue; }
    if (!r.ok) { const m = j?.errors?.map(e => e.detail || e.title).join('; ') || j?.message || t.slice(0, 200); throw Object.assign(new Error('Frame.io ' + r.status + ': ' + (r.status === 403 && /<html/i.test(t) ? 'access refused. The connected Adobe login may not have Frame.io API access to this account.' : m)), { status: r.status === 404 ? 404 : 502, code: r.status === 401 ? 'not_connected' : 'error' }); }
    return j;
  }
}
export async function whoami() { const c = await redis('GET', 'fio:who'); if (c) return JSON.parse(c); const j = await fio('GET', '/v4/me'); const w = { name: j?.data?.name || '', email: j?.data?.email || '' }; await redis('SET', 'fio:who', JSON.stringify(w), 'EX', '86400'); return w; }
