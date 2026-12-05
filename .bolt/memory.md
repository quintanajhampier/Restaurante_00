# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" is the branded app-shell/login name) for a single restaurant (explicitly NOT multitenant).
- Spanish-language UI throughout.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Login working. Roles: owner, trabajador, mesero, chef, cliente (anonymous).
- User demands technical audits with concrete file/function/collection evidence, tables, and no generic explanations; no redesign, no invented collections, no rule changes without approval.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- User considers current colors, shapes, layout "perfect" — preserve design; only functional changes allowed.
- Tabbed admin interface with seven sections (Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos).
- Dashboard payment pie chart to be replaced with a more legible visualization.

## Decisions, constraints & rationale

- Backend: Firebase — single init in `src/lib/firebase.ts`, project `restaurante-00`, one shared instance across all panels. Auth Email/Password + Anonymous. Firestore rules published.
- Real data flows working: productos, mesas, pedidos (from cocina onward), `service_requests` (mesero ↔ cliente real-time works), `subscribeOrders/Payments/Tables/ServiceRequests/Products` all `onSnapshot` with proper unsubscribe cleanup.
- **Root cause of "confirmar pedido" failure (audited, not yet fixed)**: rules/code mismatch —
  - `createOrder` writes real `totalAmount` but rules require `totalAmount == 0` → `permission-denied`; nothing propagates downstream.
  - Rules allow payment `create` only to `cashier` role → anonymous client can't create payments.
  - Caja writes `status:'paid'` but rules forbid cashier setting `paid` (backend-only) → cash + Yape verification blocked for cashier role.
  - Kitchen rules only allow transitions from `accepted/preparing/ready`; new orders start `pending_review` and `delivered` transition also blocked.
  - Conclusion: architecture is correct (single project, correct collections, real listeners); failures are all Firestore Security Rules vs. frontend writes. Fix requires rule changes (pending user approval) since user forbids changing rules unilaterally.
- Known secondary issues: cliente Opinión form has no submit handler; mesero has no `orders` listener (only service requests); cocina shows internal `tableId` not table number; `registerCashPayment` uses two non-atomic writes without idempotency; Gastos/Equipo/Reportes/Reseñas admin use `GenericModule` with hardcoded rows and dead "Nuevo registro" buttons; listeners lack error callbacks (silent permission failures); payment chart hardcoded to efectivo/Yape; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: role permissions must be enforced in Security Rules, not just UI; no invented collection names — inspect real structure first (`orders`, `payments`, `service_requests`, `tables`, `products`, `employees`); timezone-reliable timestamps for reports; no duplicate listeners.

## Open questions & assumptions

- Salvia vs Casa Misti naming relationship unclarified.
- Non-owner role schemas/permissions (trabajador, mesero, chef, cliente) not yet defined; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`; owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`.
- Anonymous auth confirmed in use for client panel; broader QR use case unconfirmed.
- Whether the "campaña global" banner has a real function (removal pending).
- Composite Firestore indexes: none needed yet (no combined orderBy+where queries).
- Awaiting user approval before fixing rules and the non-atomic caja payment flow.