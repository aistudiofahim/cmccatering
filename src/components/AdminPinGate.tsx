import React, { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { User } from 'firebase/auth';

interface AdminPinGateProps {
  firebaseUser: User;
  isAuthorizedAdmin: boolean;
  onUnlocked: (token: string, pinSource: 'env' | 'claimed') => void;
  onCancel: () => void;
}

export function AdminPinGate({
  firebaseUser,
  isAuthorizedAdmin,
  onUnlocked,
  onCancel,
}: AdminPinGateProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [pinSource, setPinSource] = useState<'env' | 'claimed' | 'unclaimed'>('unclaimed');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/admin/pin-status')
      .then((res) => res.json())
      .then((data: { configured?: boolean; source?: 'env' | 'claimed' | 'unclaimed' }) => {
        if (!active) return;
        setConfigured(Boolean(data.configured));
        setPinSource(data.source || 'unclaimed');
      })
      .catch(() => {
        if (!active) return;
        setError('সার্ভারের সাথে সংযোগ যাচাই করা যায়নি।');
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
      const endpoint = configured ? '/api/admin/verify-pin' : '/api/admin/claim-pin';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin, uid: firebaseUser.uid }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'অ্যাডমিন পিন যাচাই ব্যর্থ হয়েছে।');
        return;
      }
      onUnlocked(data.token, pinSource === 'env' ? 'env' : 'claimed');
    } catch {
      setError('সার্ভারের সাথে সংযোগ পাওয়া যায়নি।');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isAuthorizedAdmin) {
    return (
      <div className="max-w-lg mx-auto px-6 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 text-rose-700 mb-3">
            <ShieldAlert className="w-6 h-6 shrink-0" />
            <h2 className="text-xl font-bold text-slate-900">
              অ্যাডমিন অনুমতি প্রয়োজন
            </h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-4">
            এই অ্যাকাউন্টটি ({firebaseUser.email}) এখনো অ্যাডমিন তালিকায় যুক্ত নেই। ক্যাটারিং
            অ্যাডমিন প্যানেলে প্রবেশ করতে অনুগ্রহ করে প্রধান অ্যাডমিনের মাধ্যমে নিচের UID টি অনুমোদন করিয়ে নিন।
          </p>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 mb-6">
            <p className="text-xs text-slate-500 mb-1">আপনার ইউজার আইডি (UID):</p>
            <p className="text-xs font-mono-num text-slate-900 break-all select-all">
              {firebaseUser.uid}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            ইউজার প্যানেলে ফিরে যান
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-6 py-14">
      <div className="bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <p className="text-xs font-medium text-emerald-700 mb-1">
              হোস্টেল ক্যাটারিং ম্যানেজমেন্ট
            </p>
            <h2 className="text-xl font-bold text-slate-900">
              {configured ? 'অ্যাডমিন পিন দিয়ে প্রবেশ করুন' : 'প্রথমবার অ্যাডমিন পিন সেট করুন'}
            </h2>
          </div>
          {configured ? (
            <KeyRound className="w-6 h-6 text-slate-700 shrink-0" />
          ) : (
            <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0" />
          )}
        </div>

        <p className="text-sm text-slate-600 mb-6">
          {configured
            ? 'মেনু আপডেট, অর্ডার সংখ্যা দেখা ও ডেলিভারি কমপ্লিট করতে আলাদা অ্যাডমিন পিন প্রবেশ করুন।'
            : 'এখনো কোনো অ্যাডমিন পিন সেট করা হয়নি। নিরাপদ অ্যাডমিন প্যানেলের জন্য ৪-১২ ডিজিটের একটি আলাদা অ্যাডমিন পিন সেট করুন।'}
        </p>

        {statusLoading ? (
          <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-pin-input" className="block text-sm font-medium text-slate-700 mb-1.5">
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
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
                autoFocus
              />
            </div>

            {!configured && (
              <div>
                <label htmlFor="admin-pin-confirm" className="block text-sm font-medium text-slate-700 mb-1.5">
                  অ্যাডমিন পিন নিশ্চিত করুন
                </label>
                <input
                  id="admin-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  required
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder="পুনরায় অ্যাডমিন পিন লিখুন"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            )}

            {error && (
              <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                {submitting ? 'যাচাই হচ্ছে...' : configured ? 'অ্যাডমিন আনলক' : 'পিন সেট ও প্রবেশ'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
