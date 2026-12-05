# Pardais Party Firestore Security Specification

## 1. Data Invariants

1. **Owner-Only PII Isolation**: Documents under `/ppUsers/{userId}` contain `email` and `dateOfBirth` (PII). Only the authenticated, non-anonymous user whose `request.auth.uid == userId` may `get`, `create`, or `update` their own profile document. `list` and `delete` are denied.
2. **Identity Integrity**: On `create`, `incoming().uid == request.auth.uid`, `userId == request.auth.uid`, and `incoming().accountStatus == 'active'`. On `update`, `uid`, `email`, `accountStatus`, and `createdAt` are immutable.
3. **Strict Schema & Bounds**: Every string field is strictly type- and size-bounded to match `firebase-blueprint.json` (`displayName <= 120`, `username <= 60`, `email <= 256`, `photoURL <= 2048`, `photoKey <= 512`, `coverURL <= 2048`, `coverKey <= 512`, `bio <= 500`, `dateOfBirth <= 32`). Shadow/ghost fields (such as `isAdmin`, `role`, `coinBalance`, `earningDiamonds`) are strictly rejected.
4. **Temporal Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
5. **Default Deny**: All other paths match `/{document=**}` and are denied for read and write.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)

1. **Unauthenticated Read**: `GET /ppUsers/userA` with `auth == null`.
2. **Cross-User PII Read**: `GET /ppUsers/userB` authenticated as `userA`.
3. **Collection Scraping List**: `LIST /ppUsers` authenticated as `userA`.
4. **Anonymous Account Write**: `CREATE /ppUsers/userA` where `auth.token.firebase.sign_in_provider == 'anonymous'`.
5. **Identity Spoofing on Create**: `CREATE /ppUsers/userA` with `{ uid: "userB", ... }`.
6. **Self-Assigned Privilege / Shadow Field on Create**: `CREATE /ppUsers/userA` including `{ isAdmin: true, coinBalance: 9999999 }`.
7. **Shadow Field Update**: `UPDATE /ppUsers/userA` adding `{ role: "admin" }`.
8. **Immutable Field Tampering**: `UPDATE /ppUsers/userA` changing `uid`, `email`, `accountStatus`, or `createdAt`.
9. **Client-Forged Timestamp**: `CREATE /ppUsers/userA` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
10. **Value Poisoning (Type/Size Overflow)**: `UPDATE /ppUsers/userA` with `displayName: "A".repeat(500)` or `bio: 12345`.
11. **Path ID Poisoning**: `CREATE /ppUsers/bad..id$chars` with invalid characters or length > 128.
12. **Unauthorized Delete or Unknown Collection Write**: `DELETE /ppUsers/userA` or `CREATE /ppWalletTransactions/tx1` from client SDK.
