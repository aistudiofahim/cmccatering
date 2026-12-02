import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Edit3,
  Plus,
  Power,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Utensils,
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
  // Orders & Delivery View State
  const [selectedDate, setSelectedDate] = useState(getTodayDateStr());
  const [mealFilter, setMealFilter] = useState<'all' | MealType>('all');
  const [batchWorking, setBatchWorking] = useState<MealType | null>(null);
  const [actionBanner, setActionBanner] = useState<string>('');

  // Manual Order Form
  const [manualOpen, setManualOpen] = useState(false);
  const [manualStudentUid, setManualStudentUid] = useState('');
  const [manualMenuId, setManualMenuId] = useState('');
  const [manualQty, setManualQty] = useState(1);
  const [addingManual, setAddingManual] = useState(false);

  // Menu Editor State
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

  // Student Billing Month
  const [billingMonth, setBillingMonth] = useState(getCurrentMonthKey());

  // Settings: Admin PIN change & Add Admin
  const [currAdminPin, setCurrAdminPin] = useState('');
  const [newAdminPin, setNewAdminPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [adminMsg, setAdminMsg] = useState('');

  // --- Computed Order Stats for Selected Date ---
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

  // --- Batch Delivery Completion ---
  const handleBatchCompleteDelivery = async (mealType: MealType) => {
    const targets = mealType === 'lunch' ? lunchPendingOrders : dinnerPendingOrders;
    if (targets.length === 0) return;

    setBatchWorking(mealType);
    setActionBanner('');
    try {
      // Chunk into 450 docs per Firestore writeBatch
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
        `${formatDateBn(selectedDate)} তারিখের ${formatMealTypeBn(mealType)}-এর ${targets.length}টি অর্ডার একসাথে ডেলিভারি সম্পন্ন করা হয়েছে। শিক্ষার্থীরা এখন তাদের ড্যাশবোর্ডে দেখতে পারবেন।`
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
      setActionBanner(`${student.name} (রুম ${student.roomNumber})-এর জন্য ${menu.name} অর্ডার যোগ করা হয়েছে।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'orders');
    } finally {
      setAddingManual(false);
    }
  };

  // --- Menu Management Handlers ---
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
      setMenuError('মূল্য ১ থেকে ৫০০০ টাকার মধ্যে হতে হবে।');
      return;
    }
    if (menuImageUrl && !isSafeImageUrl(menuImageUrl)) {
      setMenuError('অনুগ্রহ করে সঠিক ছবির URL বা ফাইল নির্বাচন করুন।');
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

  // --- Student Billing Aggregation ---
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

  // --- Admin Settings Handlers ---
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
        setPinMsg({ type: 'err', text: data.error || 'পিন পরিবর্তন করা যায়নি।' });
        return;
      }
      setCurrAdminPin('');
      setNewAdminPin('');
      setPinMsg({ type: 'ok', text: 'অ্যাডমিন পিন সফলভাবে আপডেট হয়েছে।' });
    } catch {
      setPinMsg({ type: 'err', text: 'সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে।' });
    }
  };

  const handleAddAdminMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminMsg('');
    const uid = newAdminUid.trim();
    const email = newAdminEmail.trim();
    const name = newAdminName.trim();
    if (!BLUEPRINT_LIMITS.UID_PATTERN.test(uid) || !email || !name) {
      setAdminMsg('সঠিক UID, ইমেইল ও নাম লিখুন।');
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
      setAdminMsg('নতুন অ্যাডমিন যুক্ত করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
    }
  };

  const activeMenus = useMemo(() => menus.filter((m) => m.isActive), [menus]);

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">
      {/* Admin Workspace Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-emerald-700">
            চট্টগ্রাম মেডিকেল কলেজ · ক্যাটারিং অ্যাডমিন কন্ট্রোল
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            হোস্টেল কিচেন, মেনু ও ডেলিভারি প্যানেল
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={openNewMenuEditor}
            className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            নতুন মেনু যোগ করুন
          </button>
          <button
            type="button"
            onClick={onLockAdmin}
            className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg cursor-pointer whitespace-nowrap"
          >
            অ্যাডমিন লক
          </button>
        </div>
      </div>

      {/* Mobile Tab Switcher */}
      <div className="flex md:hidden items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
        {(
          [
            ['orders', 'অর্ডার ও ডেলিভারি'],
            ['menus', 'মেনু ব্যবস্থাপনা'],
            ['students', 'শিক্ষার্থী ও বিল'],
            ['settings', 'সেটিংস'],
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

      {/* TAB 1: ORDERS TALLY & BATCH DELIVERY */}
      {activeTab === 'orders' && (
        <section className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="admin-order-date" className="text-sm font-medium text-slate-700">
                তারিখ:
              </label>
              <input
                id="admin-order-date"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-sm font-mono-num"
              />

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    ['all', 'সব মিল'],
                    ['lunch', 'দুপুরের খাবার'],
                    ['dinner', 'রাতের খাবার'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMealFilter(key)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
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
                className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium rounded-lg cursor-pointer whitespace-nowrap w-fit"
              >
                + শিক্ষার্থীর অর্ডার এন্ট্রি
              </button>
            )}
          </div>

          {manualOpen && (
            <form
              onSubmit={handleCreateManualOrder}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-4 items-end"
            >
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">শিক্ষার্থী (রুম)</label>
                <select
                  value={manualStudentUid}
                  onChange={(e) => setManualStudentUid(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  {students.map((s) => (
                    <option key={s.uid} value={s.uid}>
                      রুম {s.roomNumber} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">সক্রিয় মেনু</label>
                <select
                  value={manualMenuId}
                  onChange={(e) => setManualMenuId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  {activeMenus.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({formatMealTypeBn(m.mealType)} · ৳{m.price})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">পরিমাণ</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={manualQty}
                  onChange={(e) => setManualQty(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={addingManual}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {addingManual ? 'যোগ হচ্ছে...' : 'অর্ডার যোগ করুন'}
                </button>
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="px-3 py-2 border border-slate-300 text-slate-600 text-sm rounded-lg cursor-pointer"
                >
                  বন্ধ
                </button>
              </div>
            </form>
          )}

          {actionBanner && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-sm">
              {actionBanner}
            </div>
          )}

          {/* 4-Column Kitchen Production KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">মোট প্লেট ({formatDateBn(selectedDate)})</p>
              <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1">
                {kitchenTally.totalPlates} প্লেট
              </p>
              <p className="text-xs text-slate-600 mt-1.5 font-mono-num">
                মোট বিক্রয় মূল্য: ৳{kitchenTally.totalRevenue}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">দুপুরের খাবার অর্ডার</p>
                <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1">
                  {kitchenTally.lunchPlates} প্লেট
                </p>
              </div>
              <button
                type="button"
                disabled={lunchPendingOrders.length === 0 || batchWorking !== null}
                onClick={() => handleBatchCompleteDelivery('lunch')}
                className="mt-3 w-full px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {batchWorking === 'lunch'
                  ? 'ডেলিভারি আপডেট হচ্ছে...'
                  : lunchPendingOrders.length > 0
                  ? `একসাথে দুপুরের ডেলিভারি কমপ্লিট (${lunchPendingOrders.length}টি)`
                  : 'দুপুরের সব ডেলিভারি সম্পন্ন'}
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">রাতের খাবার অর্ডার</p>
                <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1">
                  {kitchenTally.dinnerPlates} প্লেট
                </p>
              </div>
              <button
                type="button"
                disabled={dinnerPendingOrders.length === 0 || batchWorking !== null}
                onClick={() => handleBatchCompleteDelivery('dinner')}
                className="mt-3 w-full px-3 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {batchWorking === 'dinner'
                  ? 'ডেলিভারি আপডেট হচ্ছে...'
                  : dinnerPendingOrders.length > 0
                  ? `একসাথে রাতের ডেলিভারি কমপ্লিট (${dinnerPendingOrders.length}টি)`
                  : 'রাতের সব ডেলিভারি সম্পন্ন'}
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">চালু মেনু সংখ্যা</p>
              <p className="text-2xl font-bold text-emerald-700 font-mono-num mt-1">
                {activeMenus.length} / {menus.length}
              </p>
              <button
                type="button"
                onClick={() => onTabChange('menus')}
                className="mt-3 text-xs font-semibold text-slate-700 hover:text-slate-900 underline cursor-pointer"
              >
                মেনু অন/অফ নিয়ন্ত্রণ করুন →
              </button>
            </div>
          </div>

          {/* Item-wise Kitchen Prep Tally */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                আইটেম অনুযায়ী মোট অর্ডারের পরিমাণ (কিচেন প্রস্তুতি তালিকা)
              </h2>
              <span className="text-xs text-slate-500 font-mono-num">
                {formatDateBn(selectedDate)}
              </span>
            </div>

            {kitchenTally.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                এই তারিখে এখনো কোনো খাবারের অর্ডার আসেনি।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3 font-semibold">মিলের সময়</th>
                      <th className="px-5 py-3 font-semibold">মেনু নাম</th>
                      <th className="px-5 py-3 font-semibold text-right">মোট অর্ডার (প্লেট)</th>
                      <th className="px-5 py-3 font-semibold text-right">ডেলিভারি বাকি</th>
                      <th className="px-5 py-3 font-semibold text-right">ডেলিভারি সম্পন্ন</th>
                      <th className="px-5 py-3 font-semibold text-right">মোট মূল্য</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {kitchenTally.items.map((row) => (
                      <tr key={`${row.mealType}-${row.menuName}`}>
                        <td className="px-5 py-3 text-slate-700 whitespace-nowrap">
                          {formatMealTypeBn(row.mealType)}
                        </td>
                        <td className="px-5 py-3 font-semibold text-slate-900">
                          {row.menuName}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num font-bold text-slate-900">
                          {row.totalQty}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num text-amber-700">
                          {row.pendingQty}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num text-emerald-700">
                          {row.deliveredQty}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-num font-medium text-slate-900">
                          ৳{row.revenue}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Room-by-Room Order & Delivery Sheet */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                রুম ও শিক্ষার্থীভিত্তিক অর্ডার তালিকা ({visibleOrders.length})
              </h2>
            </div>

            {visibleOrders.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                নির্বাচিত ফিল্টারে কোনো অর্ডার নেই।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold">রুম ও শিক্ষার্থী</th>
                      <th className="px-4 py-3 font-semibold">মিল ও মেনু</th>
                      <th className="px-4 py-3 font-semibold text-right">পরিমাণ ও বিল</th>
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
                          <p className="text-xs text-slate-500 font-mono-num">
                            {order.userMobile} · {order.hostelBlock}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{order.menuName}</p>
                          <p className="text-xs text-slate-500">{formatMealTypeBn(order.mealType)}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num whitespace-nowrap">
                          <p className="font-semibold text-slate-900">৳{order.totalPrice}</p>
                          <p className="text-xs text-slate-500">{order.quantity} প্লেট</p>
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
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              order.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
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
                              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium rounded-md cursor-pointer"
                            >
                              ডেলিভারি দিন
                            </button>
                          )}
                          {order.deliveryStatus !== 'cancelled' && order.paymentStatus === 'unpaid' && (
                            <button
                              type="button"
                              onClick={() => handleMarkCashPaid(order)}
                              className="px-2.5 py-1 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
                            >
                              ক্যাশ রিসিভ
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
            )}
          </div>
        </section>
      )}

      {/* TAB 2: MENU MANAGEMENT WITH PHOTO & ON/OFF TOGGLE */}
      {activeTab === 'menus' && (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                মেনু আপডেট ও অর্ডার অন/অফ নিয়ন্ত্রণ
              </h2>
              <p className="text-sm text-slate-600">
                ছবিসহ মেনু যোগ বা পরিবর্তন করুন। মেনু চালু (ON) থাকলেই শিক্ষার্থীরা অর্ডার করতে পারবেন।
              </p>
            </div>
            <div className="flex items-center gap-3">
              {menus.length === 0 && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleSeedDefaultMenus}
                  className="inline-flex items-center gap-1.5 px-4 py-2 border border-emerald-700 text-emerald-800 hover:bg-emerald-50 text-sm font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-4 h-4" />
                  {seeding ? 'যোগ হচ্ছে...' : 'নমুনা ৪টি মেনু যোগ করুন'}
                </button>
              )}
              <button
                type="button"
                onClick={openNewMenuEditor}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                নতুন মেনু
              </button>
            </div>
          </div>

          {menus.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Utensils className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <p className="text-base font-semibold text-slate-900 mb-1">
                এখনো কোনো মেনু তৈরি করা হয়নি
              </p>
              <p className="text-sm text-slate-600 mb-5">
                আপনি নিজে ছবিসহ নতুন মেনু যোগ করতে পারেন অথবা নমুনা ৪টি মেনু এক ক্লিকে যোগ করতে পারেন।
              </p>
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedDefaultMenus}
                className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                {seeding ? 'যোগ হচ্ছে...' : 'CMC হোস্টেলের ৪টি নমুনা মেনু যোগ করুন'}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {menus.map((menu) => (
                <div
                  key={menu.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between"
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
                          {menu.isActive ? 'ON (অর্ডার চালু)' : 'OFF (বন্ধ)'}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 mb-1">
                        {menu.name}
                      </h3>
                      <p className="text-sm text-slate-600 line-clamp-2 mb-3">
                        {menu.description}
                      </p>
                      <p className="text-lg font-bold text-slate-900 font-mono-num">
                        ৳{menu.price}
                      </p>
                    </div>
                  </div>

                  <div className="px-5 pb-5 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleMenuActive(menu)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        menu.isActive
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      {menu.isActive ? 'অফ (OFF) করুন' : 'অন (ON) করুন'}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditMenuEditor(menu)}
                        aria-label="মেনু এডিট করুন"
                        className="p-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMenu(menu)}
                        aria-label="মেনু মুছুন"
                        className="p-2 border border-rose-200 rounded-lg text-rose-700 hover:bg-rose-50 cursor-pointer"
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

      {/* TAB 3: STUDENTS & MONTHLY BILLING */}
      {activeTab === 'students' && (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                নিবন্ধিত শিক্ষার্থী ও মাসিক বিল লেজার
              </h2>
              <p className="text-sm text-slate-600">
                প্রতিটি শিক্ষার্থীর রুম নম্বর, মোবাইল, মোট মিল ও বকেয়া হিসাব।
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="admin-bill-month" className="text-sm font-medium text-slate-700">
                মাস:
              </label>
              <input
                id="admin-bill-month"
                type="month"
                value={billingMonth}
                onChange={(e) => setBillingMonth(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-sm font-mono-num"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-600" />
                শিক্ষার্থী তালিকা ({students.length})
              </h3>
              <span className="text-xs text-slate-500">
                {formatMonthLabelBn(billingMonth)}
              </span>
            </div>
            {studentBillingRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                এখনো কোনো শিক্ষার্থী প্রোফাইল নিবন্ধিত হয়নি।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 text-xs border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3 font-semibold">শিক্ষার্থী</th>
                      <th className="px-5 py-3 font-semibold">রুম ও হোস্টেল</th>
                      <th className="px-5 py-3 font-semibold">মোবাইল</th>
                      <th className="px-5 py-3 font-semibold text-right">মিল সংখ্যা</th>
                      <th className="px-5 py-3 font-semibold text-right">মোট বিল</th>
                      <th className="px-5 py-3 font-semibold text-right">পরিশোধিত</th>
                      <th className="px-5 py-3 font-semibold text-right">বকেয়া</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {studentBillingRows.map(({ student, meals, billed, paid, due }) => (
                      <tr key={student.uid} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-semibold text-slate-900">{student.name}</td>
                        <td className="px-5 py-3 text-slate-700">
                          রুম <span className="font-mono-num">{student.roomNumber}</span> · {student.hostelBlock}
                        </td>
                        <td className="px-5 py-3 font-mono-num text-slate-700">{student.mobile}</td>
                        <td className="px-5 py-3 text-right font-mono-num text-slate-900">{meals}</td>
                        <td className="px-5 py-3 text-right font-mono-num text-slate-900">৳{billed}</td>
                        <td className="px-5 py-3 text-right font-mono-num text-emerald-700">৳{paid}</td>
                        <td className="px-5 py-3 text-right font-mono-num font-semibold text-amber-700">
                          ৳{due}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* All Payment Transactions */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                সাম্প্রতিক পেমেন্ট লেনদেন ({payments.length})
              </h3>
            </div>
            {payments.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।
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
                        {p.userName} (রুম <span className="font-mono-num">{p.roomNumber}</span>) · {formatPaymentMethodBn(p.method)}
                      </p>
                      <p className="text-xs text-slate-500 font-mono-num">
                        TrxID: {p.transactionId} · {p.orderIds.length}টি অর্ডার
                      </p>
                    </div>
                    <span className="font-mono-num font-bold text-emerald-700">৳{p.amount}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 4: ADMIN PIN & ACCESS SETTINGS */}
      {activeTab === 'settings' && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-lg font-bold text-slate-900 mb-1">
              অ্যাডমিন পিন নিরাপত্তা
            </h2>
            <p className="text-sm text-slate-600 mb-5">
              অ্যাডমিন প্যানেলের জন্য ব্যবহৃত আলাদা পিন এখান থেকে পরিবর্তন করতে পারবেন।
            </p>

            {adminPinSource === 'env' ? (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700">
                অ্যাডমিন পিন বর্তমানে সার্ভার এনভায়রনমেন্ট (<span className="font-mono-num">ADMIN_PIN</span>) থেকে নিয়ন্ত্রিত হচ্ছে। পরিবর্তন করতে AI Studio Secrets প্যানেল ব্যবহার করুন।
              </div>
            ) : (
              <form onSubmit={handleChangeAdminPin} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    বর্তমান অ্যাডমিন পিন
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    value={currAdminPin}
                    onChange={(e) => setCurrAdminPin(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    নতুন অ্যাডমিন পিন (৪-১২ ডিজিট)
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    value={newAdminPin}
                    onChange={(e) => setNewAdminPin(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>
                {pinMsg && (
                  <p
                    className={`text-sm rounded-lg px-3 py-2 border ${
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
                  className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  অ্যাডমিন পিন আপডেট করুন
                </button>
              </form>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2 mb-1">
                <Shield className="w-5 h-5 text-emerald-700" />
                অনুমোদিত অ্যাডমিন তালিকা
              </h2>
              <p className="text-sm text-slate-600">
                ক্যাটারিং পরিচালনার জন্য অতিরিক্ত ম্যানেজার বা অ্যাডমিন অনুমোদন করুন।
              </p>
            </div>

            <form onSubmit={handleAddAdminMember} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="অ্যাডমিনের নাম"
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
                <input
                  type="email"
                  required
                  placeholder="ইমেইল"
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <input
                type="text"
                required
                placeholder="Firebase User UID"
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
              />
              {adminMsg && (
                <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {adminMsg}
                </p>
              )}
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                অ্যাডমিন যুক্ত করুন
              </button>
            </form>

            {adminMembers.length > 0 && (
              <div className="border-t border-slate-200 pt-4 space-y-2">
                {adminMembers.map((adm) => (
                  <div
                    key={adm.uid}
                    className="flex items-center justify-between gap-3 text-sm py-1.5"
                  >
                    <div>
                      <p className="font-medium text-slate-900">{adm.name}</p>
                      <p className="text-xs text-slate-500 font-mono-num">{adm.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteDoc(doc(db, 'admins', adm.uid))}
                      className="text-xs text-rose-700 hover:underline cursor-pointer"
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

      {/* MENU CREATE / EDIT MODAL */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 my-8">
            <div className="flex items-center justify-between gap-4 mb-5">
              <h3 className="text-lg font-bold text-slate-900">
                {editingMenu ? 'মেনু আপডেট করুন' : 'নতুন মেনু যোগ করুন'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="text-sm text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>

            <form onSubmit={handleSaveMenu} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    মেনুর নাম
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.MAX_MENU_NAME}
                    value={menuName}
                    onChange={(e) => setMenuName(e.target.value)}
                    placeholder="যেমন: চট্টগ্রামের কালা ভুনা ও ভাত"
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    মিলের সময়
                  </label>
                  <select
                    value={menuMealType}
                    onChange={(e) => setMenuMealType(e.target.value as MealType)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="lunch">দুপুরের খাবার (Lunch)</option>
                    <option value="dinner">রাতের খাবার (Dinner)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    মূল্য (টাকা)
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={BLUEPRINT_LIMITS.MAX_PRICE}
                    value={menuPrice}
                    onChange={(e) => setMenuPrice(e.target.value)}
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    মেনু ট্যাগ / তারিখ লেবেল
                  </label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.MAX_DATE_TAG}
                    value={menuDateTag}
                    onChange={(e) => setMenuDateTag(e.target.value)}
                    placeholder="আজকের স্পেশাল"
                    className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  খাবারের বিবরণ
                </label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.MAX_MENU_DESC}
                  value={menuDesc}
                  onChange={(e) => setMenuDesc(e.target.value)}
                  placeholder="খাবারের আইটেমসমূহ লিখুন..."
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>

              {/* Photo Selection: Upload, Preset Gallery, or URL */}
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-medium text-slate-700">
                    খাবারের ছবি (আপলোড করুন বা গ্যালারি থেকে বেছে নিন)
                  </label>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    ডিভাইস থেকে ছবি আপলোড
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
                      title={preset.label}
                      className={`aspect-[4/3] rounded-lg overflow-hidden border-2 cursor-pointer transition-all ${
                        menuImageUrl === preset.url
                          ? 'border-emerald-700 ring-2 ring-emerald-200'
                          : 'border-slate-200 opacity-80 hover:opacity-100'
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

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center pt-1">
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={menuImageUrl.startsWith('data:image/') ? '[আপলোডকৃত ছবি সংযুক্ত রয়েছে]' : menuImageUrl}
                      onChange={(e) => setMenuImageUrl(e.target.value)}
                      placeholder="অথবা ছবির HTTPS লিংক দিন..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                  </div>
                  <div className="aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                    <DishImage
                      src={menuImageUrl}
                      alt={menuName || 'মেনু প্রিভিউ'}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <input
                  id="menu-active-toggle"
                  type="checkbox"
                  checked={menuActive}
                  onChange={(e) => setMenuActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                <label htmlFor="menu-active-toggle" className="text-sm font-medium text-slate-800">
                  মেনু চালু রাখুন (ON থাকলে শিক্ষার্থীরা অর্ডার করতে পারবেন)
                </label>
              </div>

              {menuError && (
                <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {menuError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={savingMenu}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {savingMenu ? 'সংরক্ষণ হচ্ছে...' : editingMenu ? 'মেনু আপডেট করুন' : 'মেনু সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
