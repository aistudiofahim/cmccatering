import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  Plus,
  Power,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Utensils,
  UtensilsCrossed,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_SEED_MENUS,
  formatDateBn,
  formatDeliveryStatusBn,
  formatMealTypeBn,
  formatMonthLabelBn,
  formatPaymentMethodBn,
  PRESET_MEAL_IMAGES,
  getCurrentMonthKey,
  getTodayDateStr,
} from '../constants/cateringData';
import {
  BLUEPRINT_LIMITS,
  type AdminMember,
  type BillPayment,
  type MealOrder,
  type MealType,
  type MenuItem,
  type UserProfile,
} from '../types';
import { compressImageFile, isSafeImageUrl } from '../utils/imageCompress';
import { DishImage } from './DishImage';

export type AdminTab = 'orders' | 'menus' | 'students' | 'settings';

interface AdminPortalProps {
  activeTab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  firebaseUser: User;
  adminToken: string;
  adminPinSource: 'env' | 'claimed';
  menus: MenuItem[];
  orders: MealOrder[];
  students: UserProfile[];
  payments: BillPayment[];
  adminMembers: AdminMember[];
  onLockAdmin: () => void;
}

export function AdminPortal({
  activeTab,
  onTabChange,
  firebaseUser,
  adminToken,
  adminPinSource,
  menus,
  orders,
  students,
  payments,
  adminMembers,
  onLockAdmin,
}: AdminPortalProps) {
  const [selectedDate, setSelectedDate] = useState(getTodayDateStr());
  const [mealFilter, setMealFilter] = useState<'all' | MealType>('all');
  const [batchWorking, setBatchWorking] = useState<MealType | null>(null);
  const [actionBanner, setActionBanner] = useState<string>('');

  const [manualOpen, setManualOpen] = useState(false);
  const [manualStudentUid, setManualStudentUid] = useState('');
  const [manualMenuId, setManualMenuId] = useState('');
  const [manualQty, setManualQty] = useState(1);
  const [addingManual, setAddingManual] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MenuItem | null>(null);
  const [menuName, setMenuName] = useState('');
  const [menuDesc, setMenuDesc] = useState('');
  const [menuMealType, setMenuMealType] = useState<MealType>('lunch');
  const [menuPrice, setMenuPrice] = useState('120');
  const [menuDateTag, setMenuDateTag] = useState('আজকের স্পেশাল');
  const [menuImageUrl, setMenuImageUrl] = useState(PRESET_MEAL_IMAGES[0].url);
  const [menuActive, setMenuActive] = useState(true);
  const [savingMenu, setSavingMenu] = useState(false);
  const [menuError, setMenuError] = useState('');
  const [seeding, setSeeding] = useState(false);

  const [billingMonth, setBillingMonth] = useState(getCurrentMonthKey());

  const [currAdminPin, setCurrAdminPin] = useState('');
  const [newAdminPin, setNewAdminPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [adminMsg, setAdminMsg] = useState('');

  const dateOrders = useMemo(
    () => orders.filter((o) => o.orderDate === selectedDate && o.deliveryStatus !== 'cancelled'),
    [orders, selectedDate]
  );

  const visibleOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (o.orderDate !== selectedDate) return false;
        if (mealFilter !== 'all' && o.mealType !== mealFilter) return false;
        return true;
      }),
    [orders, selectedDate, mealFilter]
  );

  const lunchPendingOrders = useMemo(
    () => dateOrders.filter((o) => o.mealType === 'lunch' && o.deliveryStatus === 'pending'),
    [dateOrders]
  );

  const dinnerPendingOrders = useMemo(
    () => dateOrders.filter((o) => o.mealType === 'dinner' && o.deliveryStatus === 'pending'),
    [dateOrders]
  );

  const kitchenTally = useMemo(() => {
    const byMenu = new Map<
      string,
      { menuName: string; mealType: MealType; totalQty: number; pendingQty: number; deliveredQty: number; revenue: number }
    >();
    let lunchPlates = 0;
    let dinnerPlates = 0;

    dateOrders.forEach((o) => {
      if (o.mealType === 'lunch') lunchPlates += o.quantity;
      if (o.mealType === 'dinner') dinnerPlates += o.quantity;

      const key = `${o.mealType}::${o.menuName}`;
      const existing = byMenu.get(key) || {
        menuName: o.menuName,
        mealType: o.mealType,
        totalQty: 0,
        pendingQty: 0,
        deliveredQty: 0,
        revenue: 0,
      };
      existing.totalQty += o.quantity;
      if (o.deliveryStatus === 'delivered') existing.deliveredQty += o.quantity;
      else existing.pendingQty += o.quantity;
      existing.revenue += o.totalPrice;
      byMenu.set(key, existing);
    });

    return {
      lunchPlates,
      dinnerPlates,
      totalPlates: lunchPlates + dinnerPlates,
      totalRevenue: dateOrders.reduce((s, o) => s + o.totalPrice, 0),
      items: Array.from(byMenu.values()),
    };
  }, [dateOrders]);

  const handleBatchCompleteDelivery = async (mealType: MealType) => {
    const targets = mealType === 'lunch' ? lunchPendingOrders : dinnerPendingOrders;
    if (targets.length === 0) return;

    setBatchWorking(mealType);
    setActionBanner('');
    try {
      for (let i = 0; i < targets.length; i += 450) {
        const chunk = targets.slice(i, i + 450);
        const batch = writeBatch(db);
        chunk.forEach((ord) => {
          batch.update(doc(db, 'orders', ord.id), {
            deliveryStatus: 'delivered',
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      setActionBanner(
        `${formatMealTypeBn(mealType)}-এর ${targets.length}টি অর্ডার ডেলিভারি সম্পন্ন হয়েছে।`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'orders');
    } finally {
      setBatchWorking(null);
    }
  };

  const handleSingleDelivery = async (order: MealOrder) => {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        deliveryStatus: 'delivered',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const handleMarkCashPaid = async (order: MealOrder) => {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        paymentStatus: 'paid',
        paymentMethod: 'cash',
        paymentRef: `ADM-${Date.now().toString().slice(-6)}`,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const handleAdminCancelOrder = async (order: MealOrder) => {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        deliveryStatus: 'cancelled',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const handleCreateManualOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const student = students.find((s) => s.uid === manualStudentUid);
    const menu = menus.find((m) => m.id === manualMenuId && m.isActive);
    if (!student || !menu) return;

    const qty = Math.max(1, Math.min(BLUEPRINT_LIMITS.MAX_QUANTITY, manualQty));
    setAddingManual(true);
    try {
      await addDoc(collection(db, 'orders'), {
        userId: student.uid,
        userName: student.name,
        userMobile: student.mobile,
        roomNumber: student.roomNumber,
        hostelBlock: student.hostelBlock,
        menuId: menu.id,
        menuName: menu.name,
        mealType: menu.mealType,
        quantity: qty,
        unitPrice: menu.price,
        totalPrice: menu.price * qty,
        orderDate: selectedDate,
        monthKey: selectedDate.slice(0, 7),
        deliveryStatus: 'pending',
        paymentStatus: 'unpaid',
        paymentMethod: 'none',
        paymentRef: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setManualOpen(false);
      setActionBanner(`রুম ${student.roomNumber} (${student.name})-এর অর্ডার যোগ হয়েছে।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'orders');
    } finally {
      setAddingManual(false);
    }
  };

  const openNewMenuEditor = () => {
    setEditingMenu(null);
    setMenuName('');
    setMenuDesc('');
    setMenuMealType('lunch');
    setMenuPrice('120');
    setMenuDateTag('আজকের স্পেশাল');
    setMenuImageUrl(PRESET_MEAL_IMAGES[0].url);
    setMenuActive(true);
    setMenuError('');
    setEditorOpen(true);
  };

  const openEditMenuEditor = (menu: MenuItem) => {
    setEditingMenu(menu);
    setMenuName(menu.name);
    setMenuDesc(menu.description);
    setMenuMealType(menu.mealType);
    setMenuPrice(String(menu.price));
    setMenuDateTag(menu.dateTag);
    setMenuImageUrl(menu.imageUrl);
    setMenuActive(menu.isActive);
    setMenuError('');
    setEditorOpen(true);
  };

  const handleImageFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMenuError('');
    try {
      const compressed = await compressImageFile(file);
      setMenuImageUrl(compressed);
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।');
    }
  };

  const handleSaveMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    setMenuError('');

    const cleanName = menuName.trim().slice(0, BLUEPRINT_LIMITS.MAX_MENU_NAME);
    const cleanDesc = menuDesc.trim().slice(0, BLUEPRINT_LIMITS.MAX_MENU_DESC);
    const cleanTag = (menuDateTag.trim() || 'নিয়মিত মেনু').slice(0, BLUEPRINT_LIMITS.MAX_DATE_TAG);
    const parsedPrice = Number(menuPrice);

    if (!cleanName) {
      setMenuError('মেনুর নাম লিখুন।');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 1 || parsedPrice > BLUEPRINT_LIMITS.MAX_PRICE) {
      setMenuError('মূল্য ১-৫০০০ টাকার মধ্যে দিন।');
      return;
    }
    if (menuImageUrl && !isSafeImageUrl(menuImageUrl)) {
      setMenuError('সঠিক ছবির লিংক বা ফাইল দিন।');
      return;
    }

    setSavingMenu(true);
    try {
      if (editingMenu) {
        await updateDoc(doc(db, 'menus', editingMenu.id), {
          name: cleanName,
          description: cleanDesc,
          mealType: menuMealType,
          price: parsedPrice,
          imageUrl: menuImageUrl.slice(0, BLUEPRINT_LIMITS.MAX_IMAGE_URL),
          isActive: menuActive,
          dateTag: cleanTag,
          updatedAt: serverTimestamp(),
        });
      } else {
        await addDoc(collection(db, 'menus'), {
          name: cleanName,
          description: cleanDesc,
          mealType: menuMealType,
          price: parsedPrice,
          imageUrl: menuImageUrl.slice(0, BLUEPRINT_LIMITS.MAX_IMAGE_URL),
          isActive: menuActive,
          dateTag: cleanTag,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setEditorOpen(false);
    } catch (err) {
      handleFirestoreError(err, editingMenu ? OperationType.UPDATE : OperationType.CREATE, 'menus');
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleMenuActive = async (menu: MenuItem) => {
    try {
      await updateDoc(doc(db, 'menus', menu.id), {
        isActive: !menu.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `menus/${menu.id}`);
    }
  };

  const handleDeleteMenu = async (menu: MenuItem) => {
    try {
      await deleteDoc(doc(db, 'menus', menu.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `menus/${menu.id}`);
    }
  };

  const handleSeedDefaultMenus = async () => {
    setSeeding(true);
    try {
      const batch = writeBatch(db);
      DEFAULT_SEED_MENUS.forEach((item) => {
        const ref = doc(collection(db, 'menus'));
        batch.set(ref, {
          ...item,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'menus');
    } finally {
      setSeeding(false);
    }
  };

  const studentBillingRows = useMemo(() => {
    return students.map((s) => {
      const userMonthOrders = orders.filter(
        (o) => o.userId === s.uid && o.monthKey === billingMonth && o.deliveryStatus !== 'cancelled'
      );
      const meals = userMonthOrders.reduce((acc, o) => acc + o.quantity, 0);
      const billed = userMonthOrders.reduce((acc, o) => acc + o.totalPrice, 0);
      const paid = userMonthOrders
        .filter((o) => o.paymentStatus === 'paid')
        .reduce((acc, o) => acc + o.totalPrice, 0);
      return {
        student: s,
        meals,
        billed,
        paid,
        due: billed - paid,
      };
    });
  }, [students, orders, billingMonth]);

  const handleChangeAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    try {
      const res = await fetch('/api/admin/change-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ currentPin: currAdminPin, newPin: newAdminPin }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setPinMsg({ type: 'err', text: data.error || 'পিন পরিবর্তন ব্যর্থ।' });
        return;
      }
      setCurrAdminPin('');
      setNewAdminPin('');
      setPinMsg({ type: 'ok', text: 'অ্যাডমিন পিন আপডেট হয়েছে।' });
    } catch {
      setPinMsg({ type: 'err', text: 'সার্ভার সংযোগ ব্যর্থ।' });
    }
  };

  const handleAddAdminMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminMsg('');
    const uid = newAdminUid.trim();
    const email = newAdminEmail.trim();
    const name = newAdminName.trim();
    if (!BLUEPRINT_LIMITS.UID_PATTERN.test(uid) || !email || !name) {
      setAdminMsg('সঠিক UID, ইমেইল ও নাম দিন।');
      return;
    }
    try {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        email,
        name,
        addedBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminName('');
      setAdminMsg('নতুন অ্যাডমিন যুক্ত হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
    }
  };

  const activeMenus = useMemo(() => menus.filter((m) => m.isActive), [menus]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-8 pb-24 md:pb-10 space-y-6">
      {/* Compact Admin Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-emerald-700">অ্যাডমিন কন্ট্রোল</p>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            কিচেন, মেনু ও ডেলিভারি
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={openNewMenuEditor}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold rounded-xl cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            নতুন মেনু
          </button>
          <button
            type="button"
            onClick={onLockAdmin}
            className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-medium rounded-xl cursor-pointer whitespace-nowrap"
          >
            লক
          </button>
        </div>
      </div>

      {/* TAB 1: ORDERS TALLY & BATCH DELIVERY */}
      {activeTab === 'orders' && (
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-xl bg-white text-xs sm:text-sm font-mono-num"
              />

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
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
                    className={`px-3 py-1 text-xs font-medium rounded-lg whitespace-nowrap cursor-pointer ${
                      mealFilter === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {students.length > 0 && activeMenus.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setManualStudentUid(students[0].uid);
                  setManualMenuId(activeMenus[0].id);
                  setManualQty(1);
                  setManualOpen((v) => !v);
                }}
                className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-xl cursor-pointer w-fit"
              >
                + অর্ডার এন্ট্রি
              </button>
            )}
          </div>

          {manualOpen && (
            <form
              onSubmit={handleCreateManualOrder}
              className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <select
                value={manualStudentUid}
                onChange={(e) => setManualStudentUid(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
              >
                {students.map((s) => (
                  <option key={s.uid} value={s.uid}>
                    রুম {s.roomNumber} — {s.name}
                  </option>
                ))}
              </select>
              <select
                value={manualMenuId}
                onChange={(e) => setManualMenuId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
              >
                {activeMenus.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} (৳{m.price})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={10}
                value={manualQty}
                onChange={(e) => setManualQty(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={addingManual}
                  className="px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-xl cursor-pointer"
                >
                  {addingManual ? 'যোগ...' : 'যোগ করুন'}
                </button>
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="px-3 py-2 border border-slate-300 text-slate-600 text-xs rounded-xl cursor-pointer"
                >
                  বন্ধ
                </button>
              </div>
            </form>
          )}

          {actionBanner && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs sm:text-sm">
              {actionBanner}
            </div>
          )}

          {/* 4-Column Kitchen KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">মোট প্লেট</p>
              <p className="text-xl sm:text-2xl font-bold text-slate-900 font-mono-num mt-0.5">
                {kitchenTally.totalPlates}টি
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono-num">
                বিক্রয় ৳{kitchenTally.totalRevenue}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">দুপুরের অর্ডার</p>
                <p className="text-xl sm:text-2xl font-bold text-slate-900 font-mono-num mt-0.5">
                  {kitchenTally.lunchPlates} প্লেট
                </p>
              </div>
              <button
                type="button"
                disabled={lunchPendingOrders.length === 0 || batchWorking !== null}
                onClick={() => handleBatchCompleteDelivery('lunch')}
                className="mt-2.5 w-full px-2.5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-xl cursor-pointer"
              >
                {batchWorking === 'lunch'
                  ? 'আপডেট...'
                  : lunchPendingOrders.length > 0
                  ? `দুপুর ডেলিভারি (${lunchPendingOrders.length})`
                  : 'দুপুর সম্পন্ন'}
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">রাতের অর্ডার</p>
                <p className="text-xl sm:text-2xl font-bold text-slate-900 font-mono-num mt-0.5">
                  {kitchenTally.dinnerPlates} প্লেট
                </p>
              </div>
              <button
                type="button"
                disabled={dinnerPendingOrders.length === 0 || batchWorking !== null}
                onClick={() => handleBatchCompleteDelivery('dinner')}
                className="mt-2.5 w-full px-2.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-xl cursor-pointer"
              >
                {batchWorking === 'dinner'
                  ? 'আপডেট...'
                  : dinnerPendingOrders.length > 0
                  ? `রাত ডেলিভারি (${dinnerPendingOrders.length})`
                  : 'রাত সম্পন্ন'}
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">চালু মেনু</p>
                <p className="text-xl sm:text-2xl font-bold text-emerald-700 font-mono-num mt-0.5">
                  {activeMenus.length} / {menus.length}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onTabChange('menus')}
                className="mt-2.5 text-xs font-semibold text-slate-700 text-left underline cursor-pointer"
              >
                মেনু অন/অফ →
              </button>
            </div>
          </div>

          {/* Item-wise Kitchen Prep Tally */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">আইটেম অনুযায়ী অর্ডার সংখ্যা</h2>
              <span className="text-xs text-slate-500 font-mono-num">{formatDateBn(selectedDate)}</span>
            </div>

            {kitchenTally.items.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">এই তারিখে কোনো অর্ডার নেই।</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {kitchenTally.items.map((row) => (
                  <div
                    key={`${row.mealType}-${row.menuName}`}
                    className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">{row.menuName}</p>
                      <p className="text-xs text-slate-500">
                        {formatMealTypeBn(row.mealType)} · বাকি {row.pendingQty} · সম্পন্ন {row.deliveredQty}
                      </p>
                    </div>
                    <div className="text-right font-mono-num">
                      <p className="font-bold text-slate-900">{row.totalQty} প্লেট</p>
                      <p className="text-xs text-slate-500">৳{row.revenue}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Room-by-Room Order Sheet (Mobile Cards + Desktop Table) */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                রুমভিত্তিক অর্ডার ({visibleOrders.length})
              </h2>
            </div>

            {visibleOrders.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">কোনো অর্ডার নেই।</div>
            ) : (
              <>
                <div className="md:hidden divide-y divide-slate-100">
                  {visibleOrders.map((order) => (
                    <div key={order.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            রুম <span className="font-mono-num">{order.roomNumber}</span> · {order.userName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {order.menuName} ({formatMealTypeBn(order.mealType)}) · {order.quantity}টি
                          </p>
                        </div>
                        <span className="text-sm font-bold font-mono-num text-slate-900">
                          ৳{order.totalPrice}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={
                            order.deliveryStatus === 'delivered'
                              ? 'text-emerald-700 font-medium'
                              : order.deliveryStatus === 'cancelled'
                              ? 'text-rose-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {formatDeliveryStatusBn(order.deliveryStatus)} ·{' '}
                          {order.paymentStatus === 'paid' ? 'পরিশোধিত' : 'বকেয়া'}
                        </span>

                        <div className="flex items-center gap-2">
                          {order.deliveryStatus === 'pending' && (
                            <button
                              type="button"
                              onClick={() => handleSingleDelivery(order)}
                              className="px-2.5 py-1 bg-emerald-700 text-white rounded-lg font-medium cursor-pointer"
                            >
                              ডেলিভারি
                            </button>
                          )}
                          {order.deliveryStatus !== 'cancelled' && order.paymentStatus === 'unpaid' && (
                            <button
                              type="button"
                              onClick={() => handleMarkCashPaid(order)}
                              className="px-2.5 py-1 border border-slate-300 text-slate-700 rounded-lg font-medium cursor-pointer"
                            >
                              ক্যাশ
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 font-semibold">রুম ও শিক্ষার্থী</th>
                        <th className="px-4 py-3 font-semibold">মিল ও মেনু</th>
                        <th className="px-4 py-3 font-semibold text-right">বিল</th>
                        <th className="px-4 py-3 font-semibold">ডেলিভারি</th>
                        <th className="px-4 py-3 font-semibold">পেমেন্ট</th>
                        <th className="px-4 py-3 font-semibold text-right">অ্যাকশন</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleOrders.map((order) => (
                        <tr key={order.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">
                              রুম <span className="font-mono-num">{order.roomNumber}</span> · {order.userName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono-num">{order.userMobile}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900">{order.menuName}</p>
                            <p className="text-xs text-slate-500">
                              {formatMealTypeBn(order.mealType)} · {order.quantity} প্লেট
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-num font-semibold">
                            ৳{order.totalPrice}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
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
                              ) : (
                                <Clock className="w-3.5 h-3.5" />
                              )}
                              {formatDeliveryStatusBn(order.deliveryStatus)}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-xs">
                            <span className={order.paymentStatus === 'paid' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                              {order.paymentStatus === 'paid'
                                ? `পরিশোধিত (${formatPaymentMethodBn(order.paymentMethod)})`
                                : 'বকেয়া'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            {order.deliveryStatus === 'pending' && (
                              <button
                                type="button"
                                onClick={() => handleSingleDelivery(order)}
                                className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium rounded-lg cursor-pointer"
                              >
                                ডেলিভারি
                              </button>
                            )}
                            {order.deliveryStatus !== 'cancelled' && order.paymentStatus === 'unpaid' && (
                              <button
                                type="button"
                                onClick={() => handleMarkCashPaid(order)}
                                className="px-2.5 py-1 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg cursor-pointer"
                              >
                                ক্যাশ
                              </button>
                            )}
                            {order.deliveryStatus === 'pending' && (
                              <button
                                type="button"
                                onClick={() => handleAdminCancelOrder(order)}
                                className="text-xs text-rose-700 hover:underline cursor-pointer"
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
              </>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: MENU MANAGEMENT */}
      {activeTab === 'menus' && (
        <section className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">মেনু ব্যবস্থাপনা</h2>
            <div className="flex items-center gap-2">
              {menus.length === 0 && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleSeedDefaultMenus}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-emerald-700 text-emerald-800 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {seeding ? 'যোগ হচ্ছে...' : 'নমুনা ৪টি মেনু'}
                </button>
              )}
              <button
                type="button"
                onClick={openNewMenuEditor}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-xl cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                যোগ করুন
              </button>
            </div>
          </div>

          {menus.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
              <Utensils className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 mb-3">এখনো কোনো মেনু নেই</p>
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedDefaultMenus}
                className="px-4 py-2 bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-xl cursor-pointer"
              >
                {seeding ? 'যোগ হচ্ছে...' : '৪টি নমুনা মেনু যোগ করুন'}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {menus.map((menu) => (
                <div
                  key={menu.id}
                  className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between"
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
                        <span>{formatMealTypeBn(menu.mealType)}</span>
                        <span className={menu.isActive ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                          {menu.isActive ? 'ON' : 'OFF'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900 mb-1">{menu.name}</h3>
                      <p className="text-base font-bold text-slate-900 font-mono-num">৳{menu.price}</p>
                    </div>
                  </div>

                  <div className="px-4 pb-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleMenuActive(menu)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                        menu.isActive
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-100 text-slate-700 border border-slate-300'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      {menu.isActive ? 'অফ করুন' : 'অন করুন'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditMenuEditor(menu)}
                        aria-label="এডিট"
                        className="p-2 border border-slate-300 rounded-xl text-slate-700 cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMenu(menu)}
                        aria-label="মুছুন"
                        className="p-2 border border-rose-200 rounded-xl text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: STUDENTS & BILLING */}
      {activeTab === 'students' && (
        <section className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">শিক্ষার্থী ও বিল</h2>
            <input
              type="month"
              value={billingMonth}
              onChange={(e) => setBillingMonth(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-xl bg-white text-xs sm:text-sm font-mono-num"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-600" />
                শিক্ষার্থী ({students.length})
              </h3>
              <span className="text-xs text-slate-500">{formatMonthLabelBn(billingMonth)}</span>
            </div>

            {studentBillingRows.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">কোনো শিক্ষার্থী নেই।</div>
            ) : (
              <>
                <div className="md:hidden divide-y divide-slate-100">
                  {studentBillingRows.map(({ student, meals, billed, paid, due }) => (
                    <div key={student.uid} className="p-4 space-y-1">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-slate-900">{student.name}</p>
                        <span className="text-xs font-mono-num font-bold text-amber-700">বকেয়া ৳{due}</span>
                      </div>
                      <p className="text-xs text-slate-500 font-mono-num">
                        রুম {student.roomNumber} · {student.mobile}
                      </p>
                      <p className="text-xs text-slate-600 font-mono-num">
                        মিল {meals}টি · বিল ৳{billed} · জমা ৳{paid}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                      <tr>
                        <th className="px-5 py-3 font-semibold">শিক্ষার্থী</th>
                        <th className="px-5 py-3 font-semibold">রুম</th>
                        <th className="px-5 py-3 font-semibold">মোবাইল</th>
                        <th className="px-5 py-3 font-semibold text-right">মিল</th>
                        <th className="px-5 py-3 font-semibold text-right">মোট বিল</th>
                        <th className="px-5 py-3 font-semibold text-right">পরিশোধিত</th>
                        <th className="px-5 py-3 font-semibold text-right">বকেয়া</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentBillingRows.map(({ student, meals, billed, paid, due }) => (
                        <tr key={student.uid}>
                          <td className="px-5 py-3 font-semibold text-slate-900">{student.name}</td>
                          <td className="px-5 py-3 font-mono-num text-slate-700">{student.roomNumber}</td>
                          <td className="px-5 py-3 font-mono-num text-slate-700">{student.mobile}</td>
                          <td className="px-5 py-3 text-right font-mono-num">{meals}</td>
                          <td className="px-5 py-3 text-right font-mono-num">৳{billed}</td>
                          <td className="px-5 py-3 text-right font-mono-num text-emerald-700">৳{paid}</td>
                          <td className="px-5 py-3 text-right font-mono-num font-semibold text-amber-700">
                            ৳{due}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {payments.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  সাম্প্রতিক পেমেন্ট ({payments.length})
                </h3>
              </div>
              <div className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="px-4 sm:px-5 py-3 flex items-center justify-between gap-2 text-xs sm:text-sm"
                  >
                    <div>
                      <p className="font-medium text-slate-900">
                        {p.userName} (রুম <span className="font-mono-num">{p.roomNumber}</span>) · {formatPaymentMethodBn(p.method)}
                      </p>
                      <p className="text-xs text-slate-500 font-mono-num">{p.transactionId}</p>
                    </div>
                    <span className="font-mono-num font-bold text-emerald-700">৳{p.amount}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: SETTINGS */}
      {activeTab === 'settings' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 mb-3">অ্যাডমিন পিন</h2>
            {adminPinSource === 'env' ? (
              <p className="text-xs sm:text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-4">
                পিন সার্ভার এনভায়রনমেন্ট (<span className="font-mono-num">ADMIN_PIN</span>) থেকে পরিচালিত হচ্ছে।
              </p>
            ) : (
              <form onSubmit={handleChangeAdminPin} className="space-y-3">
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  placeholder="বর্তমান অ্যাডমিন পিন"
                  value={currAdminPin}
                  onChange={(e) => setCurrAdminPin(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  placeholder="নতুন অ্যাডমিন পিন"
                  value={newAdminPin}
                  onChange={(e) => setNewAdminPin(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                />
                {pinMsg && (
                  <p
                    className={`text-xs rounded-lg px-3 py-2 border ${
                      pinMsg.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {pinMsg.text}
                  </p>
                )}
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 text-white text-sm font-semibold rounded-xl cursor-pointer"
                >
                  আপডেট
                </button>
              </form>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-700" />
              অ্যাডমিন অনুমোদন
            </h2>
            <form onSubmit={handleAddAdminMember} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="নাম"
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
                <input
                  type="email"
                  required
                  placeholder="ইমেইল"
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>
              <input
                type="text"
                required
                placeholder="Firebase User UID"
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
              />
              {adminMsg && (
                <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {adminMsg}
                </p>
              )}
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                যুক্ত করুন
              </button>
            </form>

            {adminMembers.length > 0 && (
              <div className="border-t border-slate-100 pt-3 space-y-2">
                {adminMembers.map((adm) => (
                  <div key={adm.uid} className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{adm.name} ({adm.email})</span>
                    <button
                      type="button"
                      onClick={() => deleteDoc(doc(db, 'admins', adm.uid))}
                      className="text-rose-700 cursor-pointer"
                    >
                      সরান
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Mobile Sticky Bottom Admin Nav (< md) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 grid grid-cols-4 h-14">
        {(
          [
            ['orders', 'অর্ডার', ClipboardList],
            ['menus', 'মেনু', UtensilsCrossed],
            ['students', 'শিক্ষার্থী', Users],
            ['settings', 'সেটিংস', Settings],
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

      {/* MENU EDITOR MODAL */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-2xl max-w-xl w-full p-5 sm:p-6 my-0 sm:my-8">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                {editingMenu ? 'মেনু আপডেট' : 'নতুন মেনু'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="text-xs font-medium text-slate-500 cursor-pointer"
              >
                বন্ধ
              </button>
            </div>

            <form onSubmit={handleSaveMenu} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.MAX_MENU_NAME}
                  value={menuName}
                  onChange={(e) => setMenuName(e.target.value)}
                  placeholder="মেনুর নাম"
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
                />
                <select
                  value={menuMealType}
                  onChange={(e) => setMenuMealType(e.target.value as MealType)}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  <option value="lunch">দুপুরের খাবার</option>
                  <option value="dinner">রাতের খাবার</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  required
                  min={1}
                  max={BLUEPRINT_LIMITS.MAX_PRICE}
                  value={menuPrice}
                  onChange={(e) => setMenuPrice(e.target.value)}
                  placeholder="মূল্য (৳)"
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm font-mono-num"
                />
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.MAX_DATE_TAG}
                  value={menuDateTag}
                  onChange={(e) => setMenuDateTag(e.target.value)}
                  placeholder="ট্যাগ"
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <textarea
                rows={2}
                maxLength={BLUEPRINT_LIMITS.MAX_MENU_DESC}
                value={menuDesc}
                onChange={(e) => setMenuDesc(e.target.value)}
                placeholder="সংক্ষিপ্ত বিবরণ"
                className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm"
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">ছবি নির্বাচন</span>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1 bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    আপলোড
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleImageFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {PRESET_MEAL_IMAGES.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setMenuImageUrl(preset.url)}
                      className={`aspect-[4/3] rounded-lg overflow-hidden border-2 cursor-pointer ${
                        menuImageUrl === preset.url ? 'border-emerald-700' : 'border-slate-200 opacity-75'
                      }`}
                    >
                      <DishImage
                        src={preset.url}
                        alt={preset.label}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs sm:text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={menuActive}
                  onChange={(e) => setMenuActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                অর্ডার চালু রাখুন (ON)
              </label>

              {menuError && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {menuError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-xl cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={savingMenu}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl cursor-pointer"
                >
                  {savingMenu ? 'সংরক্ষণ...' : 'সংরক্ষণ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
