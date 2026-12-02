/* MARZ GenAI Studio shim: gives the page the same window.claude.use(...) it had on claude.ai,
   backed by this server (/api/*) and MARZ's own API keys. */
(() => {
  const post = async (url, data) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(data || {}) }); let j = {}; try { j = await r.json(); } catch {} if (!r.ok) { const e = new Error(j.error || ('HTTP ' + r.status)); e.code = j.code || (r.status === 401 ? 'signed_out' : r.status === 429 ? 'rate_limited' : 'error'); e.status = r.status; throw e; } return j; };
  let me = null;

  /* ---- sign-in screen (sign in, reset from an admin's link, change password) ---- */
  const EYE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYEOFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17.9 17.9A10 10 0 0 1 12 19c-7 0-11-7-11-7a18 18 0 0 1 5.1-5.9M9.9 5.2A9 9 0 0 1 12 5c7 0 11 7 11 7a18 18 0 0 1-2.2 3.2M1 1l22 22"/></svg>';
  const pwField = (name, label, ac) => `<label>${label}<span style="position:relative;display:block"><input name="${name}" type="password" autocomplete="${ac}" required style="width:100%;padding:8px 38px 8px 8px;box-sizing:border-box"><button type="button" data-eye aria-label="Show password" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);background:none;border:0;cursor:pointer;color:#888;padding:4px">${EYE}</button></span></label>`;
  const card = inner => `<form style="background:#211e2a;color:#eee;padding:28px;border-radius:12px;width:min(360px,92vw);display:grid;gap:12px;box-sizing:border-box"><h1 style="margin:0;font-size:22px">MARZ GenAI Studio</h1>${inner}<div role="status" style="color:#f88;min-height:1em"></div></form>`;
  const linkBtn = 'background:none;border:0;color:#b9a6ff;cursor:pointer;padding:0;font:inherit;text-align:left';
  function overlay(html) {
    const w = document.createElement('div');
    w.setAttribute('style', 'position:fixed;inset:0;z-index:10000;background:#16141ccc;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif');
    w.innerHTML = html; document.body.appendChild(w);
    w.addEventListener('click', e => { const b = e.target.closest('[data-eye]'); if (!b) return; const i = b.parentElement.querySelector('input'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.innerHTML = show ? EYEOFF : EYE; b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); });
    return w;
  }
  const nextUrl = (() => { const n = new URLSearchParams(location.search).get('next') || ''; return /^\/(files|admin)(\?|$)/.test(n) ? n : ''; })();
  const signedIn = (w, user, done) => { if (nextUrl) { location.replace(nextUrl); return; } me = user; w.remove(); try { localStorage.removeItem('marz-signed-out'); } catch {} done(); };
  function resetUI(token) {
    return new Promise(done => {
      const w = overlay(card('<p style="margin:0;color:#bbb">Choose a new password (10+ characters).</p>' + pwField('p', 'New password', 'new-password') + pwField('p2', 'Type it again', 'new-password') + '<button style="padding:10px;font-weight:600">Save and sign in</button>'));
      w.style.background = '#16141c';
      const f = w.querySelector('form'), st = w.querySelector('[role=status]');
      f.addEventListener('submit', async ev => { ev.preventDefault(); st.textContent = ''; if (f.p.value !== f.p2.value) { st.textContent = 'The two passwords do not match.'; return; } try { const r = await post('/api/auth', { action: 'reset', token, password: f.p.value }); history.replaceState(null, '', location.pathname + location.hash); signedIn(w, r.user, done); } catch (e) { st.textContent = e.message; } });
      setTimeout(() => f.p.focus(), 50);
    });
  }
  function loginUI() {
    return new Promise(done => {
      const w = overlay(card('<label>Email<br><input name="e" type="email" autocomplete="username" required style="width:100%;padding:8px;box-sizing:border-box"></label>' + pwField('p', 'Password', 'current-password') + `<button style="padding:10px;font-weight:600">Sign in</button><a id="gSignIn" href="/api/google" hidden style="display:block;text-align:center;padding:10px;border-radius:6px;background:#fff;color:#222;font-weight:600;text-decoration:none">Sign in with Google</a><button type="button" id="forgot" style="${linkBtn}">Forgot password?</button><p id="forgotMsg" hidden style="margin:0;color:#bbb;font-size:13px">Ask an admin for a reset link (Server admin › People › Reset link). If your email is a Gmail or Google account, you can also use Sign in with Google.</p>`));
      w.style.background = '#16141c';
      const f = w.querySelector('form'), st = w.querySelector('[role=status]');
      const qs = new URLSearchParams(location.search).get('signin'); if (qs) { st.textContent = qs; history.replaceState(null, '', location.pathname + location.hash); }
      post('/api/auth', { action: 'config' }).then(c => { if (c.google) w.querySelector('#gSignIn').hidden = false; }).catch(() => {});
      w.querySelector('#forgot').onclick = () => { w.querySelector('#forgotMsg').hidden = false; };
      f.addEventListener('submit', async ev => { ev.preventDefault(); st.textContent = ''; try { const r = await post('/api/auth', { action: 'login', email: f.e.value, password: f.p.value }); signedIn(w, r.user, done); } catch (e) { st.textContent = e.message; } });
      setTimeout(() => f.e.focus(), 50);
    });
  }
  window.marzChangePassword = () => {
    const hasPw = me?.hasPw !== false;
    const w = overlay(card('<p style="margin:0;color:#bbb">' + (hasPw ? 'Change your password.' : 'You sign in with Google. You can also set a password.') + '</p>' + (hasPw ? pwField('c', 'Current password', 'current-password') : '') + pwField('p', 'New password (10+)', 'new-password') + pwField('p2', 'Type it again', 'new-password') + `<div style="display:flex;gap:8px"><button style="padding:10px;font-weight:600;flex:1">Save</button><button type="button" data-x style="padding:10px">Cancel</button></div>`));
    const f = w.querySelector('form'), st = w.querySelector('[role=status]');
    w.querySelector('[data-x]').onclick = () => w.remove();
    f.addEventListener('submit', async ev => { ev.preventDefault(); st.textContent = ''; if (f.p.value !== f.p2.value) { st.textContent = 'The two passwords do not match.'; return; } try { await post('/api/auth', { action: 'changepw', current: f.c?.value || '', password: f.p.value }); if (me) me.hasPw = true; st.style.color = '#7ee2a8'; st.textContent = 'Password saved.'; setTimeout(() => w.remove(), 1200); } catch (e) { st.style.color = '#f88'; st.textContent = e.message; } });
  };
  const resetToken = new URLSearchParams(location.search).get('reset');
  const ready = (async () => {
    if (resetToken) { await resetUI(resetToken); return me; }
    try { me = (await post('/api/auth', { action: 'me' })).user; } catch {}
    if (!me) await loginUI(); return me;
  })();

  /* ---- db ---- */
  const subs = new Set();
  const poll = () => { for (const s of subs) s.run(); };
  setInterval(() => { if (!document.hidden) poll(); }, 6000);
  const snapDoc = (id, d) => ({ id, exists: !!d, data: () => (d ? { ...d } : undefined) });
  function docRef(path, id) {
    const call = (op, data) => post('/api/db', { op, path, id, data });
    const touch = () => setTimeout(() => { for (const s of subs) if (s.path === path) s.run(); }, 150);
    return {
      id, path,
      async get() { const r = await call('get'); return snapDoc(id, r.doc); },
      async set(data) { await call('set', JSON.parse(JSON.stringify(data))); touch(); },
      async update(data) { await call('update', JSON.parse(JSON.stringify(data))); touch(); },
      async delete() { await call('delete'); touch(); },
      onSnapshot(cb, err) { let last = ''; const s = { path, run: async () => { try { const r = await call('get'); const k = JSON.stringify(r.doc); if (k !== last) { last = k; cb(snapDoc(id, r.doc)); } } catch (e) { err && err(e); } } }; subs.add(s); s.run(); return () => subs.delete(s); },
      toString() { return path + '/' + id; }
    };
  }
  function query(path, q) {
    const run = () => post('/api/db', { op: 'list', path, query: q });
    const snap = docs => ({ docs: docs.map(d => { const { id, ...rest } = d; return snapDoc(id, rest); }), size: docs.length, empty: !docs.length, forEach(f) { this.docs.forEach(f); } });
    return {
      where(f, op, v) { return query(path, { ...q, where: [...(q.where || []), [f, op, v]] }); },
      orderBy(f, dir = 'asc') { return query(path, { ...q, orderBy: [f, dir] }); },
      limit(n) { return query(path, { ...q, limit: n }); },
      async get() { const r = await run(); return snap(r.docs); },
      onSnapshot(cb, err) { let last = ''; const s = { path, run: async () => { try { const r = await run(); const k = JSON.stringify(r.docs); if (k !== last) { last = k; cb(snap(r.docs)); } } catch (e) { err && err(e); } } }; subs.add(s); s.run(); return () => subs.delete(s); },
      doc(id) { return docRef(path, id ?? ('d' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7))); }
    };
  }
  const db = { collection: path => query(path, {}) };

  /* ---- Claude ---- */
  const toB64 = blob => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = no; fr.readAsDataURL(blob); });
  async function buildMessages(input, opts) {
    let msgs = typeof input === 'string' ? [{ role: 'user', content: input }] : (Array.isArray(input) ? input.map(m => ({ role: m.role, content: m.content })) : [{ role: 'user', content: String(input) }]);
    msgs = msgs.map(m => ({ role: m.role, content: typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content }));
    if (opts?.images?.length) { const last = msgs[msgs.length - 1]; for (const im of opts.images.slice(0, 8)) { const blob = im instanceof Blob ? im : null; if (!blob) continue; last.content.unshift({ type: 'image', source: { type: 'base64', media_type: blob.type || 'image/jpeg', data: await toB64(blob) } }); } }
    return msgs;
  }
  const tierOf = o => o?.modelTier === 'quick' ? 'quick' : o?.modelTier === 'deep' ? 'deep' : 'default';
  async function sample(input, opts = {}) {
    await ready;
    const msgs = await buildMessages(input, opts); const tools = opts.tools || []; let text = '';
    for (let turn = 0; turn < 8; turn++) {
      const r = await post('/api/claude', { messages: msgs, tier: tierOf(opts), tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema || t.input_schema })) });
      text = (r.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      if (opts.onText) try { opts.onText({ text }); } catch {}
      const uses = (r.content || []).filter(c => c.type === 'tool_use');
      if (r.stop_reason !== 'tool_use' || !uses.length) break;
      msgs.push({ role: 'assistant', content: r.content });
      const results = [];
      for (const u of uses) { const t = tools.find(x => x.name === u.name); let out, isErr = false; try { out = t ? await t.execute(u.input || {}) : 'Unknown tool'; } catch (e) { out = String(e?.message || e); isErr = true; } results.push({ type: 'tool_result', tool_use_id: u.id, content: typeof out === 'string' ? out : JSON.stringify(out ?? null).slice(0, 100000), is_error: isErr }); }
      msgs.push({ role: 'user', content: results });
    }
    return { text };
  }
  sample.json = async (ask, opts = {}) => { const r = await sample(String(ask) + '\n\nReturn only valid JSON, no other text.', opts); const m = String(r.text).match(/[\[{][\s\S]*[\]}]/); if (!m) throw new Error('Claude did not return JSON'); return JSON.parse(m[0]); };
  sample.limits = async () => ({ images: true });

  /* ---- connectors (server-side API adapters) ---- */
  const mcp = { async callTool(server, tool, input) { await ready; const r = await post('/api/mcp', { server, tool, input }); return { payload: r.payload ?? r }; } };

  /* ---- user ---- */
  const user = {
    async isOwner() { await ready; return me?.role === 'Admin'; },
    async me() { await ready; return { email: me?.email || '', name: me?.name || '' }; },
    async id() { await ready; return me?.uid || ''; },
    async profiles(ids) { const out = {}; for (const i of ids || []) if (i === me?.uid) out[i] = { name: me.name || me.email }; return out; }
  };
  const downloads = { async save({ filename, data }) { const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = filename || 'download'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); } };

  const spaces = { db, sample, mcp, user, downloads };
  window.claude = { use: async name => { await ready; return spaces[name] || null; } };
  window.marzSignOut = async () => { try { await post('/api/auth', { action: 'logout' }); } catch {} location.reload(); };

  /* admin link to server settings */
  ready.then(u => {
    if (!u) return;
    const bar = document.createElement('div'); bar.setAttribute('style', 'position:fixed;right:12px;bottom:12px;z-index:9000;display:flex;gap:8px');
    const st = 'color:#fff;padding:8px 12px;border-radius:8px;font:600 13px system-ui;text-decoration:none;border:0;cursor:pointer';
    const fl = document.createElement('a'); fl.href = '/files'; fl.textContent = 'Files'; fl.setAttribute('style', st + ';background:#ff5a36'); bar.appendChild(fl);
    const pw = document.createElement('button'); pw.textContent = 'Password'; pw.setAttribute('style', st + ';background:#3a3548'); pw.onclick = () => window.marzChangePassword(); bar.appendChild(pw);
    if (u.role === 'Admin') { const a = document.createElement('a'); a.href = '/admin'; a.textContent = 'Server admin'; a.setAttribute('style', st + ';background:#6b4fd8'); bar.appendChild(a); }
    document.body.appendChild(bar);
  });
})();
