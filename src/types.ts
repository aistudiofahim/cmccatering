import type { Timestamp } from 'firebase/firestore';

export type MealType = 'lunch' | 'dinner';
export type DeliveryStatus = 'pending' | 'delivered' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid';
export type PaymentMethod = 'none' | 'bkash' | 'nagad' | 'rocket' | 'cash';

// Synchronized verbatim with firebase-blueprint.json constraints
export const BLUEPRINT_LIMITS = {
  UID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  MOBILE_PATTERN: /^[0-9+\-\s]{6,20}$/,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  MONTH_PATTERN: /^[0-9]{4}-[0-9]{2}$/,
  MAX_NAME: 80,
  MAX_MOBILE: 20,
  MAX_ROOM: 20,
  MAX_HOSTEL: 60,
  MAX_MENU_NAME: 100,
  MAX_MENU_DESC: 300,
  MAX_IMAGE_URL: 200000,
  MAX_DATE_TAG: 40,
  MAX_PAYMENT_REF: 60,
  MAX_PRICE: 5000,
  MAX_QUANTITY: 10,
} as const;

export interface UserProfile {
  uid: string;
  name: string;
  mobile: string;
  roomNumber: string;
  hostelBlock: string;
  pinHash: string;
  email?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AdminMember {
  uid: string;
  email: string;
  name: string;
  addedBy: string;
  createdAt?: Timestamp | null;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  mealType: MealType;
  price: number;
  imageUrl: string;
  isActive: boolean;
  dateTag: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface MealOrder {
  id: string;
  userId: string;
  userName: string;
  userMobile: string;
  roomNumber: string;
  hostelBlock: string;
  menuId: string;
  menuName: string;
  mealType: MealType;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  orderDate: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  deliveryStatus: DeliveryStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  paymentRef: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface BillPayment {
  id: string;
  userId: string;
  userName: string;
  roomNumber: string;
  amount: number;
  method: Exclude<PaymentMethod, 'none'>;
  transactionId: string;
  monthKey: string;
  orderIds: string[];
  createdAt?: Timestamp | null;
}
