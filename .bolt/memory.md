# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo" (anonymous), "Cliente frecuente" (email/password), "Crear cuenta" (registration) — in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`; auth code verified correct, no changes needed.
- User expects full real-time behavior and complete restaurant flow (pedidos end-to-end); demands technical audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- Deployment: Vercel with pnpm, connected to GitHub repo "Restaurante_00" (rama principal). Build env not a git clone — user handles pushes (via Bolt sync or manually).

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- Overall colors/shapes/layout considered "perfect"; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: 3 methods (Efectivo, Yape, Otros/Plin-tarjeta), optional reference field, manual Yape registration. Payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real-time.
- Cuenta leaves mesas-por-cobrar list automatically after cobro; each mesa lists pedido detail with dish names/quantities.
- Cobrar button compact (was full-width bug). Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" (soft blurred multicolor floating lights, terracota/verde/ámbar) system-wide via pseudo-elements; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar (no "Por aceptar").
- Mesero: "Listo para entregar" cards show dish quantities + client notes.
- Cliente Pedidos: live chronometer per order (stops on entrega) + yellow "Descargar ticket" button generating downloadable comprobante (paper-saving goal).

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- **Full `firestore.rules` delivered (user to paste in Firebase console and publish)**:
  - Client = any authed user without an employee record (with or without email) — root-cause fix for "Missing or insufficient permissions" on all 3 login paths.
  - Orders: client creates with `clientId == auth.uid`, `totalAmount == 0`, `status == 'pending_review'`, items validated against existing available products (1–10 items, qty ≤ 20); kitchen advances pending_review→accepted→preparing→ready; waiter ready→delivered; cashier sets paid; admin full.
  - Payments: client creates pending/pending_verification (own order, amount > 0); cashier/owner creates paid entries incl. manual ('manual' orderId) with `verifiedBy == auth.uid`; cashier verifies pending_verification → paid/rejected.
  - Reviews: client create only (pendiente), admin read/update/resolve. Attendance: staff self check-in/out. Expenses, employee_notes: admin only. audit_logs: admin read, no writes. Default deny-all.
- Rules require Email/Password provider enabled (plus existing Anonymous).
- **pnpm-lock.yaml regenerated** (was old format v6.0 → now 9.0); verified install with `--frozen-lockfile` and successful build — fixes Vercel `ERR_PNPM_OUTDATED_LOCKFILE`. User must commit/push the lockfile themselves; Vercel redeploys on push to main.
- Previously fixed: per-source Vista general loading; Caja client-side totals + correct method registration; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer.
- Other known issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin modules use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must publish the new rules and re-test all 3 cliente login paths; also push the regenerated lockfile to GitHub and confirm Vercel deploy succeeds.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar button, mesero detail, chronometer, ticket button not yet visually confirmed.
- Ticket format (PDF vs image) implemented but preference unconfirmed; "Otros" methods scope long-term unclear.
- "Campaña global" banner function unclear (removal pending).
- Verify earlier unfixed issues (kitchen delivered transition, attendance for non-owners) against the new rules after deploy.