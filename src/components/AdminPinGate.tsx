import React, { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { hashUserPin, verifyUserPin } from '../utils/pinCrypto';

export type AdminPinSource = 'env' | 'firestore';

interface AdminPinGateProps {
  firebaseUser: User;
  isAuthorizedAdmin: boolean;
  onUnlocked: (token: string, pinSource: AdminPinSource) => void;
  onCancel: () => void;
}

export function AdminPinGate({
  firebaseUser,
  isAuthorizedAdmin,
  onUnlocked,
  onCancel,
}: AdminPinGateProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [pinSource, setPinSource] = useState<AdminPinSource>('firestore');
  const [storedPinHash, setStoredPinHash] = useState<string | null>(null);

  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isAuthorizedAdmin) {
      setStatusLoading(false);
      return;
    }

    let active = true;
    async function loadPinConfig() {
      // 1. Check optional Express server env PIN (AI Studio runtime)
      try {
        const res = await fetch('/api/admin/pin-status');
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as { configured?: boolean; source?: string };
          if (data.configured && data.source === 'env') {
            if (!active) return;
            setPinSource('env');
            setConfigured(true);
            setStatusLoading(false);
            return;
          }
        }
      } catch {
        // Static deployment (Vercel): fall through to Firestore admin_config
      }

      // 2. Load persistent hashed Admin PIN from Firestore (works on Vercel & Cloud Run)
      try {
        const snap = await getDoc(doc(db, 'admin_config', 'security'));
        if (!active) return;
        setPinSource('firestore');
        if (snap.exists() && typeof snap.data().pinHash === 'string') {
          setStoredPinHash(snap.data().pinHash as string);
          setConfigured(true);
        } else {
          setStoredPinHash(null);
          setConfigured(false);
        }
      } catch (err) {
        if (!active) return;
        setError('অ্যাডমিন কনফিগারেশন লোড করা যায়নি।');
        console.error(err);
      } finally {
        if (active) setStatusLoading(false);
      }
    }

    loadPinConfig();
    return () => {
      active = false;
    };
  }, [isAuthorizedAdmin]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!/^[0-9a-zA-Z]{4,12}$/.test(pin)) {
      setError('অ্যাডমিন পিন অবশ্যই ৪ থেকে ১২ অক্ষর বা সংখ্যার হতে হবে।');
      return;
    }

    if (!configured && pin !== confirmPin) {
      setError('দুইটি অ্যাডমিন পিন মিলেনি।');
      return;
    }

    setSubmitting(true);
    try {
      if (pinSource === 'env') {
        const res = await fetch('/api/admin/verify-pin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin, uid: firebaseUser.uid }),
        });
        const data = (await res.json()) as { token?: string; error?: string };
        if (!res.ok || !data.token) {
          setError(data.error || 'ভুল অ্যাডমিন পিন!');
          return;
        }
        onUnlocked(data.token, 'env');
        return;
      }

      // Firestore-backed PBKDF2 PIN flow
      if (!configured || !storedPinHash) {
        const pinHash = await hashUserPin(pin);
        try {
          await setDoc(doc(db, 'admin_config', 'security'), {
            pinHash,
            updatedBy: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'admin_config/security');
        }
        onUnlocked('firestore-admin-session', 'firestore');
        return;
      }

      const valid = await verifyUserPin(pin, storedPinHash);
      if (!valid) {
        setError('ভুল অ্যাডমিন পিন! আবার চেষ্টা করুন।');
        return;
      }
      onUnlocked('firestore-admin-session', 'firestore');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'অ্যাডমিন পিন যাচাই করা যায়নি।');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isAuthorizedAdmin) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
          <div className="flex items-center gap-3 text-rose-700 mb-3">
            <ShieldAlert className="w-6 h-6 shrink-0" />
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              অ্যাডমিন অনুমতি প্রয়োজন
            </h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-4">
            এই অ্যাকাউন্টটি ({firebaseUser.email}) এখনো অ্যাডমিন তালিকায় যুক্ত নেই।
          </p>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-5">
            <p className="text-xs text-slate-500 mb-1">UID:</p>
            <p className="text-xs font-mono-num text-slate-900 break-all select-all">
              {firebaseUser.uid}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-xl hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            ইউজার প্যানেলে ফিরে যান
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <p className="text-xs font-medium text-emerald-700 mb-1">অ্যাডমিন যাচাই</p>
            <h2 className="text-xl font-bold text-slate-900">
              {configured ? 'অ্যাডমিন পিন দিন' : 'নতুন অ্যাডমিন পিন সেট করুন'}
            </h2>
          </div>
          {configured ? (
            <KeyRound className="w-5 h-5 text-slate-700 shrink-0" />
          ) : (
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
          )}
        </div>

        <p className="text-xs sm:text-sm text-slate-600 mb-5">
          {configured
            ? 'অ্যাডমিন প্যানেল আনলক করতে পিন প্রবেশ করুন।'
            : 'প্রথমবারের মতো আপনার ৪-১২ ডিজিটের অ্যাডমিন পিন সেট করুন।'}
        </p>

        {statusLoading ? (
          <div className="h-24 bg-slate-100 rounded-xl animate-pulse" />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-pin-input" className="block text-xs font-medium text-slate-700 mb-1.5">
                {configured ? 'অ্যাডমিন পিন' : 'নতুন অ্যাডমিন পিন'}
              </label>
              <input
                id="admin-pin-input"
                type="password"
                inputMode="numeric"
                required
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="৪-১২ সংখ্যা বা অক্ষর"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
                autoFocus
              />
            </div>

            {!configured && (
              <div>
                <label htmlFor="admin-pin-confirm" className="block text-xs font-medium text-slate-700 mb-1.5">
                  পিন নিশ্চিত করুন
                </label>
                <input
                  id="admin-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  required
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder="আবার লিখুন"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            )}

            {error && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-xl hover:bg-slate-50 cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                {submitting ? 'যাচাই...' : configured ? 'আনলক' : 'পিন সেট করুন'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
