// "Connect Frame.io": GET /api/frameio?start=1 (admin) → Adobe sign-in → back here with ?code=…
// POST {action:'status'|'disconnect'} for Server admin.
import crypto from 'node:crypto';
import { readSession, body, send } from '../lib/core.js';
import { authorizeUrl, connectWithCode, disconnect, whoami, creds } from '../lib/frameio.js';

const origin = req => 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
const back = (res, msg) => { res.statusCode = 302; res.setHeader('Location', '/admin?frameio=' + encodeURIComponent(msg)); res.end(); };

export default async function handler(req, res) {
  const s = readSession(req);
  try {
    if (req.method === 'POST') {
      const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) return send(res, 403, { error: 'Cross-site request refused' });
      if (s?.role !== 'Admin') return send(res, 403, { error: 'Admins only' });
      const b = await body(req);
      if (b.action === 'disconnect') { await disconnect(); return send(res, 200, { ok: true }); }
      let setup = true; try { creds(); } catch { setup = false; }
      if (!setup) return send(res, 200, { setup: false, connected: false, redirect: origin(req) + '/api/frameio' });
      try { const w = await whoami(); return send(res, 200, { setup: true, connected: true, who: w, redirect: origin(req) + '/api/frameio' }); }
      catch (e) { return send(res, 200, { setup: true, connected: false, error: e.message, redirect: origin(req) + '/api/frameio' }); }
    }
    const u = new URL(req.url, origin(req)); const redirect = origin(req) + '/api/frameio';
    const sc = (String(req.headers.cookie || '').match(/(?:^|;\s*)marz_f=([^;]+)/) || [])[1];
    if (u.searchParams.get('start')) {
      if (s?.role !== 'Admin') return back(res, 'Only an admin can connect Frame.io.');
      const state = crypto.randomBytes(16).toString('hex');
      res.setHeader('Set-Cookie', `marz_f=${state}; Path=/api/frameio; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
      res.statusCode = 302; res.setHeader('Location', authorizeUrl(redirect, state)); return res.end();
    }
    if (u.searchParams.get('error')) return back(res, 'Adobe sign-in was cancelled: ' + u.searchParams.get('error'));
    const code = u.searchParams.get('code'); if (!code) return back(res, 'Nothing to do.');
    if (s?.role !== 'Admin') return back(res, 'Sign in to GenAI Studio as an admin first.');
    if (!sc || u.searchParams.get('state') !== sc) return back(res, 'Sign-in expired. Press Connect Frame.io again.');
    await connectWithCode(code, redirect);
    res.setHeader('Set-Cookie', 'marz_f=; Path=/api/frameio; Max-Age=0');
    let who = ''; try { const w = await whoami(); who = w.email || w.name; } catch (e) { return back(res, 'Signed in to Adobe, but Frame.io refused access: ' + e.message); }
    back(res, 'connected' + (who ? ':' + who : ''));
  } catch (e) { back(res, 'Frame.io: ' + String(e.message || e).slice(0, 200)); }
}
