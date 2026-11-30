// Stand-in for claude.ai connectors. Each "server" maps tool calls to that service's own API with MARZ's keys.
// M1 (this prototype): Magnific + Higgsfield report "not connected" until their API adapters are added in M2.
import { guard, body, send, getSecret } from '../lib/core.js';

const PLANNED = { Magnific: 'MAGNIFIC_API_KEY', Higgsfield: 'HIGGSFIELD_API_KEY', Frame: 'FRAMEIO_TOKEN', Slack: 'SLACK_BOT_TOKEN', 'Google Sheets': null, fal: 'FAL_KEY' };

export default guard(async (req, res) => {
  const b = await body(req); const server = String(b.server || '');
  if (!(server in PLANNED)) return send(res, 404, { error: 'Unknown service', code: 'server_not_connected' });
  const k = PLANNED[server] ? await getSecret(PLANNED[server]) : '';
  return send(res, 503, { error: k ? `${server} API adapter is coming in the next milestone (M2). The key is saved.` : `${server} is not connected yet on this server.`, code: 'server_not_connected' });
});
