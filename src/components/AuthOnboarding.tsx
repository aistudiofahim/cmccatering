import React, { useState } from 'react';
import { ArrowRight, KeyRound, LogIn, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { CMC_HOSTEL_BLOCKS, HERO_DINING_IMAGE } from '../constants/cateringData';
import { BLUEPRINT_LIMITS, type UserProfile } from '../types';
import { hashUserPin, verifyUserPin } from '../utils/pinCrypto';
import { DishImage } from './DishImage';

interface AuthOnboardingProps {
  firebaseUser: User | null;
  profile: UserProfile | null;
  profileLoading: boolean;
  isAdminRoute: boolean;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onProfileUnlocked: () => void;
}

export function AuthOnboarding({
  firebaseUser,
  profile,
  profileLoading,
  isAdminRoute,
  onGoogleSignIn,
  onSignOut,
  onProfileUnlocked,
}: AuthOnboardingProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [domainErrorHost, setDomainErrorHost] = useState('');

  // Registration state
  const [name, setName] = useState(firebaseUser?.displayName || '');
  const [mobile, setMobile] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [hostelBlock, setHostelBlock] = useState(CMC_HOSTEL_BLOCKS[0]);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Unlock PIN state
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  const handleGoogleLogin = async () => {
    setAuthError('');
    setDomainErrorHost('');
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('auth/unauthorized-domain')) {
        setDomainErrorHost(window.location.hostname);
        setAuthError(
          `ডোমেইনটি (${window.location.hostname}) Firebase Auth-এ অনুমোদিত নয়।`
        );
      } else {
        setAuthError('সাইন ইন করা যায়নি। আবার চেষ্টা করুন।');
      }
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
      setFormError('পূর্ণ নাম লিখুন।');
      return;
    }
    if (!BLUEPRINT_LIMITS.MOBILE_PATTERN.test(cleanMobile)) {
      setFormError('সঠিক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।');
      return;
    }
    if (!cleanRoom) {
      setFormError('রুম নম্বর লিখুন।');
      return;
    }
    if (!/^[0-9a-zA-Z]{4,12}$/.test(pin)) {
      setFormError('পিন ৪-১২ সংখ্যা বা অক্ষরের হতে হবে।');
      return;
    }
    if (pin !== confirmPin) {
      setFormError('দুইটি পিন মিলেনি।');
      return;
    }

    setSubmitting(true);
    try {
      const pinHash = await hashUserPin(pin);
      const userPath = `users/${firebaseUser.uid}`;
      try {
        await setDoc(doc(db, 'users', firebaseUser.uid), {
          uid: firebaseUser.uid,
          name: cleanName,
          mobile: cleanMobile,
          roomNumber: cleanRoom,
          hostelBlock: cleanHostel,
          pinHash,
          email: (firebaseUser.email || '').slice(0, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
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
      setUnlockError('৪-১২ ডিজিটের পিন লিখুন।');
      return;
    }

    setVerifyingPin(true);
    try {
      const ok = await verifyUserPin(unlockPin, profile.pinHash);
      if (!ok) {
        setUnlockError('ভুল পিন! আবার চেষ্টা করুন।');
        return;
      }
      onProfileUnlocked();
    } catch {
      setUnlockError('পিন যাচাই করা যায়নি।');
    } finally {
      setVerifyingPin(false);
    }
  };

  // 1. Not signed in yet — clean, compact mobile-friendly hero
  if (!firebaseUser) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="lg:col-span-6 h-48 sm:h-64 lg:h-auto lg:order-2 relative bg-slate-100">
            <DishImage
              src={HERO_DINING_IMAGE}
              alt="চট্টগ্রাম মেডিকেল কলেজ হোস্টেল খাবার"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-slate-950/15 to-transparent flex items-end p-5 sm:p-7">
              <p className="text-sm sm:text-base font-semibold text-white">
                দুপুর ও রাতের মিল · মাসিক হিসাব
              </p>
            </div>
          </div>

          <div className="lg:col-span-6 lg:order-1 p-6 sm:p-10 flex flex-col justify-center">
            <p className="text-xs font-medium text-emerald-700 mb-2">
              {isAdminRoute ? 'অ্যাডমিন সেশন যাচাই' : 'চট্টগ্রাম মেডিকেল কলেজ হোস্টেল'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 leading-tight mb-2.5">
              {isAdminRoute ? 'অ্যাডমিন অ্যাকাউন্টে প্রবেশ করুন' : 'হোস্টেল ক্যাটারিং পোর্টাল'}
            </h1>
            <p className="text-sm text-slate-600 mb-6">
              {isAdminRoute
                ? 'মেনু ও ডেলিভারি নিয়ন্ত্রণের আগে আপনার অনুমোদিত Google অ্যাকাউন্ট যাচাই করুন।'
                : 'মিল অর্ডার, মাসিক খাবারের হিসাব ও বিল পরিশোধ।'}
            </p>

            {authError && (
              <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 space-y-1.5">
                <p className="font-semibold">{authError}</p>
                {domainErrorHost && (
                  <p className="text-xs text-rose-700 leading-relaxed">
                    Firebase Console → Authentication → Settings → Authorized domains-এ{' '}
                    <span className="font-mono-num font-semibold underline">{domainErrorHost}</span> যোগ করুন।
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={signingIn}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              {signingIn ? 'প্রবেশ হচ্ছে...' : 'Google দিয়ে প্রবেশ করুন'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (profileLoading) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3 animate-pulse">
          <div className="h-5 bg-slate-200 rounded w-1/2" />
          <div className="h-10 bg-slate-100 rounded w-full" />
          <div className="h-10 bg-slate-100 rounded w-full" />
        </div>
      </div>
    );
  }

  // 2. Returning student: concise PIN unlock
  if (profile) {
    return (
      <div className="max-w-md mx-auto px-4 py-10 sm:py-14">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <p className="text-xs text-slate-500 font-mono-num">
                রুম {profile.roomNumber} · {profile.mobile}
              </p>
              <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                {profile.name}
              </h2>
            </div>
            <KeyRound className="w-5 h-5 text-emerald-700 shrink-0" />
          </div>

          <form onSubmit={handleVerifyUserPin} className="space-y-4">
            <div>
              <label htmlFor="unlock-pin" className="block text-xs font-medium text-slate-600 mb-1.5">
                ইউজার পিন
              </label>
              <input
                id="unlock-pin"
                type="password"
                inputMode="numeric"
                value={unlockPin}
                onChange={(e) => setUnlockPin(e.target.value)}
                placeholder="পিন লিখুন"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
                autoFocus
              />
            </div>

            {unlockError && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {unlockError}
              </p>
            )}

            <button
              type="submit"
              disabled={verifyingPin}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
            >
              {verifyingPin ? 'যাচাই হচ্ছে...' : 'প্রবেশ করুন'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span className="truncate max-w-[180px]">{firebaseUser.email}</span>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              সাইন আউট
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. New student: compact registration
  return (
    <div className="max-w-lg mx-auto px-4 py-8 sm:py-10">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7">
        <div className="mb-5">
          <h2 className="text-xl font-bold text-slate-900">প্রোফাইল খুলুন</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            নাম, মোবাইল, রুম নম্বর ও ব্যক্তিগত পিন সেট করুন
          </p>
        </div>

        <form onSubmit={handleCreateProfile} className="space-y-3.5">
          <div>
            <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700 mb-1">
              নাম
            </label>
            <input
              id="reg-name"
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.MAX_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="আপনার নাম"
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="reg-mobile" className="block text-xs font-medium text-slate-700 mb-1">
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
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label htmlFor="reg-room" className="block text-xs font-medium text-slate-700 mb-1">
                রুম নম্বর
              </label>
              <input
                id="reg-room"
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.MAX_ROOM}
                value={roomNumber}
                onChange={(e) => setRoomNumber(e.target.value)}
                placeholder="৩০৪"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="reg-hostel" className="block text-xs font-medium text-slate-700 mb-1">
              হোস্টেল
            </label>
            <select
              id="reg-hostel"
              value={hostelBlock}
              onChange={(e) => setHostelBlock(e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {CMC_HOSTEL_BLOCKS.map((block) => (
                <option key={block} value={block}>
                  {block}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="reg-pin" className="block text-xs font-medium text-slate-700 mb-1">
                ইউজার পিন
              </label>
              <input
                id="reg-pin"
                type="password"
                inputMode="numeric"
                required
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="৪-১২ ডিজিট"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label htmlFor="reg-confirm-pin" className="block text-xs font-medium text-slate-700 mb-1">
                পিন নিশ্চিত
              </label>
              <input
                id="reg-confirm-pin"
                type="password"
                inputMode="numeric"
                required
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                placeholder="আবার লিখুন"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {formError && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}

          <div className="pt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onSignOut}
              className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              সাইন আউট
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
            >
              {submitting ? 'সংরক্ষণ হচ্ছে...' : 'প্রোফাইল খুলুন'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
