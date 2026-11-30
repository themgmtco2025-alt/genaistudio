// Document store used by the page's db shim. Same shapes as the claude.ai artifact database.
import { guard, body, send, okPath, docGet, docSet, docDel, colAll, redis } from '../lib/core.js';

const ADMIN_WRITE = /^(access|settings)(\/|$)/;
function canWrite(path, id, s) {
  if (s.role === 'Admin') return true;
  if (ADMIN_WRITE.test(path)) return false;
  if (path === 'requests') return id === s.uid;
  const m = path.match(/^data\/users\/([^/]+)\//); if (m) return m[1] === s.uid;
  return true;
}

export default guard(async (req, res, s) => {
  const b = await body(req); const { op, path, id } = b;
  if (!okPath(path)) return send(res, 400, { error: 'Bad path' });
  if (id != null && !/^[\w\-.:@]{1,200}$/.test(String(id))) return send(res, 400, { error: 'Bad id' });
  if (op === 'get') {
    let d = await docGet(path, String(id));
    if (path === 'access' && id === 'list') { // logins on this server are the access list
      const a = await redis('HGETALL', 'users') || []; const acc = Array.isArray(d?.accounts) ? d.accounts.slice() : [];
      for (let i = 0; i < a.length; i += 2) { const u = JSON.parse(a[i + 1]); const at = acc.findIndex(x => x.email === u.email); const row = { ...(at >= 0 ? acc[at] : {}), email: u.email, uid: u.uid, name: u.name || '', role: u.role, higgsfield: 'own', slack: 'own' }; if (at >= 0) acc[at] = row; else acc.push(row); }
      d = { ...(d || {}), accounts: acc };
    }
    return send(res, 200, { doc: d });
  }
  if (op === 'list') {
    let L = await colAll(path); const q = b.query || {};
    for (const w of q.where || []) L = L.filter(d => { const v = d[w[0]]; switch (w[1]) { case '==': return v === w[2]; case '!=': return v !== w[2]; case '>': return v > w[2]; case '>=': return v >= w[2]; case '<': return v < w[2]; case '<=': return v <= w[2]; case 'in': return Array.isArray(w[2]) && w[2].includes(v); default: return true; } });
    if (q.orderBy) { const [f, dir] = q.orderBy; L.sort((x, y) => (x[f] > y[f] ? 1 : x[f] < y[f] ? -1 : 0) * (dir === 'desc' ? -1 : 1)); }
    if (q.limit) L = L.slice(0, Math.min(5000, Number(q.limit) || 5000));
    return send(res, 200, { docs: L });
  }
  if (!canWrite(path, String(id), s)) return send(res, 403, { error: 'Not allowed to change this' });
  const data = b.data && typeof b.data === 'object' ? b.data : {};
  if (JSON.stringify(data).length > 900000) return send(res, 413, { error: 'Too large' });
  if (op === 'set') { await docSet(path, String(id), data); return send(res, 200, { ok: true }); }
  if (op === 'update') { const cur = await docGet(path, String(id)); if (!cur) return send(res, 404, { error: 'No such document' }); await docSet(path, String(id), { ...cur, ...data }); return send(res, 200, { ok: true }); }
  if (op === 'delete') { await docDel(path, String(id)); return send(res, 200, { ok: true }); }
  send(res, 400, { error: 'Unknown op' });
});
