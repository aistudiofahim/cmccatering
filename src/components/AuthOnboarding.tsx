import React, { useState } from 'react';
import { Lock, LogIn, ShieldCheck, UserCheck, ArrowRight, KeyRound, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { CMC_HOSTEL_BLOCKS, HERO_DINING_IMAGE } from '../constants/cateringData';
import { BLUEPRINT_LIMITS, type UserProfile } from '../types';
import { DishImage } from './DishImage';

interface AuthOnboardingProps {
  firebaseUser: User | null;
  profile: UserProfile | null;
  profileLoading: boolean;
  isAuthorizedAdmin: boolean;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onProfileUnlocked: () => void;
  onOpenAdminGate: () => void;
}

export function AuthOnboarding({
  firebaseUser,
  profile,
  profileLoading,
  isAuthorizedAdmin,
  onGoogleSignIn,
  onSignOut,
  onProfileUnlocked,
  onOpenAdminGate,
}: AuthOnboardingProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  // Registration form state
  const [name, setName] = useState(firebaseUser?.displayName || '');
  const [mobile, setMobile] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [hostelBlock, setHostelBlock] = useState(CMC_HOSTEL_BLOCKS[0]);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Unlock PIN state for returning users
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  const handleGoogleLogin = async () => {
    setAuthError('');
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'সাইন ইন করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setFormError('');

    const cleanName = name.trim().slice(0, BLUEPRINT_LIMITS.MAX_NAME);
    const cleanMobile = mobile.trim().slice(0, BLUEPRINT_LIMITS.MAX_MOBILE);
    const cleanRoom = roomNumber.trim().slice(0, BLUEPRINT_LIMITS.MAX_ROOM);
    const cleanHostel = hostelBlock.trim().slice(0, BLUEPRINT_LIMITS.MAX_HOSTEL);

    if (!cleanName) {
      setFormError('আপনার পূর্ণ নাম লিখুন।');
      return;
    }
    if (!BLUEPRINT_LIMITS.MOBILE_PATTERN.test(cleanMobile)) {
      setFormError('সঠিক মোবাইল নম্বর লিখুন (যেমন: 017XXXXXXXX)।');
      return;
    }
    if (!cleanRoom) {
      setFormError('আপনার হোস্টেল রুম নম্বর লিখুন।');
      return;
    }
    if (!/^[0-9a-zA-Z]{4,12}$/.test(pin)) {
      setFormError('ইউজার পিন অবশ্যই ৪ থেকে ১২ সংখ্যা বা অক্ষরের হতে হবে।');
      return;
    }
    if (pin !== confirmPin) {
      setFormError('দুইটি পিন মিলেনি। অনুগ্রহ করে পুনরায় যাচাই করুন।');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/pin/hash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = (await res.json()) as { pinHash?: string; error?: string };
      if (!res.ok || !data.pinHash) {
        throw new Error(data.error || 'পিন এনক্রিপ্ট করা যায়নি।');
      }

      const userPath = `users/${firebaseUser.uid}`;
      const payload = {
        uid: firebaseUser.uid,
        name: cleanName,
        mobile: cleanMobile,
        roomNumber: cleanRoom,
        hostelBlock: cleanHostel,
        pinHash: data.pinHash,
        email: (firebaseUser.email || '').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(doc(db, 'users', firebaseUser.uid), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, userPath);
      }

      onProfileUnlocked();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'প্রোফাইল তৈরি করা যায়নি।');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyUserPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setUnlockError('');
    if (!/^[0-9a-zA-Z]{4,12}$/.test(unlockPin)) {
      setUnlockError('সঠিক পিন লিখুন (৪-১২ সংখ্যা/অক্ষর)।');
      return;
    }

    setVerifyingPin(true);
    try {
      const res = await fetch('/api/pin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: unlockPin, pinHash: profile.pinHash }),
      });
      const data = (await res.json()) as { valid?: boolean; error?: string };
      if (!res.ok || !data.valid) {
        setUnlockError(data.error || 'ভুল ইউজার পিন! আবার চেষ্টা করুন।');
        return;
      }
      onProfileUnlocked();
    } catch {
      setUnlockError('সার্ভারের সাথে সংযোগ পাওয়া যায়নি।');
    } finally {
      setVerifyingPin(false);
    }
  };

  // 1. Not signed in yet: Editorial split hero
  if (!firebaseUser) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-12 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="lg:col-span-6 p-8 lg:p-12 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium tracking-wide text-emerald-700 mb-3">
                চট্টগ্রাম মেডিকেল কলেজ · হোস্টেল ডাইনিং ও ক্যাটারিং
              </p>
              <h1 className="text-3xl lg:text-4xl font-bold text-slate-900 leading-tight mb-4">
                শিক্ষার্থীদের প্রতিদিনের মিল অর্ডার ও মাসিক হিসাব এখন এক জায়গায়
              </h1>
              <p className="text-base text-slate-600 leading-relaxed mb-8">
                রুম নম্বর ও মোবাইল নম্বর দিয়ে প্রোফাইল খুলুন, দুপুর ও রাতের খাবার সিলেক্ট করুন,
                মাসিক খাবারের বিস্তারিত বিল দেখুন এবং সহজ পেমেন্টের মাধ্যমে হিসাব পরিশোধ করুন।
              </p>

              <div className="space-y-3 mb-8 text-sm text-slate-700">
                <div className="flex items-start gap-3">
                  <UserCheck className="w-4 h-4 text-emerald-700 mt-1 shrink-0" />
                  <span>ব্যক্তিগত ইউজার পিন ও রুমভিত্তিক প্রোফাইল সুরক্ষা</span>
                </div>
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 mt-1 shrink-0" />
                  <span>ক্লাউড ডাটাবেসে প্রতিদিনের অর্ডার, ডেলিভারি ও পেমেন্ট সংরক্ষণ</span>
                </div>
                <div className="flex items-start gap-3">
                  <Lock className="w-4 h-4 text-emerald-700 mt-1 shrink-0" />
                  <span>অ্যাডমিনের জন্য আলাদা পিনসহ মেনু ও ব্যাচ ডেলিভারি নিয়ন্ত্রণ</span>
                </div>
              </div>
            </div>

            <div>
              {authError && (
                <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                  {authError}
                </div>
              )}
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={signingIn}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 py-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                {signingIn ? 'সংযুক্ত হচ্ছে...' : 'Google অ্যাকাউন্ট দিয়ে প্রবেশ করুন'}
              </button>
              <p className="mt-3 text-xs text-slate-500">
                ক্লাউড সিঙ্কের জন্য প্রথমে আপনার Google অ্যাকাউন্ট যাচাই করুন, এরপর নাম, রুম ও পিন সেট করুন।
              </p>
            </div>
          </div>

          <div className="lg:col-span-6 min-h-[320px] lg:min-h-full relative bg-slate-100">
            <DishImage
              src={HERO_DINING_IMAGE}
              alt="চট্টগ্রাম মেডিকেল কলেজ হোস্টেল ডাইনিং খাবার"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent flex items-end p-8">
              <div className="text-white">
                <p className="text-xs text-emerald-300 font-medium mb-1">
                  দুপুরের মিল · রাতের মিল · মাসিক লেজার
                </p>
                <p className="text-lg font-semibold leading-snug">
                  হোমস্টাইল গরম ভাত, মাছ, কালা ভুনা ও স্বাস্থ্যসম্মত ডাইনিং সেবা
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (profileLoading) {
    return (
      <div className="max-w-lg mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-4 animate-pulse">
          <div className="h-6 bg-slate-200 rounded w-2/3" />
          <div className="h-4 bg-slate-100 rounded w-full" />
          <div className="h-10 bg-slate-100 rounded w-full" />
          <div className="h-10 bg-slate-100 rounded w-full" />
        </div>
      </div>
    );
  }

  // 2. Signed in & existing profile -> Verify User PIN to unlock
  if (profile) {
    return (
      <div className="max-w-md mx-auto px-6 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <p className="text-xs text-slate-500">
                রুম {profile.roomNumber} · {profile.mobile}
              </p>
              <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                স্বাগতম, {profile.name}
              </h2>
            </div>
            <KeyRound className="w-6 h-6 text-emerald-700 shrink-0" />
          </div>

          <p className="text-sm text-slate-600 mb-6">
            আপনার ইউজার ড্যাশবোর্ড ও খাবারের হিসাব দেখতে ব্যক্তিগত ইউজার পিন প্রবেশ করুন।
          </p>

          <form onSubmit={handleVerifyUserPin} className="space-y-4">
            <div>
              <label htmlFor="unlock-pin" className="block text-sm font-medium text-slate-700 mb-1.5">
                ইউজার পিন / পাসকোড
              </label>
              <input
                id="unlock-pin"
                type="password"
                inputMode="numeric"
                value={unlockPin}
                onChange={(e) => setUnlockPin(e.target.value)}
                placeholder="আপনার ৪-১২ ডিজিটের পিন লিখুন"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                autoFocus
              />
            </div>

            {unlockError && (
              <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {unlockError}
              </p>
            )}

            <button
              type="submit"
              disabled={verifyingPin}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {verifyingPin ? 'যাচাই হচ্ছে...' : 'প্রোফাইল আনলক করুন'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between gap-3">
            {isAuthorizedAdmin ? (
              <button
                type="button"
                onClick={onOpenAdminGate}
                className="text-sm font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer whitespace-nowrap"
              >
                অ্যাডমিন প্যানেলে যান →
              </button>
            ) : (
              <span className="text-xs text-slate-400 truncate max-w-[180px]">
                {firebaseUser.email}
              </span>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              সাইন আউট
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. Signed in & NO profile yet -> Register Name, Mobile, Room Number, Hostel & User PIN
  return (
    <div className="max-w-xl mx-auto px-6 py-10">
      <div className="bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-medium text-emerald-700 mb-1">
              নতুন শিক্ষার্থী প্রোফাইল
            </p>
            <h2 className="text-2xl font-bold text-slate-900">
              হোস্টেল ক্যাটারিং প্রোফাইল খুলুন
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              নাম, মোবাইল নম্বর, রুম নম্বর এবং আপনার ব্যক্তিগত ইউজার পিন সেট করুন।
            </p>
          </div>
          {isAuthorizedAdmin && (
            <button
              type="button"
              onClick={onOpenAdminGate}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              অ্যাডমিন প্যানেল
            </button>
          )}
        </div>

        <form onSubmit={handleCreateProfile} className="space-y-4">
          <div>
            <label htmlFor="reg-name" className="block text-sm font-medium text-slate-700 mb-1">
              শিক্ষার্থীর নাম
            </label>
            <input
              id="reg-name"
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.MAX_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="যেমন: ডা. তানভীর আহমেদ / রাকিবুল ইসলাম"
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reg-mobile" className="block text-sm font-medium text-slate-700 mb-1">
                মোবাইল নম্বর
              </label>
              <input
                id="reg-mobile"
                type="tel"
                required
                maxLength={BLUEPRINT_LIMITS.MAX_MOBILE}
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="017XXXXXXXX"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label htmlFor="reg-room" className="block text-sm font-medium text-slate-700 mb-1">
                রুম নম্বর
              </label>
              <input
                id="reg-room"
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.MAX_ROOM}
                value={roomNumber}
                onChange={(e) => setRoomNumber(e.target.value)}
                placeholder="যেমন: ৩০৪ বা B-212"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="reg-hostel" className="block text-sm font-medium text-slate-700 mb-1">
              হোস্টেল / হল
            </label>
            <select
              id="reg-hostel"
              value={hostelBlock}
              onChange={(e) => setHostelBlock(e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {CMC_HOSTEL_BLOCKS.map((block) => (
                <option key={block} value={block}>
                  {block}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reg-pin" className="block text-sm font-medium text-slate-700 mb-1">
                ইউজার পিন (৪-১২ ডিজিট)
              </label>
              <input
                id="reg-pin"
                type="password"
                inputMode="numeric"
                required
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="গোপন পিন সেট করুন"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label htmlFor="reg-confirm-pin" className="block text-sm font-medium text-slate-700 mb-1">
                পিন নিশ্চিত করুন
              </label>
              <input
                id="reg-confirm-pin"
                type="password"
                inputMode="numeric"
                required
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                placeholder="পুনরায় পিন লিখুন"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {formError && (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}

          <div className="pt-2 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={onSignOut}
              className="text-sm text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              অন্য অ্যাকাউন্ট ব্যবহার করুন
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'সংরক্ষণ হচ্ছে...' : 'প্রোফাইল সংরক্ষণ ও শুরু করুন'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
