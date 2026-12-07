# Project memory

## Product scope
- Restaurant operations application for one restaurant, not a multitenant SaaS.
- Spanish-language interface for customer, kitchen, waiter, cashier and administration panels.
- Preserve the existing visual identity; prioritize functional, security and reliability improvements over visual redesign.

## Current technical architecture
- Frontend: React, TypeScript and Vite.
- Identity: Firebase Authentication; Email/Password for staff and Anonymous Authentication for customers.
- Realtime data: Cloud Firestore listeners (onSnapshot) with explicit unsubscribe and user-scoped queries where required.
- Trusted operations: Firebase Cloud Functions v2 with Firebase Admin SDK.
- Product image uploads: Cloudinary; credentials and signing secrets must never be placed in VITE_* variables.

## Data and operational invariants
- Orders store immutable item name/price snapshots and a server-calculated total.
- Only trusted server operations create orders, payments, attendance records, and table QR credentials.
- QR tokens are random secrets; Firestore stores only their hashes. A QR rotation invalidates the old token.
- Kitchen and waiter transitions must follow the order state machine; table status should derive from all active orders.
- Cash/Yape verification is server-authoritative and should be idempotent.
- Money is calculated in integer cents in backend logic.
- Business dates and staff attendance use the America/Lima timezone.
- Security Rules deny access by default and must agree with the data access patterns used by queries.

## Engineering practices
- Validate every callable input on the server; never trust prices, roles, table numbers or payment amounts supplied by the browser.
- Keep frontend display logic separate from trusted business operations.
- Add or update Firestore indexes whenever a query requires them.
- Run npm run typecheck, npm run build and the Functions build before integration.
- Validate security rules and transaction workflows with Firebase Emulator or a staging project before production deployment.
- Never store user identifiers, passwords, API secrets or other private account data in this file.