// Stand-in for claude.ai connectors: the page's tool calls are answered with MARZ's own server connections.
// Built: Frame.io (Adobe sign-in, connected once), Slack (bot token), Google Sheets (service account).
// Not built yet: Magnific, Higgsfield, fal (they report "not connected" with the reason).
import { guard, body, send, getSecret, redis } from '../lib/core.js';
import { fio } from '../lib/frameio.js';
import { token as gtoken, cred as gcred } from '../lib/gcs.js';

const nc = (m) => Object.assign(new Error(m), { status: 503, code: 'server_not_connected' });
const bad = (m) => Object.assign(new Error(m), { status: 400, code: 'error' });

/* ---------- Frame.io ---------- */
const fItem = d => ({ id: d.id, name: d.name, type: d.type, media_type: d.media_type || '', file_size: d.file_size ?? null, created_at: d.created_at, updated_at: d.updated_at, parent_id: d.parent_id, metadata: d.metadata, status: d.status, creator_id: d.creator_id, view_url: d.view_url });
const nextAfter = j => { const n = j?.links?.next; if (!n) return null; try { return new URL(n, 'https://api.frame.io').searchParams.get('after'); } catch { return null; } };
async function frame(tool, a) {
  const acc = String(a.account_id || ''); if (tool !== 'mandatory_init' && !/^[\w-]{8,64}$/.test(acc)) throw bad('account_id is missing.');
  const A = '/v4/accounts/' + encodeURIComponent(acc);
  if (tool === 'mandatory_init') return { ok: true, note: 'Server connection (Frame.io V4).' };
  if (tool === 'read_assets') {
    const r = a.request || {}; const id = encodeURIComponent(r.file_id || r.folder_id || r.version_stack_id || '');
    if (r.action === 'list_folder_children') {
      const q = new URLSearchParams({ page_size: '100' }); if (r.after) q.set('after', r.after); if (r.type) q.set('type', r.type);
      const j = await fio('GET', `${A}/folders/${id}/children?${q}`);
      let items = (j.data || []).map(fItem); if ((r.sort || 'name_asc') === 'name_asc') items.sort((x, y) => String(x.name).localeCompare(String(y.name), undefined, { numeric: true }));
      const next = nextAfter(j); return { items, next_cursor: next, has_more: !!next };
    }
    if (r.action === 'get_folder') { const j = await fio('GET', `${A}/folders/${id}`); return fItem(j.data || {}); }
    if (r.action === 'get_version_stack') { const j = await fio('GET', `${A}/version_stacks/${id}`); return fItem(j.data || {}); }
    if (r.action === 'get_file' || r.action === 'get_file_metadata') {
      const j = await fio('GET', `${A}/files/${id}?include=media_links.original,media_links.high_quality,media_links.efficient,media_links.thumbnail`);
      const d = j.data || {}; const ml = d.media_links || {};
      return { ...fItem(d), download_url: ml.original?.download_url || null, proxy_url: ml.high_quality?.download_url || ml.efficient?.download_url || null, thumbnail_url: ml.thumbnail?.url || ml.thumbnail?.download_url || null };
    }
    throw bad('Unsupported Frame.io read: ' + r.action);
  }
  if (tool === 'read_members') return { items: [] }; // names fall back to file metadata
  if (tool === 'upload_media') {
    if (a.action !== 'url') throw bad('Only URL uploads are supported here.');
    const j = await fio('POST', `${A}/folders/${encodeURIComponent(a.folder_id)}/files/remote_upload`, { data: { name: String(a.name || 'upload'), source_url: String(a.source_url) } });
    return { file_id: j?.data?.id, file: fItem(j?.data || {}) };
  }
  if (tool === 'get_upload_status') {
    const j = await fio('GET', `${A}/files/${encodeURIComponent(a.file_id)}`); const d = j.data || {};
    const st = String(d.status || '').toLowerCase();
    return { file_id: d.id, status: d.status, upload_complete: /upload|transcod|complete|ready/.test(st) && !/fail/.test(st) || Number(d.file_size) > 0, upload_failed: /fail|error/.test(st) };
  }
  throw bad('Unsupported Frame.io tool: ' + tool);
}

/* ---------- Slack ---------- */
async function sapi(method, params, json) {
  const t = await getSecret('SLACK_BOT_TOKEN'); if (!t) throw nc('Slack is not connected. An admin adds the Slack bot token (xoxb-…) in Server admin › Providers.');
  const r = await fetch('https://slack.com/api/' + method, json ? { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(params) } : { method: 'POST', headers: { Authorization: 'Bearer ' + t }, body: new URLSearchParams(params) });
  const j = await r.json();
  if (!j.ok) { const m = { not_in_channel: 'the bot is not in that channel. In Slack type /invite @MARZ GenAI Studio there.', invalid_auth: 'the bot token is not valid. Paste it again in Server admin › Providers.', missing_scope: 'the Slack app is missing a permission (' + (j.needed || '') + '). Add it under OAuth & Permissions, reinstall, and paste the new token.' }[j.error] || j.error; throw Object.assign(new Error('Slack: ' + m), { status: 400, code: j.error === 'invalid_auth' ? 'not_connected' : 'error' }); }
  return j;
}
async function slackName(id) {
  if (!id) return 'Someone'; const k = 'slk:u:' + id; const c = await redis('GET', k); if (c) return c;
  try { const j = await sapi('users.info', { user: id }); const n = j.user?.profile?.real_name || j.user?.real_name || j.user?.name || id; await redis('SET', k, n, 'EX', '604800'); return n; } catch { return id; }
}
async function slack(tool, a, s) {
  if (tool === 'slack_read_channel') {
    const p = { channel: String(a.channel_id), limit: String(Math.min(200, Number(a.limit) || 100)) }; if (a.cursor) p.cursor = a.cursor;
    const j = await sapi('conversations.history', p);
    const ids = [...new Set((j.messages || []).map(m => m.user).filter(Boolean))]; const names = {}; for (const id of ids) names[id] = await slackName(id);
    return { messages: (j.messages || []).map(m => ({ ts: m.ts, text: m.text || '', user: m.user, user_name: m.user ? names[m.user] : (m.username || m.bot_profile?.name || 'Bot') })), next_cursor: j.response_metadata?.next_cursor || null };
  }
  if (tool === 'slack_search_channels') {
    const kw = (Array.isArray(a.keywords) ? a.keywords : String(a.query || '').split(/\s+/)).map(x => String(x).toLowerCase()).filter(Boolean);
    let all = []; let cursor = ''; for (let i = 0; i < 5; i++) { const j = await sapi('conversations.list', { types: a.channel_types || 'public_channel,private_channel', exclude_archived: 'true', limit: '500', ...(cursor ? { cursor } : {}) }); all = all.concat(j.channels || []); cursor = j.response_metadata?.next_cursor; if (!cursor) break; }
    const hits = all.filter(c => !kw.length || kw.every(k => c.name.toLowerCase().includes(k))).slice(0, Math.min(50, Number(a.limit) || 10));
    return { channels: hits.map(c => ({ id: c.id, name: c.name, is_private: !!c.is_private, is_member: !!c.is_member, topic: c.topic?.value || '' })) };
  }
  if (tool === 'slack_send_message') {
    let who = s.email; try { const u = JSON.parse(await redis('HGET', 'users', s.email) || '{}'); who = u.name || s.email; } catch {} const j = await sapi('chat.postMessage', { channel: String(a.channel_id), text: `*${who}:* ${String(a.message || '')}`, unfurl_links: false }, true);
    return { ok: true, ts: j.ts, channel: j.channel };
  }
  throw bad('Unsupported Slack tool: ' + tool);
}

/* ---------- Google Sheets ---------- */
const SHEETS = 'https://www.googleapis.com/auth/spreadsheets';
async function gs(method, url, b) {
  const t = await gtoken(SHEETS);
  const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + url, { method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { let m = j?.error?.message || String(r.status); if (r.status === 403 || r.status === 404) m += `. Share the sheet with ${gcred().client_email} as Editor.`; throw Object.assign(new Error('Google Sheets: ' + m), { status: 400, code: 'error' }); }
  return j;
}
async function sheets(tool, a) {
  const id = encodeURIComponent(String(a.spreadsheetId || '')); if (!id) throw bad('spreadsheetId is missing.');
  if (tool === 'get_values') return gs('GET', `${id}/values/${encodeURIComponent(a.range)}?valueRenderOption=FORMATTED_VALUE`);
  if (tool === 'append_values') return gs('POST', `${id}/values/${encodeURIComponent(a.range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { values: a.values });
  if (tool === 'update_values') return gs('PUT', `${id}/values/${encodeURIComponent(a.range)}?valueInputOption=USER_ENTERED`, { values: a.values });
  if (tool === 'update_spreadsheet') return gs('POST', `${id}:batchUpdate`, { requests: a.requests });
  if (tool === 'get_spreadsheet') return gs('GET', `${id}?fields=spreadsheetId,properties.title,sheets.properties`);
  throw bad('Unsupported Google Sheets tool: ' + tool);
}

const NOT_BUILT = { Magnific: 'MAGNIFIC_API_KEY', Higgsfield: 'HIGGSFIELD_API_KEY', fal: 'FAL_KEY' };
export default guard(async (req, res, s) => {
  const b = await body(req); const server = String(b.server || ''), tool = String(b.tool || ''), a = b.input || {};
  let out;
  if (server === 'Frame') out = await frame(tool, a);
  else if (server === 'Slack') out = await slack(tool, a, s);
  else if (server === 'Google Sheets') out = await sheets(tool, a);
  else if (server in NOT_BUILT) { const k = await getSecret(NOT_BUILT[server]).catch(() => ''); throw nc(k ? `${server}: the key is saved, but the server connection for ${server} is not built yet.` : `${server} is not connected on this site yet.`); }
  else return send(res, 404, { error: 'Unknown service', code: 'server_not_connected' });
  send(res, 200, { payload: out });
});
