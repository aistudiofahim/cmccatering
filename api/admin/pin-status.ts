import type { IncomingMessage, ServerResponse } from 'node:http';
import { getClaimedHash, sendJson } from '../_pinAuth';

export default function handler(_req: IncomingMessage, res: ServerResponse) {
  const envPin = (process.env.ADMIN_PIN || '').trim();
  if (envPin.length >= 4) {
    sendJson(res, 200, { configured: true, source: 'env' });
    return;
  }
  if (getClaimedHash()) {
    sendJson(res, 200, { configured: true, source: 'claimed' });
    return;
  }
  sendJson(res, 200, { configured: false, source: 'unclaimed' });
}
