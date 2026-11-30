// Claude through MARZ's own API key. Haiku for quick jobs, Sonnet by default, Fable only for admin "deep" work.
import { guard, body, send, getSecret, redis } from '../lib/core.js';

const MODELS = { quick: 'claude-haiku-5-5', default: 'claude-sonnet-5-5', deep: 'claude-fable-5-2' };
const PRICE = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-fable-5-2': [8, 40] }; // USD per million tokens (in, out)

export default guard(async (req, res, s) => {
  const b = await body(req);
  const key = await getSecret('ANTHROPIC_API_KEY'); if (!key) return send(res, 503, { error: 'The Claude API key is not set. An admin adds it in Admin › Providers.', code: 'not_connected' });
  let tier = MODELS[b.tier] ? b.tier : 'default'; if (tier === 'deep' && s.role !== 'Admin') tier = 'default';
  const model = MODELS[tier];
  const msgs = Array.isArray(b.messages) ? b.messages.slice(-60) : [];
  if (!msgs.length) return send(res, 400, { error: 'No messages' });
  const payload = { model, max_tokens: Math.min(Number(b.max_tokens) || 4096, 16000), messages: msgs };
  if (b.system) payload.system = [{ type: 'text', text: String(b.system).slice(0, 200000), cache_control: { type: 'ephemeral' } }];
  if (Array.isArray(b.tools) && b.tools.length) payload.tools = b.tools.slice(0, 60).map(t => ({ name: String(t.name).slice(0, 64), description: String(t.description || '').slice(0, 2000), input_schema: t.input_schema || { type: 'object', properties: {} } }));
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json();
  if (!r.ok) return send(res, r.status === 429 ? 429 : 502, { error: j?.error?.message || 'Claude API error', code: r.status === 429 ? 'rate_limited' : 'api_error' });
  try { const u = j.usage || {}; const p = PRICE[model]; const usd = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1]) / 1e6; const month = new Date().toISOString().slice(0, 7);
    await redis('HINCRBYFLOAT', 'usage:' + month, s.uid + '|' + model, usd.toFixed(6)); } catch {}
  send(res, 200, { content: j.content, stop_reason: j.stop_reason, model, usage: j.usage });
});
