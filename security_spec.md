# Sentinel Chart Terminal — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Owner Isolation & PII Segregation**:
   - Every user profile document at `/users/{userId}` belongs strictly to `request.auth.uid == userId` and contains **no PII** (only `uid`, `displayName`, optional `username`, optional `photoURL`, `createdAt`, `updatedAt`).
   - Sensitive PII (`email`, encrypted Bybit credentials `bybit_vault` / `bybit_vault_2`, and `bybit_account_names`) is strictly isolated in `/users/{userId}/private/{docId}` and is readable/writable exclusively by the verified owner (`request.auth.uid == userId`).
   - Listing `/users` or `/users/{userId}/private` is forbidden (`allow list: if false`).
2. **Master Gate (Relational Sync)**:
   - No subcollection record (`workspaces`, `notes`, `alerts`, `private`) may be created or updated unless the parent `/users/{userId}` document exists (`exists(/databases/$(database)/documents/users/$(userId))`).
3. **Verified Identity & Anti-Spoofing**:
   - All write operations require `request.auth != null && request.auth.token.email_verified == true`.
   - Every document's `uid` field MUST match `request.auth.uid` on create and remain immutable on update (`incoming().uid == existing().uid`).
4. **Strict Schema & Temporal Integrity**:
   - All writes pass a standalone `isValid[Entity](incoming())` helper enforcing `hasAll` + `hasOnly` (preventing shadow fields), strict types, regex patterns, bounded string `.size()`, and bounded array `.size() <= 200` with first-element type validation.
   - `createdAt` must equal `request.time` on create (when present) and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
5. **Action-Based Updates & Secure List Queries**:
   - Every `allow update` validates `isValid[Entity](incoming())` first and constrains changed keys via `incoming().diff(existing()).affectedKeys().hasOnly([...])`.
   - Every `allow list` on subcollections explicitly validates `isOwner(userId) && resource.data.uid == request.auth.uid` without calling `get()` or `exists()`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Email Write**: Creating `/users/u1` when `auth.token.email_verified === false`. -> MUST DENY.
2. **Identity Spoofing on Create**: Creating `/users/u1/notes/n1` with `{ uid: "victim_uid", ... }`. -> MUST DENY.
3. **Cross-User PII Blanket Read**: Reading `/users/victim_uid/private/info` as authenticated user `attacker_uid`. -> MUST DENY.
4. **Shadow Field Injection on Create**: Creating `/users/u1` with extra ghost field `isAdmin: true`. -> MUST DENY.
5. **Shadow Update Injection**: Updating `/users/u1/notes/n1` with undeclared key `role: "admin"`. -> MUST DENY.
6. **ID Poisoning Attack**: Writing `/users/u1/notes/<200-char-id>` or invalid characters (`../evil`). -> MUST DENY.
7. **Orphaned Subcollection Write (Master Gate Bypass)**: Creating `/users/u1/notes/n1` when parent `/users/u1` does not exist. -> MUST DENY.
8. **Client-Forged Timestamp**: Creating `/users/u1/notes/n1` with client timestamp != `request.time`. -> MUST DENY.
9. **Immutable Field Tampering (`createdAt` / `uid`)**: Updating `/users/u1/notes/n1` and mutating `createdAt` or `uid`. -> MUST DENY.
10. **Array Exhaustion / Denial of Wallet**: Creating `/users/u1/workspaces/default` with `watchlistSymbols` containing 205 entries (> 200 max). -> MUST DENY.
11. **Value Poisoning on Allowlisted Key**: Updating `/users/u1/alerts/a1` field `active` with string `"yes"` instead of boolean. -> MUST DENY.
12. **Unauthorized List Scraping**: Listing `/users/victim_uid/notes` as `attacker_uid` or listing `/users` root collection. -> MUST DENY.
