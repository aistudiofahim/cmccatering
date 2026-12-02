import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getClaimedHash,
  hashPinScrypt,
  isValidPin,
  readJsonBody,
  sendJson,
  setClaimedHash,
  verifyPinScrypt,
  verifyToken,
} from '../_pinAuth';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  if (!verifyToken(req.headers.authorization)) {
    sendJson(res, 401, { error: 'Unauthorized admin session.' });
    return;
  }
  const envPin = (process.env.ADMIN_PIN || '').trim();
  if (envPin.length >= 4) {
    sendJson(res, 409, { error: 'Admin PIN is managed by environment secrets.' });
    return;
  }

  const { currentPin, newPin } = await readJsonBody(req);
  if (!isValidPin(currentPin) || !isValidPin(newPin)) {
    sendJson(res, 400, { error: 'পিন ৪-১২ সংখ্যা/অক্ষরের হতে হবে।' });
    return;
  }

  const claimed = getClaimedHash();
  if (!claimed || !verifyPinScrypt(currentPin, claimed)) {
    sendJson(res, 401, { error: 'বর্তমান অ্যাডমিন পিন সঠিক নয়।' });
    return;
  }

  setClaimedHash(hashPinScrypt(newPin));
  sendJson(res, 200, { ok: true });
}
