# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Login working. Roles: owner, trabajador, mesero, chef, cliente (anonymous).
- User expects full real-time behavior and complete restaurant flow logic (pedidos end-to-end); reports incomplete/buggy UX (non-working buttons, slow general panel, missing amounts in Caja).
- User demands technical audits with concrete file/function/collection evidence; no redesign, no invented collections, no rule changes without approval.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- User considers current colors, shapes, layout "perfect" — preserve design; functional changes only.
- Tabbed admin interface: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos.
- Dashboard payment pie chart to be replaced with a more legible visualization.
- Vista general loading: per-source loading states with inline warnings (no all-or-nothing spinner); panel appears immediately even if one source fails.

## Decisions, constraints & rationale

- Backend: Firebase — single init in `src/lib/firebase.ts`, project `restaurante-00`, shared across all panels. Auth Email/Password + Anonymous. Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `employees`, attendance (asistencia). Firestore rules published.
- Real-time listeners (`onSnapshot` + unsubscribe) exist for orders/payments/tables/service_requests/products; user still perceives app as not real-time — verify actual propagation.
- **Fixed (this turn, no rule changes):**
  - Vista general no longer blocks forever waiting on 9 data sources; per-source load/error handling.
  - Caja computes total client-side from real product prices (clients don't send prices) — shows amount due, "Cobrar" registers correct amount.
  - Cliente sees real total in Pagos (was sending amount 0, rejected).
  - Cocina "Entregado al mesero" removed (delivery is mesero's job per rules); card now shows "Esperando que el mesero lo entregue".
  - "Más vendidos" sums real importes in Vista general and Reportes (was S/ 0.00).
  - Equipo buttons (nuevo trabajador, activar/desactivar) now use shared data-layer functions with concrete error surfacing (were dead/direct Firebase calls).
  - Fixed 4 type errors (2 from edits, 2 pre-existing Equipo/Firebase coupling); build compiles; remaining type warnings are pre-existing and harmless.
- **Unfixed root causes (rules vs. frontend writes, need user approval):**
  - `createOrder` writes real `totalAmount` but rules require `totalAmount == 0` → permission-denied.
  - Payment `create` restricted to `cashier` → anonymous client can't pay.
  - Cashier can't set `status:'paid'` (backend-only) → cash/Yape verification blocked.
  - Kitchen rules only allow transitions from `accepted/preparing/ready`; new orders start `pending_review`; `delivered` transition blocked.
  - Console "permisos insuficientes" for non-owner workers: attendance listener blocked by rules; fix requires rule change (proposed to user, awaiting authorization).
- Other known issues: cliente Opinión form no submit handler; mesero lacks `orders` listener; cocina shows `tableId` not table number; `registerCashPayment` non-atomic (two writes, no idempotency); Gastos/Reseñas admin still use `GenericModule` hardcoded rows; listeners lack error callbacks; payment chart hardcoded to efectivo/Yape; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; role permissions in rules pending approval.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Non-owner role schemas/permissions (trabajador, mesero, chef, cliente) undefined; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`; owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`.
- Anonymous auth confirmed for client panel; broader QR use case unconfirmed.
- "Campaña global" banner function unclear (removal pending).
- Composite Firestore indexes: none needed yet.
- Awaiting user approval on: security-rule changes (order totalAmount, payment create, paid status, kitchen transitions, attendance read) and non-atomic caja payment flow.
- User says app "isn't real-time" despite working `onSnapshot` — likely downstream of permission-denied failures; confirm after rule fixes.