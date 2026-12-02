import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  History,
  Lock,
  LogOut,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  User as UserIcon,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  HOSTEL_NAME,
  formatDateBn,
  formatDeliveryStatusBn,
  formatMealTypeBn,
  getTodayDateStr,
} from '../constants/cateringData';
import {
  BLUEPRINT_LIMITS,
  type MealOrder,
  type MealType,
  type MenuItem,
  type UserProfile,
} from '../types';
import { hashUserPin, verifyUserPin } from '../utils/pinCrypto';
import { DishImage } from './DishImage';

export type StudentTab = 'menu' | 'history' | 'profile';

interface StudentPortalProps {
  activeTab: StudentTab;
  onTabChange: (tab: StudentTab) => void;
  profile: UserProfile;
  menus: MenuItem[];
  orders: MealOrder[];
  onLockProfile: () => void;
  onSignOut: () => Promise<void>;
}

export function StudentPortal({
  activeTab,
  onTabChange,
  profile,
  menus,
  orders,
  onLockProfile,
  onSignOut,
}: StudentPortalProps) {
  const [mealFilter, setMealFilter] = useState<'all' | MealType>('all');
  const [orderDate, setOrderDate] = useState(getTodayDateStr());
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [orderingId, setOrderingId] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [historyFilter, setHistoryFilter] = useState<'all' | 'delivered' | 'pending'>('all');
  const [historySearch, setHistorySearch] = useState('');

  const [editName, setEditName] = useState(profile.name);
  const [editMobile, setEditMobile] = useState(profile.mobile);
  const [editRoom, setEditRoom] = useState(profile.roomNumber);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');

  const [currPin, setCurrPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [pinNotice, setPinNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const filteredMenus = useMemo(() => {
    return menus.filter((m) => (mealFilter === 'all' ? true : m.mealType === mealFilter));
  }, [menus, mealFilter]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (historyFilter === 'delivered' && o.deliveryStatus !== 'delivered') return false;
      if (historyFilter === 'pending' && o.deliveryStatus !== 'pending') return false;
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
      try {
        await addDoc(collection(db, 'orders'), {
          userId: profile.uid,
          userName: profile.name.slice(0, BLUEPRINT_LIMITS.MAX_NAME),
          userMobile: profile.mobile.slice(0, BLUEPRINT_LIMITS.MAX_MOBILE),
          roomNumber: profile.roomNumber.slice(0, BLUEPRINT_LIMITS.MAX_ROOM),
          hostelBlock: HOSTEL_NAME,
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
          paymentMethod: 'cash',
          paymentRef: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'orders');
      }

      setQuantities((prev) => ({ ...prev, [menu.id]: 1 }));
      setOrderNotice({
        type: 'ok',
        text: `${menu.name} (${qty}টি) অর্ডার সম্পন্ন · ক্যাশ অন ডেলিভারি।`,
      });
    } catch (err) {
      setOrderNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'অর্ডার করা যায়নি।',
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

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice('');
    const cleanName = editName.trim().slice(0, BLUEPRINT_LIMITS.MAX_NAME);
    const cleanMobile = editMobile.trim().slice(0, BLUEPRINT_LIMITS.MAX_MOBILE);
    const cleanRoom = editRoom.trim().slice(0, BLUEPRINT_LIMITS.MAX_ROOM);

    if (!cleanName || !BLUEPRINT_LIMITS.MOBILE_PATTERN.test(cleanMobile) || !cleanRoom) {
      setProfileNotice('সঠিক তথ্য দিন।');
      return;
    }

    setSavingProfile(true);
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        name: cleanName,
        mobile: cleanMobile,
        roomNumber: cleanRoom,
        hostelBlock: HOSTEL_NAME,
        updatedAt: serverTimestamp(),
      });
      setProfileNotice('আপডেট সম্পন্ন।');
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
      setPinNotice({ type: 'err', text: 'পিন ৪-১২ ডিজিটের হতে হবে।' });
      return;
    }

    setSavingPin(true);
    try {
      const valid = await verifyUserPin(currPin, profile.pinHash);
      if (!valid) {
        setPinNotice({ type: 'err', text: 'বর্তমান পিন ভুল।' });
        setSavingPin(false);
        return;
      }

      const pinHash = await hashUserPin(newPin);
      await updateDoc(doc(db, 'users', profile.uid), {
        pinHash,
        updatedAt: serverTimestamp(),
      });
      setCurrPin('');
      setNewPin('');
      setPinNotice({ type: 'ok', text: 'পিন পরিবর্তন হয়েছে।' });
    } catch {
      setPinNotice({ type: 'err', text: 'পিন পরিবর্তন করা যায়নি।' });
    } finally {
      setSavingPin(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-8 pb-24 md:pb-10 space-y-6">
      {/* Compact Student Strip */}
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">{profile.name}</h1>
          <p className="text-xs text-slate-500">
            রুম <span className="font-mono-num">{profile.roomNumber}</span> · <span className="font-mono-num">{profile.mobile}</span> · {HOSTEL_NAME}
          </p>
        </div>

        <button
          type="button"
          onClick={onLockProfile}
          className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-medium rounded-xl cursor-pointer whitespace-nowrap shrink-0"
        >
          <Lock className="w-3.5 h-3.5" />
          লক
        </button>
      </div>

      {/* TAB 1: MENU & ORDERING */}
      {activeTab === 'menu' && (
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-fit">
              {(
                [
                  ['all', 'সব'],
                  ['lunch', 'দুপুর'],
                  ['dinner', 'রাত'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMealFilter(key)}
                  className={`flex-1 sm:flex-initial px-4 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    mealFilter === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2">
              <span className="text-xs text-emerald-700 font-medium">ক্যাশ অন ডেলিভারি</span>
              <input
                id="order-date"
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-xl bg-white text-xs sm:text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {orderNotice && (
            <div
              className={`px-4 py-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 ${
                orderNotice.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <span>{orderNotice.text}</span>
              <button
                type="button"
                onClick={() => onTabChange('history')}
                className="font-semibold underline whitespace-nowrap cursor-pointer"
              >
                অর্ডার দেখুন
              </button>
            </div>
          )}

          {filteredMenus.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
              <ShoppingBag className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-800">কোনো মেনু চালু নেই</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {filteredMenus.map((menu) => {
                const qty = getQty(menu.id);
                const isOff = !menu.isActive;
                return (
                  <article
                    key={menu.id}
                    className={`bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between ${
                      isOff ? 'opacity-65' : ''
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
                      <div className="p-4">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1">
                          <span>
                            {formatMealTypeBn(menu.mealType)} · {menu.dateTag}
                          </span>
                          <span className={menu.isActive ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                            {menu.isActive ? 'চালু' : 'বন্ধ'}
                          </span>
                        </div>
                        <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug mb-1">
                          {menu.name}
                        </h3>
                        {menu.description && (
                          <p className="text-xs text-slate-600 line-clamp-2">{menu.description}</p>
                        )}
                      </div>
                    </div>

                    <div className="px-4 pb-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-lg font-bold text-slate-900 font-mono-num">
                          ৳{menu.price * qty}
                        </span>
                        <span className="block text-[11px] text-slate-500">ক্যাশ অন ডেলিভারি</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="inline-flex items-center border border-slate-300 rounded-xl bg-white">
                          <button
                            type="button"
                            disabled={isOff || qty <= 1}
                            onClick={() => setQty(menu.id, qty - 1)}
                            aria-label="কমান"
                            className="p-2 text-slate-600 disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2 text-sm font-semibold font-mono-num">{qty}</span>
                          <button
                            type="button"
                            disabled={isOff || qty >= BLUEPRINT_LIMITS.MAX_QUANTITY}
                            onClick={() => setQty(menu.id, qty + 1)}
                            aria-label="বাড়ান"
                            className="p-2 text-slate-600 disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={isOff || orderingId === menu.id}
                          onClick={() => handlePlaceOrder(menu)}
                          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {isOff ? 'বন্ধ' : orderingId === menu.id ? 'অপেক্ষা...' : 'অর্ডার'}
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

      {/* TAB 2: ORDER HISTORY */}
      {activeTab === 'history' && (
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
              {(
                [
                  ['all', 'সব'],
                  ['delivered', 'ডেলিভারি সম্পন্ন'],
                  ['pending', 'প্রস্তুত হচ্ছে'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setHistoryFilter(key)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    historyFilter === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="মেনু বা তারিখ..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl bg-white text-xs sm:text-sm"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">অর্ডার তালিকা</h2>
              <span className="text-xs text-slate-500">ক্যাশ অন ডেলিভারি</span>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">কোনো অর্ডার নেই।</div>
            ) : (
              <>
                <div className="md:hidden divide-y divide-slate-100">
                  {filteredHistory.map((order) => (
                    <div key={order.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{order.menuName}</p>
                          <p className="text-xs text-slate-500 font-mono-num">
                            {formatDateBn(order.orderDate)} · {formatMealTypeBn(order.mealType)} · {order.quantity}×৳{order.unitPrice}
                          </p>
                        </div>
                        <span className="text-sm font-bold text-slate-900 font-mono-num">
                          ৳{order.totalPrice}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs pt-1">
                        <span
                          className={
                            order.deliveryStatus === 'delivered'
                              ? 'text-emerald-700 font-medium'
                              : order.deliveryStatus === 'cancelled'
                              ? 'text-rose-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {formatDeliveryStatusBn(order.deliveryStatus)} · ক্যাশ অন ডেলিভারি
                        </span>
                        {order.deliveryStatus === 'pending' && (
                          <button
                            type="button"
                            onClick={() => handleCancelOrder(order)}
                            className="text-rose-700 font-medium cursor-pointer"
                          >
                            বাতিল
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                      <tr>
                        <th className="px-5 py-3 font-semibold">তারিখ</th>
                        <th className="px-5 py-3 font-semibold">মিল</th>
                        <th className="px-5 py-3 font-semibold">মেনু</th>
                        <th className="px-5 py-3 font-semibold text-right">মূল্য</th>
                        <th className="px-5 py-3 font-semibold">ডেলিভারি</th>
                        <th className="px-5 py-3 font-semibold text-right">অ্যাকশন</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredHistory.map((order) => (
                        <tr key={order.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3 font-mono-num text-slate-700 whitespace-nowrap">
                            {formatDateBn(order.orderDate)}
                          </td>
                          <td className="px-5 py-3 whitespace-nowrap">{formatMealTypeBn(order.mealType)}</td>
                          <td className="px-5 py-3 font-medium text-slate-900">
                            {order.menuName} <span className="text-xs text-slate-500 font-mono-num">({order.quantity})</span>
                          </td>
                          <td className="px-5 py-3 text-right font-mono-num font-semibold whitespace-nowrap">
                            ৳{order.totalPrice}
                          </td>
                          <td className="px-5 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-medium ${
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
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            {order.deliveryStatus === 'pending' ? (
                              <button
                                type="button"
                                onClick={() => handleCancelOrder(order)}
                                className="text-xs text-rose-700 hover:underline cursor-pointer"
                              >
                                বাতিল
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">ক্যাশ অন ডেলিভারি</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: PROFILE */}
      {activeTab === 'profile' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 mb-1">প্রোফাইল তথ্য</h2>
            <p className="text-xs text-emerald-700 mb-4">{HOSTEL_NAME}</p>
            <form onSubmit={handleSaveProfile} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">নাম</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.MAX_NAME}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">মোবাইল</label>
                  <input
                    type="tel"
                    required
                    maxLength={BLUEPRINT_LIMITS.MAX_MOBILE}
                    value={editMobile}
                    onChange={(e) => setEditMobile(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">রুম নম্বর</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.MAX_ROOM}
                    value={editRoom}
                    onChange={(e) => setEditRoom(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                  />
                </div>
              </div>
              {profileNotice && (
                <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {profileNotice}
                </p>
              )}
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                {savingProfile ? 'সংরক্ষণ...' : 'আপডেট'}
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 mb-4">ইউজার পিন পরিবর্তন</h2>
              <form onSubmit={handleChangeUserPin} className="space-y-3.5">
                <input
                  type="password"
                  inputMode="numeric"
                  placeholder="বর্তমান পিন"
                  value={currPin}
                  onChange={(e) => setCurrPin(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  placeholder="নতুন পিন (৪-১২ ডিজিট)"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                />
                {pinNotice && (
                  <p
                    className={`text-xs rounded-lg px-3 py-2 border ${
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
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-xl cursor-pointer"
                >
                  {savingPin ? 'অপেক্ষা...' : 'পিন পরিবর্তন'}
                </button>
              </form>
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 truncate">{profile.email}</span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                সাইন আউট
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Mobile Sticky Bottom Navigation (< md) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 grid grid-cols-3 h-14">
        {(
          [
            ['menu', 'মেনু', UtensilsCrossed],
            ['history', 'অর্ডার', History],
            ['profile', 'প্রোফাইল', UserIcon],
          ] as const
        ).map(([key, label, Icon]) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onTabChange(key)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                active ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
