# Security Specification — CMC Hostel Catering

## 1. Data Invariants
1. **Profile Isolation**: A student profile at `/users/{userId}` can only be read, created, or updated by `request.auth.uid == userId` or an authorized Admin. No blanket user listing is allowed for students.
2. **No Self-Role Escalation**: `/users/{userId}` does not contain a `role` or `isAdmin` field; admin authorization is strictly verified via `request.auth.token.email == 'fahiim.shahriiar@gmail.com' && request.auth.token.email_verified == true` or existence in `/admins/{uid}`.
3. **Active Menu Enforcement**: Students can only create an order in `/orders/{orderId}` when the referenced `/menus/{menuId}` exists, `isActive == true`, `unitPrice == menu.price`, `mealType == menu.mealType`, and `totalPrice == unitPrice * quantity`.
4. **Order Integrity & Terminal Delivery Lock**: Students create orders strictly with `deliveryStatus == 'pending'` and `paymentStatus == 'unpaid'`. Students can only cancel a `'pending'` order or pay an `'unpaid'` order; only Admins can mark `deliveryStatus == 'delivered'`. Once `deliveryStatus == 'delivered'` or `'cancelled'`, non-admin users cannot alter `deliveryStatus`.
5. **Immutable Audit Fields**: `uid`, `userId`, `createdAt`, `menuId`, `unitPrice`, `totalPrice`, `orderDate`, and `monthKey` are immutable after creation.
6. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read/write**: Any operation with `request.auth == null`.
2. **Unverified email write**: Signed-in user with `email_verified: false` attempting to create `/users/{uid}` or `/orders/{orderId}`.
3. **PII Snooping (`get` / `list`)**: Student A requesting `get(/users/studentB)` or `list(/users)` or `list(/orders)` without `where('userId', '==', studentA.uid)`.
4. **Shadow Field Injection on User Create**: Creating `/users/{uid}` with extra field `isAdmin: true` or `role: 'admin'`.
5. **Self-Admin Escalation**: Student attempting to create `/admins/{uid}`.
6. **Non-Admin Menu Tampering**: Student attempting to create/update/toggle `/menus/{menuId}`.
7. **Ordering Inactive (OFF) Menu**: Student creating an order referencing a menu with `isActive: false`.
8. **Price Tampering on Order**: Student creating an order with `unitPrice: 1` when `/menus/{menuId}.price == 120`.
9. **Fake Delivery Completion**: Student updating their own order's `deliveryStatus` to `'delivered'`.
10. **Cancelled Order Reactivation**: Student updating a `'cancelled'` or `'delivered'` order back to `'pending'`.
11. **Oversized String / Resource Poisoning**: Injecting a 2000-char string into `roomNumber` or `orderId` (`isValidId` guard).
12. **Client Timestamp Forgery**: Creating `/orders/{orderId}` with a backdated `createdAt` not equal to `request.time`.
