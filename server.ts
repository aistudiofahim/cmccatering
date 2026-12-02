import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '1mb' }));

// Ephemeral or env-backed HMAC signing key for short-lived admin session tokens
const TOKEN_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

// In-memory claimed admin PIN hash if ADMIN_PIN env var is not configured
let claimedAdminPinHash: string | null = null;

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinHash(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(pin, salt, 32);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function constantTimeCompare(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function signAdminToken(uid: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000; // 8 hours
  const payload = Buffer.from(JSON.stringify({ uid, role: 'admin', exp: expiresAt })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

function verifyAdminToken(authHeader: string | undefined): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  if (!constantTimeCompare(sig, expectedSig)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number; role?: string };
    return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && /^[0-9a-zA-Z]{4,12}$/.test(pin);
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Check whether admin PIN is configured via env or claimed in-session
app.get('/api/admin/pin-status', (_req, res) => {
  const envPin = (process.env.ADMIN_PIN || '').trim();
  if (envPin.length >= 4) {
    res.json({ configured: true, source: 'env' });
    return;
  }
  if (claimedAdminPinHash) {
    res.json({ configured: true, source: 'claimed' });
    return;
  }
  res.json({ configured: false, source: 'unclaimed' });
});

// One-time first-run claim when ADMIN_PIN is not configured in environment
app.post('/api/admin/claim-pin', (req, res) => {
  const envPin = (process.env.ADMIN_PIN || '').trim();
  if (envPin.length >= 4) {
    res.status(409).json({ error: 'Admin PIN is already configured in environment secrets.' });
    return;
  }
  if (claimedAdminPinHash) {
    res.status(409).json({ error: 'Admin PIN has already been set. Please enter your Admin PIN.' });
    return;
  }

  const { pin, uid } = req.body as { pin?: unknown; uid?: unknown };
  if (!isValidPinFormat(pin)) {
    res.status(400).json({ error: 'পিন অবশ্যই ৪ থেকে ১২ অক্ষর বা সংখ্যার হতে হবে।' });
    return;
  }
  if (typeof uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }

  claimedAdminPinHash = hashPin(pin);
  const session = signAdminToken(uid);
  res.json({ ok: true, ...session });
});

// Verify admin PIN
app.post('/api/admin/verify-pin', (req, res) => {
  const { pin, uid } = req.body as { pin?: unknown; uid?: unknown };
  if (!isValidPinFormat(pin)) {
    res.status(400).json({ error: 'সঠিক ফরম্যাটে পিন লিখুন (৪-১২ সংখ্যা/অক্ষর)।' });
    return;
  }
  if (typeof uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }

  const envPin = (process.env.ADMIN_PIN || '').trim();
  let matched = false;
  if (envPin.length >= 4) {
    matched = constantTimeCompare(pin, envPin);
  } else if (claimedAdminPinHash) {
    matched = verifyPinHash(pin, claimedAdminPinHash);
  } else {
    res.status(412).json({ error: 'অ্যাডমিন পিন এখনো সেট করা হয়নি।' });
    return;
  }

  if (!matched) {
    res.status(401).json({ error: 'ভুল অ্যাডমিন পিন! আবার চেষ্টা করুন।' });
    return;
  }

  const session = signAdminToken(uid);
  res.json({ ok: true, ...session });
});

// Update claimed admin PIN (when not locked by env var)
app.post('/api/admin/change-pin', (req, res) => {
  if (!verifyAdminToken(req.headers.authorization)) {
    res.status(401).json({ error: 'Unauthorized admin session.' });
    return;
  }
  const envPin = (process.env.ADMIN_PIN || '').trim();
  if (envPin.length >= 4) {
    res.status(409).json({ error: 'Admin PIN is managed by environment secrets.' });
    return;
  }

  const { currentPin, newPin } = req.body as { currentPin?: unknown; newPin?: unknown };
  if (!isValidPinFormat(currentPin) || !isValidPinFormat(newPin)) {
    res.status(400).json({ error: 'পিন অবশ্যই ৪ থেকে ১২ অক্ষর বা সংখ্যার হতে হবে।' });
    return;
  }
  if (!claimedAdminPinHash || !verifyPinHash(currentPin, claimedAdminPinHash)) {
    res.status(401).json({ error: 'বর্তমান অ্যাডমিন পিন সঠিক নয়।' });
    return;
  }

  claimedAdminPinHash = hashPin(newPin);
  res.json({ ok: true });
});

// Hash student/user PIN securely with scrypt
app.post('/api/pin/hash', (req, res) => {
  const { pin } = req.body as { pin?: unknown };
  if (!isValidPinFormat(pin)) {
    res.status(400).json({ error: 'ইউজার পিন অবশ্যই ৪ থেকে ১২ সংখ্যা বা অক্ষরের হতে হবে।' });
    return;
  }
  const pinHash = hashPin(pin);
  res.json({ pinHash });
});

// Verify student/user PIN against stored scrypt hash
app.post('/api/pin/verify', (req, res) => {
  const { pin, pinHash } = req.body as { pin?: unknown; pinHash?: unknown };
  if (!isValidPinFormat(pin) || typeof pinHash !== 'string' || pinHash.length < 16 || pinHash.length > 200) {
    res.status(400).json({ valid: false, error: 'ভুল পিন ফরম্যাট।' });
    return;
  }
  const valid = verifyPinHash(pin, pinHash);
  if (!valid) {
    res.status(401).json({ valid: false, error: 'ভুল ইউজার পিন!' });
    return;
  }
  res.json({ valid: true });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CMC Hostel Catering server listening on port ${PORT}`);
  });
}

startServer();
