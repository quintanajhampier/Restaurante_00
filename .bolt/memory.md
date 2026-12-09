# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo" (anonymous), "Cliente frecuente" (email/password login), "Crear cuenta" (email/password registration) — all in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`; auth code verified correct, no changes needed.
- User expects full real-time behavior and complete restaurant flow (pedidos end-to-end); demands technical audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- Clients access via table scan/selection; strong emphasis on visit persistence — losing state on app close/reload is unacceptable to the user.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- Current colors/shapes/layout considered "perfect" overall; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: 3 methods (Efectivo, Yape, Otros/Plin-tarjeta), optional reference field, manual Yape registration. Payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, updates in real time.
- Cuenta leaves mesas-por-cobrar list automatically after cobro; each mesa lists pedido detail with dish names/quantities.
- Cobrar button compact (was full-width bug). Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" (soft blurred multicolor floating lights, brand tones terracota/verde/ámbar) system-wide via pseudo-elements; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar (no "Por aceptar").
- Mesero: "Listo para entregar" cards show dish quantities + client notes.
- Cliente Pedidos: live chronometer per order (stops on mesero entrega) + yellow "Descargar ticket" button generating downloadable comprobante (paper-saving goal).
- Client visit restore flow: on reopen with an active order, client lands directly on their mesa with the "Pedidos" tab active — no re-scan/table selection.

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- **Client visit persistence implemented (Etapa 1)**:
  - Selected `tableId` + current uid saved to localStorage when client picks a table; previously `selectedTable` was only in-memory in `ClientApp` (`src/App.tsx`) — root cause of full state loss on reload.
  - On reopen: restore to saved table if it still exists; check `orders` for an active order (status ≠ `paid`/`cancelled`) to auto-open "Pedidos" tab with live order.
  - Anonymous clients: no past-visit history; localStorage wiped when their order reaches `paid`/`cancelled`, and on logout (so a new guest never sees the previous visit).
  - Cleanup effects wait for orders to load (avoid premature wipe); restore effect separated from orders-loading timing; nonexistent saved table is cleared and normal mesa selection resumes.
- **Full `firestore.rules` delivered (user to paste in Firebase console and publish)**:
  - Client = any authed user without an employee record (with or without email) — fixes error where only anonymous users were treated as clients (root cause of "Missing or insufficient permissions" on all 3 login paths).
  - Orders: client creates with `clientId == auth.uid`, `totalAmount == 0`, `status == 'pending_review'`, items validated against existing available products (1–10 items, qty ≤ 20); kitchen advances pending_review→accepted→preparing→ready; waiter ready→delivered; cashier sets paid; admin full.
  - Payments: client creates pending/pending_verification (own order, amount > 0); cashier/owner creates paid entries incl. manual ('manual' orderId) with `verifiedBy == auth.uid`; cashier verifies pending_verification → paid/rejected.
  - Reviews: client create only (pendiente), admin read/update/resolve. Attendance: staff self check-in/out. Expenses, employee_notes: admin only. audit_logs: admin read, no writes. Default deny-all.
- Rules require Email/Password provider enabled in Firebase Authentication (plus existing Anonymous).
- Previously fixed: per-source Vista general loading; Caja client-side totals + correct method registration; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer.
- Other known issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin modules use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must actually publish the new rules and re-test all 3 cliente login paths — the reported permission error persists until publication.
- Anonymous session lifetime depends on Firebase/browser persistence; if browser data is cleared, a new anonymous session is needed (restored table keeps flow automatic in the normal case).
- Client visit persistence (restore, wipe on paid, logout cleanup) not yet user-confirmed on device.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar button, mesero detail, chronometer, ticket button not yet visually confirmed.
- Ticket format (PDF vs image) implemented but preference unconfirmed; "Otros" methods scope long-term unclear.
- "Campaña global" banner function unclear (removal pending).
- Verify the earlier unfixed issues (kitchen delivered transition, attendance for non-owners) against the new rules set after deploy.