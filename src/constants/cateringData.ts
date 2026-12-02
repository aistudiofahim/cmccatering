import type { DeliveryStatus, MealType, PaymentMethod, PaymentStatus } from '../types';

export const HERO_DINING_IMAGE = '/src/assets/images/hero_cmc_dining_1796185013810.jpg';

export const PRESET_MEAL_IMAGES = [
  {
    label: 'চিকেন মোরগ পোলাও / বিরিয়ানি',
    url: '/src/assets/images/meal_chicken_biryani_1796185014280.jpg',
  },
  {
    label: 'রুই মাছের ঝোল, ডাল ও আলু ভর্তা',
    url: '/src/assets/images/meal_fish_curry_1796185014682.jpg',
  },
  {
    label: 'চট্টগ্রামের ঐতিহ্যবাহী কালা ভুনা ও পরোটা',
    url: '/src/assets/images/meal_beef_bhuna_1796185015146.jpg',
  },
  {
    label: 'ডিম ভুনা, সবজি ও ডাল থালি',
    url: '/src/assets/images/meal_egg_thali_1796185016963.jpg',
  },
  {
    label: 'হোস্টেল স্পেশাল চিকেন কারি ও ভাত',
    url: '/src/assets/images/hero_cmc_dining_1796185013810.jpg',
  },
];

export const CMC_HOSTEL_BLOCKS = [
  'শাহ আলম বীর উত্তম ছাত্রাবাস (প্রধান হোস্টেল)',
  'হলিমা-রোকেয়া ছাত্রীনিবাস',
  'আনোয়ার হোসেন ছাত্রাবাস',
  'ইন্টার্নি ডক্টরস হোস্টেল',
  'পিজি ও ডাঃ কোয়ার্টার্স হোস্টেল',
];

export const DEFAULT_SEED_MENUS = [
  {
    name: 'চিকেন মোরগ পোলাও স্পেশাল',
    description: 'সুগন্ধি কালিজিরা চাল, দেশি মুরগির রোস্ট, ডিম, বেরেস্তা ও শসা-গাজরের সালাদ।',
    mealType: 'lunch' as MealType,
    price: 130,
    imageUrl: '/src/assets/images/meal_chicken_biryani_1796185014280.jpg',
    isActive: true,
    dateTag: 'দুপুরের স্পেশাল',
  },
  {
    name: 'রুই মাছের ঝোল, মসুর ডাল ও ভর্তা',
    description: 'মিনিকেট সাদা ভাত, আলু দিয়ে তাজা রুই মাছের ঝোল, ঘন ডাল ও সরিষার তেলে আলু ভর্তা।',
    mealType: 'lunch' as MealType,
    price: 95,
    imageUrl: '/src/assets/images/meal_fish_curry_1796185014682.jpg',
    isActive: true,
    dateTag: 'প্রতিদিনের মিল',
  },
  {
    name: 'চট্টগ্রামের কালা ভুনা, পরোটা ও ভাত',
    description: 'চট্টগ্রামের ঐতিহ্যবাহী মশলায় ধীর আঁচে রান্না গরুর কালা ভুনা, ২ পিস পরোটা ও সাদা ভাত।',
    mealType: 'dinner' as MealType,
    price: 150,
    imageUrl: '/src/assets/images/meal_beef_bhuna_1796185015146.jpg',
    isActive: true,
    dateTag: 'রাতের স্পেশাল',
  },
  {
    name: 'ডিম ভুনা, মিক্সড সবজি ও ডাল থালি',
    description: 'গরম সাদা ভাত, ২টি হাঁস/মুরগির ডিম ভুনা, মৌসুমি সবজি ভাজি ও পাতলা ডাল।',
    mealType: 'dinner' as MealType,
    price: 75,
    imageUrl: '/src/assets/images/meal_egg_thali_1796185016963.jpg',
    isActive: true,
    dateTag: 'সাশ্রয়ী মিল',
  },
];

export function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentMonthKey(): string {
  return getTodayDateStr().slice(0, 7);
}

export function formatMealTypeBn(type: MealType): string {
  return type === 'lunch' ? 'দুপুরের খাবার' : 'রাতের খাবার';
}

export function formatDeliveryStatusBn(status: DeliveryStatus): string {
  switch (status) {
    case 'delivered':
      return 'ডেলিভারি সম্পন্ন';
    case 'cancelled':
      return 'বাতিল';
    default:
      return 'প্রস্তুত হচ্ছে';
  }
}

export function formatPaymentStatusBn(status: PaymentStatus): string {
  return status === 'paid' ? 'পরিশোধিত' : 'বকেয়া';
}

export function formatPaymentMethodBn(method: PaymentMethod): string {
  switch (method) {
    case 'bkash':
      return 'বিকাশ';
    case 'nagad':
      return 'নগদ';
    case 'rocket':
      return 'রকেট';
    case 'cash':
      return 'নগদ ক্যাশ';
    default:
      return 'অপরিশোধিত';
  }
}

export function formatMonthLabelBn(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const months: Record<string, string> = {
    '01': 'জানুয়ারি',
    '02': 'ফেব্রুয়ারি',
    '03': 'মার্চ',
    '04': 'এপ্রিল',
    '05': 'মে',
    '06': 'জুন',
    '07': 'জুলাই',
    '08': 'আগস্ট',
    '09': 'সেপ্টেম্বর',
    '10': 'অক্টোবর',
    '11': 'নভেম্বর',
    '12': 'ডিসেম্বর',
  };
  return `${months[m] || m} ${y}`;
}

export function formatDateBn(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}
