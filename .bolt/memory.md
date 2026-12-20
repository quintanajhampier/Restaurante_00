# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo" (anonymous), "Cliente frecuente" (email/password), "Crear cuenta" — in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`; auth code verified correct, no changes needed.
- User demands full real-time behavior, end-to-end order flow, no data loss of historical orders/info (no limits/filters that drop history), audits with concrete file/collection evidence, no redesign or rule changes without approval. Asks for load/navigation time comparison before finishing.
- Deployment: Vercel with pnpm, connected to GitHub repo "Restaurante_00" (rama principal). User handles pushes; Vercel redeploys on push to main.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- Overall colors/shapes/layout considered "perfect"; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial), clear columns (mesa, pedido, hora, importe, estado), compact Cobrar button.
- Cobrar modal: 3 methods (Efectivo, Yape, Otros/Plin-tarjeta), optional reference field, manual Yape registration. Color stamps: terracota = efectivo, verde = Yape, morado = otros. Live arqueo per method + total. Cuenta leaves mesas-por-cobrar after cobro; each mesa lists dishes/quantities.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings. Mesas y QR: token per mesa, direct link entry, auto session cleanup on payment.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" (soft blurred multicolor floating lights) system-wide; respects `prefers-reduced-motion`. Cart persists on connection loss. Live chronometer per order (stops on entrega) + yellow "Descargar ticket" button generating PDF.
- Cocina kanban: Aceptados, En preparación, Listos para entregar (no "Por aceptar"); shows delay timer, table number, notes. Mesero: ready cards show quantities + client notes; live service requests.

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- **Full `firestore.rules` delivered and published by user in Firebase console**:
  - Client = any authed user without an employee record (fix for "Missing or insufficient permissions" on all 3 login paths).
  - Orders: client creates (`clientId == auth.uid`, `totalAmount == 0`, `status == 'pending_review'`, 1–10 items, qty ≤ 20, items validated vs available products); kitchen pending_review→accepted→preparing→ready; waiter ready→delivered; cashier sets paid; admin full.
  - Payments: client creates pending/pending_verification; cashier/owner creates paid entries incl. manual (`verifiedBy == auth.uid`); cashier verifies pending_verification → paid/rejected. Caja cobro is atomic, computes importe from real products.
  - Reviews: client create only (pendiente), admin manage. Attendance: staff self check-in/out. Expenses, employee_notes: admin only. audit_logs: admin read only. Default deny-all. Requires Email/Password provider enabled.
- pnpm-lock.yaml regenerated (9.0); fixes Vercel `ERR_PNPM_OUTDATED_LOCKFILE`; user pushed/commits it themselves.
- Previously fixed/verified: per-source Vista general loading; Caja client-side totals + correct method registration; real client totals; "Más vendidos" sums real importes; Equipo via shared data layer; admin tabs all real (Ventas filters día/semana/mes, Gastos with real forms).
- **Phase plan (fases 1 y 2) was approved by user but the plan detail was lost in a prior chat session; not recorded in memory.** Assistant audited all modules (admin, cocina, caja, mesero, pedidos, pagos, mesas/QR) — everything implemented, real-time, build passes; awaiting user re-statement of what each phase included before continuing. No invented changes.
- Constraints: permissions enforced in Security Rules, not just UI; no invented collections; no limits/filters that sacrifice historical data; timezone-reliable timestamps; no duplicate listeners; pause and consult user on any detected risk.
- Known issues: `registerCashPayment` non-atomic; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded; some listeners lack error callbacks.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- **Critical: exact contents of fases 1 y 2 unknown** — user must restate them; then implement progressively verifying all modules after each phase and comparing load/navigation times at the end.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar button, mesero detail, chronometer, ticket not yet visually confirmed by user.
- Ticket format (PDF) implemented but preference unconfirmed; "Otros" methods scope long-term unclear.
- "Campaña global" banner function unclear (removal pending).
- Composite Firestore indexes: none needed yet.