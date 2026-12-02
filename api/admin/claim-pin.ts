import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getClaimedHash,
  hashPinScrypt,
  isValidPin,
  readJsonBody,
  sendJson,
  setClaimedHash,
  signToken,
} from '../_pinAuth';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  const envPin = (process.env.ADMIN_PIN || '').trim();
  if (envPin.length >= 4 || getClaimedHash()) {
    sendJson(res, 409, { error: 'Admin PIN is already configured.' });
    return;
  }

  const { pin, uid } = await readJsonBody(req);
  if (!isValidPin(pin)) {
    sendJson(res, 400, { error: 'পিন ৪-১২ সংখ্যা/অক্ষরের হতে হবে।' });
    return;
  }
  if (typeof uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    sendJson(res, 400, { error: 'Invalid user identifier.' });
    return;
  }

  setClaimedHash(hashPinScrypt(pin));
  sendJson(res, 200, { ok: true, ...signToken(uid) });
}
