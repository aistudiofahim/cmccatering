import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Lock,
  LogOut,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  CMC_HOSTEL_BLOCKS,
  formatDateBn,
  formatDeliveryStatusBn,
  formatMealTypeBn,
  formatMonthLabelBn,
  formatPaymentMethodBn,
  formatPaymentStatusBn,
  getCurrentMonthKey,
  getTodayDateStr,
} from '../constants/cateringData';
import {
  BLUEPRINT_LIMITS,
  type BillPayment,
  type MealOrder,
  type MealType,
  type MenuItem,
  type PaymentMethod,
  type UserProfile,
} from '../types';
import { DishImage } from './DishImage';

export type StudentTab = 'menu' | 'dashboard' | 'history' | 'profile';

interface StudentPortalProps {
  activeTab: StudentTab;
  onTabChange: (tab: StudentTab) => void;
  profile: UserProfile;
  menus: MenuItem[];
  orders: MealOrder[];
  payments: BillPayment[];
  onLockProfile: () => void;
  onSignOut: () => Promise<void>;
}

export function StudentPortal({
  activeTab,
  onTabChange,
  profile,
  menus,
  orders,
  payments,
  onLockProfile,
  onSignOut,
}: StudentPortalProps) {
  const [mealFilter, setMealFilter] = useState<'all' | MealType>('all');
  const [orderDate, setOrderDate] = useState(getTodayDateStr());
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [orderingId, setOrderingId] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Dashboard & Monthly ledger state
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonthKey());
  const [historyFilter, setHistoryFilter] = useState<'all' | 'delivered' | 'pending' | 'unpaid'>('all');
  const [historySearch, setHistorySearch] = useState('');

  // Bill payment modal/form state
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payTargetOrderIds, setPayTargetOrderIds] = useState<string[]>([]);
  const [payMethod, setPayMethod] = useState<Exclude<PaymentMethod, 'none'>>('bkash');
  const [payRef, setPayRef] = useState('');
  const [payUserPin, setPayUserPin] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');

  // Profile edit & PIN change state
  const [editName, setEditName] = useState(profile.name);
  const [editMobile, setEditMobile] = useState(profile.mobile);
  const [editRoom, setEditRoom] = useState(profile.roomNumber);
  const [editHostel, setEditHostel] = useState(profile.hostelBlock);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');

  const [currPin, setCurrPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [pinNotice, setPinNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([getCurrentMonthKey()]);
    orders.forEach((o) => {
      if (o.monthKey) set.add(o.monthKey);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [orders]);

  const monthOrders = useMemo(
    () => orders.filter((o) => o.monthKey === selectedMonth && o.deliveryStatus !== 'cancelled'),
    [orders, selectedMonth]
  );

  const monthlyStats = useMemo(() => {
    let totalMeals = 0;
    let lunchCount = 0;
    let dinnerCount = 0;
    let totalBilled = 0;
    let totalPaid = 0;
    let totalDue = 0;

    monthOrders.forEach((o) => {
      totalMeals += o.quantity;
      if (o.mealType === 'lunch') lunchCount += o.quantity;
      if (o.mealType === 'dinner') dinnerCount += o.quantity;
      totalBilled += o.totalPrice;
      if (o.paymentStatus === 'paid') totalPaid += o.totalPrice;
      else totalDue += o.totalPrice;
    });

    return { totalMeals, lunchCount, dinnerCount, totalBilled, totalPaid, totalDue };
  }, [monthOrders]);

  const allUnpaidOrders = useMemo(
    () => orders.filter((o) => o.deliveryStatus !== 'cancelled' && o.paymentStatus === 'unpaid'),
    [orders]
  );

  const totalOverallDue = useMemo(
    () => allUnpaidOrders.reduce((sum, o) => sum + o.totalPrice, 0),
    [allUnpaidOrders]
  );

  const filteredMenus = useMemo(() => {
    return menus.filter((m) => (mealFilter === 'all' ? true : m.mealType === mealFilter));
  }, [menus, mealFilter]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (historyFilter === 'delivered' && o.deliveryStatus !== 'delivered') return false;
      if (historyFilter === 'pending' && o.deliveryStatus !== 'pending') return false;
      if (historyFilter === 'unpaid' && (o.paymentStatus !== 'unpaid' || o.deliveryStatus === 'cancelled')) return false;
      if (!q) return true;
      return (
        o.menuName.toLowerCase().includes(q) ||
        o.orderDate.includes(q) ||
        formatMealTypeBn(o.mealType).includes(q)
      );
    });
  }, [orders, historyFilter, historySearch]);

  const getQty = (menuId: string) => quantities[menuId] || 1;

  const setQty = (menuId: string, next: number) => {
    const clamped = Math.max(1, Math.min(BLUEPRINT_LIMITS.MAX_QUANTITY, next));
    setQuantities((prev) => ({ ...prev, [menuId]: clamped }));
  };

  const handlePlaceOrder = async (menu: MenuItem) => {
    if (!menu.isActive) return;
    setOrderNotice(null);
    const qty = getQty(menu.id);
    const safeDate = BLUEPRINT_LIMITS.DATE_PATTERN.test(orderDate) ? orderDate : getTodayDateStr();
    const monthKey = safeDate.slice(0, 7);

    setOrderingId(menu.id);
    try {
      const payload = {
        userId: profile.uid,
        userName: profile.name.slice(0, BLUEPRINT_LIMITS.MAX_NAME),
        userMobile: profile.mobile.slice(0, BLUEPRINT_LIMITS.MAX_MOBILE),
        roomNumber: profile.roomNumber.slice(0, BLUEPRINT_LIMITS.MAX_ROOM),
        hostelBlock: profile.hostelBlock.slice(0, BLUEPRINT_LIMITS.MAX_HOSTEL),
        menuId: menu.id,
        menuName: menu.name.slice(0, BLUEPRINT_LIMITS.MAX_MENU_NAME),
        mealType: menu.mealType,
        quantity: qty,
        unitPrice: menu.price,
        totalPrice: menu.price * qty,
        orderDate: safeDate,
        monthKey,
        deliveryStatus: 'pending',
        paymentStatus: 'unpaid',
        paymentMethod: 'none',
        paymentRef: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await addDoc(collection(db, 'orders'), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'orders');
      }

      setQuantities((prev) => ({ ...prev, [menu.id]: 1 }));
      setOrderNotice({
        type: 'ok',
        text: `${menu.name} (${qty}টি) — ${formatDateBn(safeDate)} তারিখের ${formatMealTypeBn(menu.mealType)} হিসেবে অর্ডার সম্পন্ন হয়েছে।`,
      });
    } catch (err) {
      setOrderNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'অর্ডার সম্পন্ন করা যায়নি।',
      });
    } finally {
      setOrderingId(null);
    }
  };

  const handleCancelOrder = async (order: MealOrder) => {
    if (order.deliveryStatus !== 'pending') return;
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        deliveryStatus: 'cancelled',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const openPaymentModal = (targetIds: string[]) => {
    setPayTargetOrderIds(targetIds);
    setPayRef('');
    setPayUserPin('');
    setPayError('');
    setPayModalOpen(true);
  };

  const targetPaymentOrders = useMemo(
    () => orders.filter((o) => payTargetOrderIds.includes(o.id) && o.paymentStatus === 'unpaid'),
    [orders, payTargetOrderIds]
  );

  const targetPaymentAmount = useMemo(
    () => targetPaymentOrders.reduce((sum, o) => sum + o.totalPrice, 0),
    [targetPaymentOrders]
  );

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');

    if (targetPaymentOrders.length === 0) {
      setPayError('পরিশোধযোগ্য কোনো অর্ডার পাওয়া যায়নি।');
      return;
    }
    const cleanRef = payRef.trim().slice(0, BLUEPRINT_LIMITS.MAX_PAYMENT_REF);
    if (!cleanRef) {
      setPayError('ট্রানজেকশন আইডি বা ক্যাশ রসিদ নম্বর লিখুন।');
      return;
    }
    if (!/^[0-9a-zA-Z]{4,12}$/.test(payUserPin)) {
      setPayError('বিল পরিশোধ নিশ্চিত করতে আপনার ইউজার পিন লিখুন।');
      return;
    }

    setPaying(true);
    try {
      // Verify User PIN via server
      const pinRes = await fetch('/api/pin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: payUserPin, pinHash: profile.pinHash }),
      });
      const pinData = (await pinRes.json()) as { valid?: boolean; error?: string };
      if (!pinRes.ok || !pinData.valid) {
        setPayError(pinData.error || 'ভুল ইউজার পিন! আবার চেষ্টা করুন।');
        setPaying(false);
        return;
      }

      const targetSlice = targetPaymentOrders.slice(0, 50);
      const batch = writeBatch(db);
      targetSlice.forEach((order) => {
        batch.update(doc(db, 'orders', order.id), {
          paymentStatus: 'paid',
          paymentMethod: payMethod,
          paymentRef: cleanRef,
          updatedAt: serverTimestamp(),
        });
      });

      const paymentDocRef = doc(collection(db, 'payments'));
      batch.set(paymentDocRef, {
        userId: profile.uid,
        userName: profile.name,
        roomNumber: profile.roomNumber,
        amount: targetSlice.reduce((s, o) => s + o.totalPrice, 0),
        method: payMethod,
        transactionId: cleanRef,
        monthKey: targetSlice[0].monthKey || getCurrentMonthKey(),
        orderIds: targetSlice.map((o) => o.id),
        createdAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'payments');
      }

      setPayModalOpen(false);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'পেমেন্ট সম্পন্ন করা যায়নি।');
    } finally {
      setPaying(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice('');
    const cleanName = editName.trim().slice(0, BLUEPRINT_LIMITS.MAX_NAME);
    const cleanMobile = editMobile.trim().slice(0, BLUEPRINT_LIMITS.MAX_MOBILE);
    const cleanRoom = editRoom.trim().slice(0, BLUEPRINT_LIMITS.MAX_ROOM);

    if (!cleanName || !BLUEPRINT_LIMITS.MOBILE_PATTERN.test(cleanMobile) || !cleanRoom) {
      setProfileNotice('অনুগ্রহ করে নাম, সঠিক মোবাইল নম্বর ও রুম নম্বর দিন।');
      return;
    }

    setSavingProfile(true);
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        name: cleanName,
        mobile: cleanMobile,
        roomNumber: cleanRoom,
        hostelBlock: editHostel,
        updatedAt: serverTimestamp(),
      });
      setProfileNotice('প্রোফাইল তথ্য সফলভাবে আপডেট হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangeUserPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinNotice(null);
    if (!/^[0-9a-zA-Z]{4,12}$/.test(currPin) || !/^[0-9a-zA-Z]{4,12}$/.test(newPin)) {
      setPinNotice({ type: 'err', text: 'পিন অবশ্যই ৪ থেকে ১২ সংখ্যা/অক্ষরের হতে হবে।' });
      return;
    }

    setSavingPin(true);
    try {
      const verifyRes = await fetch('/api/pin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: currPin, pinHash: profile.pinHash }),
      });
      if (!verifyRes.ok) {
        setPinNotice({ type: 'err', text: 'বর্তমান ইউজার পিন সঠিক নয়।' });
        setSavingPin(false);
        return;
      }

      const hashRes = await fetch('/api/pin/hash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: newPin }),
      });
      const hashData = (await hashRes.json()) as { pinHash?: string };
      if (!hashRes.ok || !hashData.pinHash) {
        throw new Error('নতুন পিন সেট করা যায়নি।');
      }

      await updateDoc(doc(db, 'users', profile.uid), {
        pinHash: hashData.pinHash,
        updatedAt: serverTimestamp(),
      });
      setCurrPin('');
      setNewPin('');
      setPinNotice({ type: 'ok', text: 'ইউজার পিন সফলভাবে পরিবর্তন করা হয়েছে।' });
    } catch (err) {
      setPinNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'পিন পরিবর্তন ব্যর্থ হয়েছে।',
      });
    } finally {
      setSavingPin(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">
      {/* Contextual Student Identity Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">
            {profile.hostelBlock} · রুম <span className="font-mono-num font-medium text-slate-700">{profile.roomNumber}</span> · <span className="font-mono-num">{profile.mobile}</span>
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            {profile.name} — শিক্ষার্থী ড্যাশবোর্ড
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {totalOverallDue > 0 && (
            <button
              type="button"
              onClick={() => openPaymentModal(allUnpaidOrders.map((o) => o.id))}
              className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <CreditCard className="w-4 h-4" />
              বকেয়া বিল পরিশোধ (<span className="font-mono-num">৳{totalOverallDue}</span>)
            </button>
          )}
          <button
            type="button"
            onClick={onLockProfile}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Lock className="w-3.5 h-3.5" />
            পিন লক
          </button>
        </div>
      </div>

      {/* Mobile Navigation Tabs */}
      <div className="flex md:hidden items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
        {(
          [
            ['menu', 'আজকের মেনু'],
            ['dashboard', 'মাসিক হিসাব'],
            ['history', 'অর্ডার ইতিহাস'],
            ['profile', 'প্রোফাইল'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onTabChange(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: MENU & ORDERING */}
      {activeTab === 'menu' && (
        <section className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {(
                [
                  ['all', 'সব খাবার'],
                  ['lunch', 'দুপুরের খাবার'],
                  ['dinner', 'রাতের খাবার'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMealFilter(key)}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mealFilter === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <label htmlFor="order-date" className="text-sm font-medium text-slate-700 whitespace-nowrap">
                অর্ডারের তারিখ:
              </label>
              <input
                id="order-date"
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {orderNotice && (
            <div
              className={`p-4 rounded-xl border text-sm flex items-center justify-between gap-4 ${
                orderNotice.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <span>{orderNotice.text}</span>
              <button
                type="button"
                onClick={() => onTabChange('history')}
                className="text-sm font-semibold underline whitespace-nowrap cursor-pointer"
              >
                ইতিহাস দেখুন
              </button>
            </div>
          )}

          {filteredMenus.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <ShoppingBag className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-slate-900 mb-1">
                এই মুহূর্তে কোনো মেনু পাওয়া যায়নি
              </h3>
              <p className="text-sm text-slate-600">
                অ্যাডমিন নতুন মেনু যোগ ও চালু (ON) করলে এখানে অর্ডার করার তালিকা দেখা যাবে।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredMenus.map((menu) => {
                const qty = getQty(menu.id);
                const isOff = !menu.isActive;
                return (
                  <article
                    key={menu.id}
                    className={`bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between transition-opacity ${
                      isOff ? 'opacity-70' : ''
                    }`}
                  >
                    <div>
                      <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden">
                        <DishImage
                          src={menu.imageUrl}
                          alt={menu.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-5">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1.5">
                          <span>
                            {formatMealTypeBn(menu.mealType)} · {menu.dateTag}
                          </span>
                          <span
                            className={`font-semibold ${
                              menu.isActive ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {menu.isActive ? 'অর্ডার চালু' : 'অর্ডার বন্ধ'}
                          </span>
                        </div>
                        <h3 className="text-lg font-bold text-slate-900 leading-snug mb-1.5">
                          {menu.name}
                        </h3>
                        <p className="text-sm text-slate-600 line-clamp-2 leading-relaxed">
                          {menu.description || 'হোস্টেল ডাইনিং এর স্বাস্থ্যসম্মত তাজা খাবার।'}
                        </p>
                      </div>
                    </div>

                    <div className="px-5 pb-5 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-xs text-slate-500 block">মূল্য</span>
                        <span className="text-lg font-bold text-slate-900 font-mono-num">
                          ৳{menu.price * qty}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white">
                          <button
                            type="button"
                            disabled={isOff || qty <= 1}
                            onClick={() => setQty(menu.id, qty - 1)}
                            aria-label="পরিমাণ কমান"
                            className="p-2 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2.5 text-sm font-semibold font-mono-num text-slate-900">
                            {qty}
                          </span>
                          <button
                            type="button"
                            disabled={isOff || qty >= BLUEPRINT_LIMITS.MAX_QUANTITY}
                            onClick={() => setQty(menu.id, qty + 1)}
                            aria-label="পরিমাণ বাড়ান"
                            className="p-2 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={isOff || orderingId === menu.id}
                          onClick={() => handlePlaceOrder(menu)}
                          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {isOff
                            ? 'বন্ধ আছে'
                            : orderingId === menu.id
                            ? 'অর্ডার হচ্ছে...'
                            : 'অর্ডার করুন'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: MONTHLY ACCOUNTING DASHBOARD */}
      {activeTab === 'dashboard' && (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                মাসিক খাবারের হিসাব ও বিলিং ড্যাশবোর্ড
              </h2>
              <p className="text-sm text-slate-600">
                প্রতি মাসের দুপুর ও রাতের মোট মিল, খরচ, পরিশোধ এবং বকেয়ার বিস্তারিত সারসংক্ষেপ।
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label htmlFor="month-select" className="text-sm font-medium text-slate-700">
                মাস নির্বাচন:
              </label>
              <select
                id="month-select"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="px-3.5 py-2 border border-slate-300 rounded-lg bg-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {availableMonths.map((mk) => (
                  <option key={mk} value={mk}>
                    {formatMonthLabelBn(mk)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">মোট মিল ({formatMonthLabelBn(selectedMonth)})</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1">
                {monthlyStats.totalMeals}টি
              </p>
              <p className="text-xs text-slate-600 mt-1.5 font-mono-num">
                দুপুর {monthlyStats.lunchCount} · রাত {monthlyStats.dinnerCount}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">মাসিক মোট বিল</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1">
                ৳{monthlyStats.totalBilled}
              </p>
              <p className="text-xs text-slate-600 mt-1.5">
                বাতিলকৃত অর্ডার বাদে মোট হিসাব
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">মোট পরিশোধিত</p>
              <p className="text-2xl font-bold text-emerald-700 font-mono-num mt-1">
                ৳{monthlyStats.totalPaid}
              </p>
              <p className="text-xs text-slate-600 mt-1.5">
                পরিশোধ নিশ্চিতকৃত বিল
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">মাসিক বকেয়া</p>
                <p className="text-2xl font-bold text-amber-700 font-mono-num mt-1">
                  ৳{monthlyStats.totalDue}
                </p>
              </div>
              {monthlyStats.totalDue > 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    openPaymentModal(
                      monthOrders.filter((o) => o.paymentStatus === 'unpaid').map((o) => o.id)
                    )
                  }
                  className="mt-2 text-xs font-semibold text-emerald-700 hover:text-emerald-800 text-left cursor-pointer"
                >
                  এই মাসের বকেয়া পরিশোধ করুন →
                </button>
              ) : (
                <p className="text-xs text-emerald-700 mt-1.5">এই মাসের কোনো বকেয়া নেই</p>
              )}
            </div>
          </div>

          {/* Monthly Meal Breakdown Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <h3 className="text-base font-bold text-slate-900">
                {formatMonthLabelBn(selectedMonth)} — দৈনিক মিল হিসাব
              </h3>
              <span className="text-xs text-slate-500 font-mono-num">
                মোট এন্ট্রি: {monthOrders.length}
              </span>
            </div>

            {monthOrders.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm text-slate-600 mb-3">
                  {formatMonthLabelBn(selectedMonth)} মাসে এখনো কোনো খাবারের অর্ডার নেই।
                </p>
                <button
                  type="button"
                  onClick={() => onTabChange('menu')}
                  className="px-4 py-2 bg-emerald-700 text-white text-sm font-medium rounded-lg hover:bg-emerald-800 cursor-pointer"
                >
                  আজকের মেনু থেকে অর্ডার করুন
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3 font-semibold">তারিখ</th>
                      <th className="px-5 py-3 font-semibold">মিলের সময়</th>
                      <th className="px-5 py-3 font-semibold">মেনু নাম</th>
                      <th className="px-5 py-3 font-semibold text-right">পরিমাণ</th>
                      <th className="px-5 py-3 font-semibold text-right">মূল্য</th>
                      <th className="px-5 py-3 font-semibold">ডেলিভারি</th>
                      <th className="px-5 py-3 font-semibold">পেমেন্ট</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthOrders.map((order) => (
                      <tr key={order.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-mono-num text-slate-700 whitespace-nowrap">
                          {formatDateBn(order.orderDate)}
                        </td>
                        <td className="px-5 py-3 text-slate-700 whitespace-nowrap">
                          {formatMealTypeBn(order.mealType)}
                        </td>
                        <td className="px-5 py-3 font-medium text-slate-900">
                          {order.menuName}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num text-slate-700">
                          {order.quantity}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num font-semibold text-slate-900">
                          ৳{order.totalPrice}
                        </td>
                        <td className="px-5 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                              order.deliveryStatus === 'delivered'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {order.deliveryStatus === 'delivered' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                            {formatDeliveryStatusBn(order.deliveryStatus)}
                          </span>
                        </td>
                        <td className="px-5 py-3 whitespace-nowrap">
                          {order.paymentStatus === 'paid' ? (
                            <span className="text-xs font-medium text-emerald-700">
                              পরিশোধিত · {formatPaymentMethodBn(order.paymentMethod)}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openPaymentModal([order.id])}
                              className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer"
                            >
                              বকেয়া (পরিশোধ করুন)
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: FULL ORDER HISTORY & PAYMENTS */}
      {activeTab === 'history' && (
        <section className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto">
              {(
                [
                  ['all', 'সকল অর্ডার'],
                  ['delivered', 'ডেলিভারি সম্পন্ন'],
                  ['pending', 'প্রস্তুত হচ্ছে'],
                  ['unpaid', 'বকেয়া বিল'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setHistoryFilter(key)}
                  className={`px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    historyFilter === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="মেনু বা তারিখ খুঁজুন..."
                className="w-full pl-9 pr-3.5 py-2 border border-slate-300 rounded-lg bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">
                আপনার অর্ডার ইতিহাস (রাতের খাবার / দুপুরের খাবার, মেনু, তারিখ ও মূল্য)
              </h2>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-600">
                প্রদর্শনের জন্য কোনো অর্ডার পাওয়া যায়নি।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3 font-semibold">তারিখ</th>
                      <th className="px-5 py-3 font-semibold">মিল</th>
                      <th className="px-5 py-3 font-semibold">মেনু নাম</th>
                      <th className="px-5 py-3 font-semibold text-right">পরিমাণ × দর</th>
                      <th className="px-5 py-3 font-semibold text-right">মোট মূল্য</th>
                      <th className="px-5 py-3 font-semibold">ডেলিভারি স্ট্যাটাস</th>
                      <th className="px-5 py-3 font-semibold">বিল স্ট্যাটাস</th>
                      <th className="px-5 py-3 font-semibold text-right">অ্যাকশন</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredHistory.map((order) => (
                      <tr key={order.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-mono-num text-slate-700 whitespace-nowrap">
                          {formatDateBn(order.orderDate)}
                        </td>
                        <td className="px-5 py-3 text-slate-800 whitespace-nowrap">
                          {formatMealTypeBn(order.mealType)}
                        </td>
                        <td className="px-5 py-3 font-medium text-slate-900">
                          {order.menuName}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                          {order.quantity} × ৳{order.unitPrice}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                          ৳{order.totalPrice}
                        </td>
                        <td className="px-5 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                              order.deliveryStatus === 'delivered'
                                ? 'text-emerald-700'
                                : order.deliveryStatus === 'cancelled'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {order.deliveryStatus === 'delivered' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : order.deliveryStatus === 'cancelled' ? (
                              <XCircle className="w-3.5 h-3.5" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                            {formatDeliveryStatusBn(order.deliveryStatus)}
                          </span>
                        </td>
                        <td className="px-5 py-3 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              order.paymentStatus === 'paid'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {formatPaymentStatusBn(order.paymentStatus)}
                            {order.paymentStatus === 'paid' && order.paymentRef
                              ? ` (${order.paymentRef})`
                              : ''}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap space-x-3">
                          {order.deliveryStatus !== 'cancelled' && order.paymentStatus === 'unpaid' && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal([order.id])}
                              className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                            >
                              পরিশোধ করুন
                            </button>
                          )}
                          {order.deliveryStatus === 'pending' && (
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(order)}
                              className="text-xs font-medium text-rose-700 hover:underline cursor-pointer"
                            >
                              বাতিল
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Payment Receipts Ledger */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                বিল পরিশোধের রসিদ ({payments.length})
              </h3>
            </div>
            {payments.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                এখনো কোনো বিল পরিশোধের রেকর্ড নেই।
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                  >
                    <div>
                      <p className="font-medium text-slate-900">
                        {formatPaymentMethodBn(p.method)} · ট্রানজেকশন: <span className="font-mono-num">{p.transactionId}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {formatMonthLabelBn(p.monthKey)} · {p.orderIds.length}টি অর্ডারের বিল
                      </p>
                    </div>
                    <span className="font-mono-num font-bold text-emerald-700">
                      ৳{p.amount}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 4: PROFILE & PIN SETTINGS */}
      {activeTab === 'profile' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-lg font-bold text-slate-900 mb-1">
              শিক্ষার্থী প্রোফাইল তথ্য
            </h2>
            <p className="text-sm text-slate-600 mb-5">
              নাম, মোবাইল নম্বর, রুম নম্বর বা হোস্টেল পরিবর্তন করে সংরক্ষণ করুন।
            </p>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label htmlFor="prof-name" className="block text-sm font-medium text-slate-700 mb-1">
                  পূর্ণ নাম
                </label>
                <input
                  id="prof-name"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.MAX_NAME}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="prof-mobile" className="block text-sm font-medium text-slate-700 mb-1">
                    মোবাইল নম্বর
                  </label>
                  <input
                    id="prof-mobile"
                    type="tel"
                    required
                    maxLength={BLUEPRINT_LIMITS.MAX_MOBILE}
                    value={editMobile}
                    onChange={(e) => setEditMobile(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label htmlFor="prof-room" className="block text-sm font-medium text-slate-700 mb-1">
                    রুম নম্বর
                  </label>
                  <input
                    id="prof-room"
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.MAX_ROOM}
                    value={editRoom}
                    onChange={(e) => setEditRoom(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="prof-hostel" className="block text-sm font-medium text-slate-700 mb-1">
                  হোস্টেল / হল
                </label>
                <select
                  id="prof-hostel"
                  value={editHostel}
                  onChange={(e) => setEditHostel(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  {CMC_HOSTEL_BLOCKS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              {profileNotice && (
                <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {profileNotice}
                </p>
              )}

              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {savingProfile ? 'সংরক্ষণ হচ্ছে...' : 'তথ্য আপডেট করুন'}
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-6">
            <div>
              <h2 className="text-lg font-bold text-slate-900 mb-1">
                ইউজার পিন পরিবর্তন ও সেশন
              </h2>
              <p className="text-sm text-slate-600 mb-5">
                আপনার প্রোফাইল ও বিল পেমেন্ট সুরক্ষায় ব্যক্তিগত পিন আপডেট করুন।
              </p>

              <form onSubmit={handleChangeUserPin} className="space-y-4">
                <div>
                  <label htmlFor="curr-user-pin" className="block text-sm font-medium text-slate-700 mb-1">
                    বর্তমান ইউজার পিন
                  </label>
                  <input
                    id="curr-user-pin"
                    type="password"
                    inputMode="numeric"
                    value={currPin}
                    onChange={(e) => setCurrPin(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label htmlFor="new-user-pin" className="block text-sm font-medium text-slate-700 mb-1">
                    নতুন ইউজার পিন (৪-১২ ডিজিট)
                  </label>
                  <input
                    id="new-user-pin"
                    type="password"
                    inputMode="numeric"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>

                {pinNotice && (
                  <p
                    className={`text-sm rounded-lg px-3 py-2 border ${
                      pinNotice.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {pinNotice.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingPin}
                  className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {savingPin ? 'পরিবর্তন হচ্ছে...' : 'পিন পরিবর্তন করুন'}
                </button>
              </form>
            </div>

            <div className="pt-5 border-t border-slate-200 flex items-center justify-between gap-4">
              <div className="text-xs text-slate-500">
                <p>UID: <span className="font-mono-num">{profile.uid}</span></p>
                <p>{profile.email}</p>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-rose-200 text-rose-700 hover:bg-rose-50 text-sm font-medium rounded-lg cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-4 h-4" />
                সাইন আউট
              </button>
            </div>
          </div>
        </section>
      )}

      {/* BILL PAYMENT MODAL */}
      {payModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  হোস্টেল মিল বিল পরিশোধ
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {targetPaymentOrders.length}টি অর্ডার · মোট দেয়: <span className="font-mono-num font-bold text-slate-900">৳{targetPaymentAmount}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayModalOpen(false)}
                className="text-sm text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                বন্ধ
              </button>
            </div>

            <form onSubmit={handleConfirmPayment} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  পেমেন্ট মাধ্যম নির্বাচন করুন
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['bkash', 'বিকাশ (bKash)'],
                      ['nagad', 'নগদ (Nagad)'],
                      ['rocket', 'রকেট (Rocket)'],
                      ['cash', 'ডাইনিং ক্যাশ'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPayMethod(val)}
                      className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left cursor-pointer transition-colors ${
                        payMethod === val
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-900'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="pay-ref" className="block text-sm font-medium text-slate-700 mb-1">
                  ট্রানজেকশন আইডি / রসিদ নম্বর
                </label>
                <input
                  id="pay-ref"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.MAX_PAYMENT_REF}
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder={payMethod === 'cash' ? 'যেমন: CASH-102' : 'যেমন: BKA89X21P'}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                />
              </div>

              <div>
                <label htmlFor="pay-pin" className="block text-sm font-medium text-slate-700 mb-1">
                  নিশ্চিত করতে আপনার ইউজার পিন লিখুন
                </label>
                <input
                  id="pay-pin"
                  type="password"
                  inputMode="numeric"
                  required
                  value={payUserPin}
                  onChange={(e) => setPayUserPin(e.target.value)}
                  placeholder="আপনার ব্যক্তিগত পিন"
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                />
              </div>

              {payError && (
                <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {payError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={paying}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {paying ? 'যাচাই হচ্ছে...' : `৳${targetPaymentAmount} পরিশোধ করুন`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
