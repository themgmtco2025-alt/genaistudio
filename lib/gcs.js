// Google Cloud Storage with the service account in GOOGLE_SERVICE_ACCOUNT_JSON (no SDK needed).
// Browsers upload straight to the bucket through resumable sessions, so big files never pass through Vercel.
import crypto from 'node:crypto';

const err = (m, status = 500) => Object.assign(new Error(m), { status });
export function bucket() { const b = String(process.env.GCS_BUCKET || '').trim().replace(/^gs:\/\//, '').replace(/\/+$/, ''); if (!b) throw err('GCS_BUCKET is not set in Vercel environment variables.'); return b; }
export function cred() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON; if (!raw) throw err('GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel environment variables.');
  let c; try { c = JSON.parse(raw); } catch { throw err('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the whole key file.'); }
  if (!c.client_email || !c.private_key) throw err('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.');
  return c;
}
const b64u = b => Buffer.from(b).toString('base64url');
const toks = {};
export async function token(scope = 'https://www.googleapis.com/auth/devstorage.read_write') {
  const tok = toks[scope]; if (tok && tok.exp > Date.now() + 60000) return tok.v;
  const c = cred(); const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: c.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(head + '.' + claim).sign(c.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + claim + '.' + sig }) });
  const j = await r.json(); if (!r.ok || !j.access_token) throw err('Google Cloud sign-in failed: ' + (j.error_description || j.error || r.status));
  toks[scope] = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }; return j.access_token;
}
const enc3986 = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = p => p.split('/').map(enc3986).join('/');

// Start a resumable upload. The browser then PUTs the bytes to the returned session URL.
export async function startUpload(name, size, type, origin, meta = {}) {
  const u = `https://storage.googleapis.com/upload/storage/v1/b/${bucket()}/o?uploadType=resumable&name=${enc3986(name)}`;
  const r = await fetch(u, { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type || 'application/octet-stream', 'X-Upload-Content-Length': String(size), Origin: origin }, body: JSON.stringify({ name, contentType: type || 'application/octet-stream', metadata: meta }) });
  const loc = r.headers.get('location'); if (!r.ok || !loc) { const t = await r.text().catch(() => ''); throw err('Google Cloud refused the upload (' + r.status + '): ' + t.slice(0, 300), 502); }
  return loc;
}
export async function stat(name) {
  const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${bucket()}/o/${enc3986(name)}`, { headers: { Authorization: 'Bearer ' + await token() } });
  if (r.status === 404) return null; if (!r.ok) throw err('Google Cloud: ' + r.status, 502); return r.json();
}
export async function remove(name) {
  const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${bucket()}/o/${enc3986(name)}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + await token() } });
  if (!r.ok && r.status !== 404) throw err('Google Cloud delete failed: ' + r.status, 502);
}
// Short-lived private link (V4 signed URL) to view or download one file.
export function signedUrl(name, { seconds = 3600, download = '' } = {}) {
  const c = cred(); const host = 'storage.googleapis.com';
  const d = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); const day = d.slice(0, 8);
  const scope = `${day}/auto/storage/goog4_request`;
  const q = { 'X-Goog-Algorithm': 'GOOG4-RSA-SHA256', 'X-Goog-Credential': `${c.client_email}/${scope}`, 'X-Goog-Date': d, 'X-Goog-Expires': String(Math.min(604800, seconds)), 'X-Goog-SignedHeaders': 'host' };
  if (download) q['response-content-disposition'] = `attachment; filename="${download.replace(/["\\\r\n]/g, '_')}"`;
  const qs = Object.keys(q).sort().map(k => enc3986(k) + '=' + enc3986(q[k])).join('&');
  const path = '/' + bucket() + '/' + encPath(name);
  const canon = ['GET', path, qs, 'host:' + host, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const sts = ['GOOG4-RSA-SHA256', d, scope, crypto.createHash('sha256').update(canon).digest('hex')].join('\n');
  const sig = crypto.createSign('RSA-SHA256').update(sts).sign(c.private_key, 'hex');
  return `https://${host}${path}?${qs}&X-Goog-Signature=${sig}`;
}
