import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  constantTimeEqualStr,
  getClaimedHash,
  isValidPin,
  readJsonBody,
  sendJson,
  signToken,
  verifyPinScrypt,
} from '../_pinAuth';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  const { pin, uid } = await readJsonBody(req);
  if (!isValidPin(pin)) {
    sendJson(res, 400, { error: 'সঠিক ফরম্যাটে পিন লিখুন (৪-১২ সংখ্যা/অক্ষর)।' });
    return;
  }
  if (typeof uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    sendJson(res, 400, { error: 'Invalid user identifier.' });
    return;
  }

  const envPin = (process.env.ADMIN_PIN || '').trim();
  const claimed = getClaimedHash();
  let matched = false;
  if (envPin.length >= 4) {
    matched = constantTimeEqualStr(pin, envPin);
  } else if (claimed) {
    matched = verifyPinScrypt(pin, claimed);
  } else {
    sendJson(res, 412, { error: 'অ্যাডমিন পিন এখনো সেট করা হয়নি।' });
    return;
  }

  if (!matched) {
    sendJson(res, 401, { error: 'ভুল অ্যাডমিন পিন!' });
    return;
  }

  sendJson(res, 200, { ok: true, ...signToken(uid) });
}
