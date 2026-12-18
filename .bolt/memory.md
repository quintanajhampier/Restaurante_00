# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Staff panels: Administrador, Cocina, Caja, Mesero ("Mozos"). Cliente panel card removed from the panel-selection screen (LoginScreen) — client access is now exclusively via QR (`/mesa/<token>`). Roles: owner, trabajador, mesero, chef, cliente.
- Cliente components (ClientApp, TableGate, menú/pedidos/opinión screens, anonymous auth) all preserved intact; only the selection entry point and the now-unreachable cliente email login flow were removed.
- User expects full real-time behavior and complete restaurant flow; demands technical audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- Deployment: Vercel with pnpm, GitHub repo "Restaurante_00" (rama principal). Workspace is NOT a git clone — user handles commits/pushes (e.g. branch `feature/qr-mesas-continuacion`) via Bolt sync or manually.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- Overall colors/shapes/layout considered "perfect"; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: Efectivo, Yape, Otros/Plin-tarjeta; optional reference field; payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real-time.
- Cuenta leaves mesas-por-cobrar list after cobro; compact Cobrar button; tabbed admin (Vista general, Productos, Equipo, Ventas, Reseñas, Mesas y QR, Gastos) with per-source loading states.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" ambient lights system-wide; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero cards show dish quantities + client notes. Cliente Pedidos: live chronometer + yellow "Descargar ticket" button.

## Decisions, constraints & rationale

- Firebase single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- Full `firestore.rules` delivered (user must paste/publish in Firebase console): client = authed user without employee record; orders validated on create (pending_review, items vs available products); kitchen/waiter/cashier status transitions; payments incl. manual entries with `verifiedBy`; reviews client-create/admin-resolve; attendance self check-in/out; default deny-all.
- `pnpm-lock.yaml` regenerated (v9.0) fixing Vercel `ERR_PNPM_OUTDATED_LOCKFILE`; user must commit/push it themselves.
- Earlier fixes: per-source Vista general loading; Caja client-side totals + method registration; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer; tables view syntax error fixed; Admin QR-link management token bug fixed (was reading a missing property).
- Known remaining issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` early; notification badge counts hardcoded; some pre-existing type errors in the data layer (don't break the build).
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; no production deploys without approval.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must publish the new rules and re-test staff logins + QR client entry; push the regenerated lockfile and sync changes to branch `feature/qr-mesas-continuacion`; confirm Vercel deploy.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, mesero detail, chronometer, ticket button not yet visually confirmed.
- Ticket format (PDF vs image) preference unconfirmed; "Otros" methods scope unclear; "Campaña global" banner function unclear.
- Verify earlier unfixed issues (kitchen delivered transition, attendance for non-owners) against the new rules after deploy.