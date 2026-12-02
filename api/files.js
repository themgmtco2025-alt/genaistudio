// Large files: uploads go from the browser straight to Google Cloud; this records them and hands out private links.
import crypto from 'node:crypto';
import { guard, body, send, docGet, docSet, docDel, colAll, getSecret } from '../lib/core.js';
import { startUpload, stat, remove, signedUrl } from '../lib/gcs.js';

const COL = 'files';
const MAX = 5 * 1024 ** 4; // Google Cloud's per-file limit is 5 TB
const SLACK_DIRECT_MAX = 50 * 1024 ** 2; // bigger files are shared to Slack as a link
const slug = s => String(s || '').trim().replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').slice(0, 60);
const origin = req => 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
const pub = f => ({ id: f.id, name: f.name, size: f.size, type: f.type, project: f.project, shot: f.shot, note: f.note || '', by: f.byName || f.byEmail, byUid: f.byUid, ts: f.ts, status: f.status });

async function slack(method, payload, form) {
  const t = await getSecret('SLACK_BOT_TOKEN'); if (!t) throw Object.assign(new Error('Slack is not connected. An admin adds the Slack bot token in Server admin › Providers.'), { status: 400 });
  const r = await fetch('https://slack.com/api/' + method, form
    ? { method: 'POST', headers: { Authorization: 'Bearer ' + t }, body: new URLSearchParams(payload) }
    : { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) });
  const j = await r.json(); if (!j.ok) throw Object.assign(new Error('Slack: ' + (j.error === 'not_in_channel' ? 'the bot is not in that channel. In Slack type /invite @MARZ GenAI Studio in the channel.' : j.error)), { status: 400 }); return j;
}

export default guard(async (req, res, s) => {
  const b = await body(req); const act = b.action;
  if (act === 'start') {
    const size = Number(b.size); if (!(size > 0) || size > MAX) return send(res, 400, { error: 'File size is missing or over 5 TB.' });
    const name = String(b.name || 'file').slice(0, 200); const project = slug(b.project) || 'General'; const shot = slug(b.shot);
    const id = 'f' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
    const path = ['uploads', project, shot, id + '_' + (slug(name.replace(/\.[^.]+$/, '')) || 'file') + (name.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] || '')].filter(Boolean).join('/');
    const session = await startUpload(path, size, b.type, origin(req), { uploadedBy: s.email, project, shot });
    await docSet(COL, id, { id, path, name, size, type: b.type || '', project, shot, note: String(b.note || '').slice(0, 500), byUid: s.uid, byEmail: s.email, byName: b.byName || '', ts: Date.now(), status: 'uploading' });
    return send(res, 200, { id, session, chunk: 32 * 1024 * 1024 });
  }
  if (act === 'complete') {
    const f = await docGet(COL, String(b.id)); if (!f || f.byUid !== s.uid) return send(res, 404, { error: 'Upload not found.' });
    const m = await stat(f.path); if (!m || Number(m.size) !== Number(f.size)) return send(res, 409, { error: 'Google Cloud does not have the whole file yet.' });
    f.status = 'ready'; f.ts = Date.now(); await docSet(COL, f.id, f); return send(res, 200, { file: pub(f) });
  }
  if (act === 'list') {
    let L = (await colAll(COL)).filter(f => f.status === 'ready' || (f.status === 'uploading' && f.byUid === s.uid && Date.now() - f.ts < 864e5));
    if (b.project) L = L.filter(f => f.project === slug(b.project));
    L.sort((x, y) => y.ts - x.ts); return send(res, 200, { files: L.slice(0, 1000).map(pub), projects: [...new Set(L.map(f => f.project))].sort() });
  }
  if (act === 'link') {
    const f = await docGet(COL, String(b.id)); if (!f || f.status !== 'ready') return send(res, 404, { error: 'File not found.' });
    return send(res, 200, { url: signedUrl(f.path, { seconds: 3600, download: b.download ? f.name : '' }), file: pub(f) });
  }
  if (act === 'delete') {
    const f = await docGet(COL, String(b.id)); if (!f) return send(res, 404, { error: 'File not found.' });
    if (f.byUid !== s.uid && s.role !== 'Admin') return send(res, 403, { error: 'Only the uploader or an admin can delete this file.' });
    await remove(f.path); await docDel(COL, f.id); return send(res, 200, { ok: true });
  }
  if (act === 'slack_channels') {
    const j = await slack('conversations.list', { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '500' }, true);
    return send(res, 200, { channels: (j.channels || []).map(c => ({ id: c.id, name: c.name, member: !!c.is_member, private: !!c.is_private })).sort((a, b) => a.name.localeCompare(b.name)) });
  }
  if (act === 'slack_share') {
    const f = await docGet(COL, String(b.id)); if (!f || f.status !== 'ready') return send(res, 404, { error: 'File not found.' });
    const channel = String(b.channel || ''); if (!/^[CG][A-Z0-9]{4,}$/.test(channel)) return send(res, 400, { error: 'Pick a Slack channel.' });
    const page = origin(req) + '/files?f=' + f.id; const who = b.byName || s.email; const note = String(b.message || '').slice(0, 2000);
    const mb = (f.size / 1048576).toFixed(f.size < 1048576 * 10 ? 1 : 0);
    const text = `${note ? note + '\n' : ''}*${f.name}* (${mb} MB · ${f.project}${f.shot ? ' / ' + f.shot : ''}) shared by ${who}\n<${page}|Open in GenAI Studio> (sign-in required)`;
    if (b.attach && f.size <= SLACK_DIRECT_MAX) {
      const up = await slack('files.getUploadURLExternal', { filename: f.name, length: String(f.size) }, true);
      const src = await fetch(signedUrl(f.path, { seconds: 600 })); if (!src.ok) throw new Error('Could not read the file from Google Cloud (' + src.status + ').');
      const put = await fetch(up.upload_url, { method: 'POST', body: Buffer.from(await src.arrayBuffer()) }); if (!put.ok) throw new Error('Slack refused the file (' + put.status + ').');
      await slack('files.completeUploadExternal', { files: [{ id: up.file_id, title: f.name }], channel_id: channel, initial_comment: text });
      return send(res, 200, { ok: true, mode: 'file' });
    }
    await slack('chat.postMessage', { channel, text, unfurl_links: false });
    return send(res, 200, { ok: true, mode: 'link', note: b.attach ? 'Over 50 MB, so it was posted as a link.' : '' });
  }
  send(res, 400, { error: 'Unknown action' });
});
