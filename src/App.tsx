/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  PRIMARY_ADMIN_EMAIL,
} from './firebase';
import type {
  AdminMember,
  BillPayment,
  MealOrder,
  MenuItem,
  UserProfile,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthOnboarding } from './components/AuthOnboarding';
import { StudentPortal, type StudentTab } from './components/StudentPortal';
import { AdminPinGate } from './components/AdminPinGate';
import { AdminPortal, type AdminTab } from './components/AdminPortal';

type PortalMode = 'student' | 'admin_gate' | 'admin';

function CateringApp() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileUnlocked, setProfileUnlocked] = useState(false);

  const [isAdminMember, setIsAdminMember] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminPinSource, setAdminPinSource] = useState<'env' | 'claimed'>('claimed');

  const [mode, setMode] = useState<PortalMode>('student');
  const [studentTab, setStudentTab] = useState<StudentTab>('menu');
  const [adminTab, setAdminTab] = useState<AdminTab>('orders');

  // Firestore Collections
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [myOrders, setMyOrders] = useState<MealOrder[]>([]);
  const [myPayments, setMyPayments] = useState<BillPayment[]>([]);

  // Admin Collections
  const [allOrders, setAllOrders] = useState<MealOrder[]>([]);
  const [allStudents, setAllStudents] = useState<UserProfile[]>([]);
  const [allPayments, setAllPayments] = useState<BillPayment[]>([]);
  const [adminMembers, setAdminMembers] = useState<AdminMember[]>([]);

  const isAuthorizedAdmin =
    Boolean(
      firebaseUser &&
        firebaseUser.emailVerified &&
        (firebaseUser.email === PRIMARY_ADMIN_EMAIL || isAdminMember)
    );

  // 1. Firebase Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setProfileUnlocked(false);
        setIsAdminMember(false);
        setAdminToken(null);
        setMode('student');
        setMenus([]);
        setMyOrders([]);
        setMyPayments([]);
        setAllOrders([]);
        setAllStudents([]);
        setAllPayments([]);
        setAdminMembers([]);
      }
    });
    return () => unsub();
  }, []);

  // 2. Load current user profile + admin membership check
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    setProfileLoading(true);

    const userDocRef = doc(db, 'users', firebaseUser.uid);
    const unsubProfile = onSnapshot(
      userDocRef,
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        } else {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (err) => {
        setProfileLoading(false);
        handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
      }
    );

    const adminDocRef = doc(db, 'admins', firebaseUser.uid);
    const unsubAdminCheck = onSnapshot(
      adminDocRef,
      (snap) => {
        setIsAdminMember(snap.exists());
      },
      () => {
        setIsAdminMember(false);
      }
    );

    return () => {
      unsubProfile();
      unsubAdminCheck();
    };
  }, [authReady, firebaseUser]);

  // 3. Subscribe to Menus, Student Orders & Payments when signed in
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;

    const menusQuery = query(collection(db, 'menus'), orderBy('createdAt', 'desc'));
    const unsubMenus = onSnapshot(
      menusQuery,
      (snap) => {
        setMenus(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MenuItem, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'menus')
    );

    const ordersQuery = query(
      collection(db, 'orders'),
      where('userId', '==', firebaseUser.uid)
    );
    const unsubMyOrders = onSnapshot(
      ordersQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MealOrder, 'id'>),
        }));
        list.sort((a, b) => {
          const dateDiff = b.orderDate.localeCompare(a.orderDate);
          if (dateDiff !== 0) return dateDiff;
          return (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0);
        });
        setMyOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const paymentsQuery = query(
      collection(db, 'payments'),
      where('userId', '==', firebaseUser.uid)
    );
    const unsubMyPayments = onSnapshot(
      paymentsQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BillPayment, 'id'>),
        }));
        list.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setMyPayments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments')
    );

    return () => {
      unsubMenus();
      unsubMyOrders();
      unsubMyPayments();
    };
  }, [authReady, firebaseUser]);

  // 4. Subscribe to Admin-wide collections only when in unlocked Admin mode
  useEffect(() => {
    if (!authReady || !firebaseUser || !isAuthorizedAdmin || mode !== 'admin' || !adminToken) {
      return;
    }

    const allOrdersQuery = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    const unsubAllOrders = onSnapshot(
      allOrdersQuery,
      (snap) => {
        setAllOrders(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MealOrder, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const allUsersQuery = query(collection(db, 'users'));
    const unsubUsers = onSnapshot(
      allUsersQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as UserProfile);
        list.sort((a, b) => a.roomNumber.localeCompare(b.roomNumber));
        setAllStudents(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const allPaymentsQuery = query(collection(db, 'payments'), orderBy('createdAt', 'desc'));
    const unsubAllPayments = onSnapshot(
      allPaymentsQuery,
      (snap) => {
        setAllPayments(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BillPayment, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments')
    );

    const adminsQuery = query(collection(db, 'admins'));
    const unsubAdmins = onSnapshot(
      adminsQuery,
      (snap) => {
        setAdminMembers(snap.docs.map((d) => d.data() as AdminMember));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins')
    );

    return () => {
      unsubAllOrders();
      unsubUsers();
      unsubAllPayments();
      unsubAdmins();
    };
  }, [authReady, firebaseUser, isAuthorizedAdmin, mode, adminToken]);

  const handleGoogleSignIn = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleOpenAdminSwitch = () => {
    if (!firebaseUser) {
      handleGoogleSignIn();
      return;
    }
    if (adminToken && isAuthorizedAdmin) {
      setMode('admin');
    } else {
      setMode('admin_gate');
    }
  };

  const inStudentPortal = Boolean(firebaseUser && profile && profileUnlocked && mode === 'student');
  const inAdminPortal = Boolean(firebaseUser && isAuthorizedAdmin && adminToken && mode === 'admin');

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAF9] text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Wordmark */}
          <button
            type="button"
            onClick={() => setMode('student')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            CMC Hostel Catering
          </button>

          {/* Zone 2: 4 Single-line Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            {inAdminPortal ? (
              <>
                <button
                  type="button"
                  onClick={() => setAdminTab('orders')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    adminTab === 'orders' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  অর্ডার ও ডেলিভারি
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('menus')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    adminTab === 'menus' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  মেনু ব্যবস্থাপনা
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('students')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    adminTab === 'students' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  শিক্ষার্থী ও বিল
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('settings')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    adminTab === 'settings' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  সেটিংস
                </button>
              </>
            ) : inStudentPortal ? (
              <>
                <button
                  type="button"
                  onClick={() => setStudentTab('menu')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    studentTab === 'menu' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  আজকের মেনু
                </button>
                <button
                  type="button"
                  onClick={() => setStudentTab('dashboard')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    studentTab === 'dashboard' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  মাসিক হিসাব
                </button>
                <button
                  type="button"
                  onClick={() => setStudentTab('history')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    studentTab === 'history' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  অর্ডার ইতিহাস
                </button>
                <button
                  type="button"
                  onClick={() => setStudentTab('profile')}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    studentTab === 'profile' ? 'text-emerald-700 font-semibold' : 'hover:text-slate-900'
                  }`}
                >
                  প্রোফাইল
                </button>
              </>
            ) : (
              <>
                <span className="text-slate-500 whitespace-nowrap shrink-0">দুপুর ও রাতের মিল</span>
                <span className="text-slate-500 whitespace-nowrap shrink-0">মাসিক হিসাব</span>
                <span className="text-slate-500 whitespace-nowrap shrink-0">ডেলিভারি ট্র্যাকিং</span>
                <span className="text-slate-500 whitespace-nowrap shrink-0">বিল পরিশোধ</span>
              </>
            )}
          </nav>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="shrink-0">
            {mode === 'admin' || mode === 'admin_gate' ? (
              <button
                type="button"
                onClick={() => setMode('student')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                ইউজার প্যানেল
              </button>
            ) : (
              <button
                type="button"
                onClick={handleOpenAdminSwitch}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                অ্যাডমিন প্যানেল
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {!authReady ? (
          <div className="max-w-5xl mx-auto px-6 py-16">
            <div className="h-64 bg-white border border-slate-200 rounded-2xl animate-pulse" />
          </div>
        ) : mode === 'admin_gate' && firebaseUser ? (
          <AdminPinGate
            firebaseUser={firebaseUser}
            isAuthorizedAdmin={isAuthorizedAdmin}
            onUnlocked={(token, src) => {
              setAdminToken(token);
              setAdminPinSource(src);
              setMode('admin');
            }}
            onCancel={() => setMode('student')}
          />
        ) : inAdminPortal && firebaseUser && adminToken ? (
          <AdminPortal
            activeTab={adminTab}
            onTabChange={setAdminTab}
            firebaseUser={firebaseUser}
            adminToken={adminToken}
            adminPinSource={adminPinSource}
            menus={menus}
            orders={allOrders}
            students={allStudents}
            payments={allPayments}
            adminMembers={adminMembers}
            onLockAdmin={() => {
              setAdminToken(null);
              setMode('admin_gate');
            }}
          />
        ) : inStudentPortal && profile ? (
          <StudentPortal
            activeTab={studentTab}
            onTabChange={setStudentTab}
            profile={profile}
            menus={menus}
            orders={myOrders}
            payments={myPayments}
            onLockProfile={() => setProfileUnlocked(false)}
            onSignOut={handleSignOut}
          />
        ) : (
          <AuthOnboarding
            firebaseUser={firebaseUser}
            profile={profile}
            profileLoading={profileLoading}
            isAuthorizedAdmin={isAuthorizedAdmin}
            onGoogleSignIn={handleGoogleSignIn}
            onSignOut={handleSignOut}
            onProfileUnlocked={() => setProfileUnlocked(true)}
            onOpenAdminGate={handleOpenAdminSwitch}
          />
        )}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>চট্টগ্রাম মেডিকেল কলেজ হোস্টেল ক্যাটারিং ম্যানেজমেন্ট</span>
          <span>দুপুরের খাবার · রাতের খাবার · মাসিক বিল ও ডেলিভারি</span>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CateringApp />
    </ErrorBoundary>
  );
}
