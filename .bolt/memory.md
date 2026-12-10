# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo", "Cliente frecuente", "Crear cuenta" — all in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`; auth code verified correct.
- User expects full real-time behavior and complete restaurant flow; demands audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- Clients access via table scan/selection; strong emphasis on visit persistence — losing state on reload is unacceptable.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages (e.g. occupied-table block message).

## Visual design & UX direction

- Current colors/shapes/layout considered "perfect" overall; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: 3 methods (Efectivo, Yape, Otros/Plin-tarjeta), optional reference field, manual Yape registration. Payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real time.
- Cuenta leaves mesas-por-cobrar automatically after cobro; each mesa lists pedido detail with dish names/quantities.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings.
- **Mesas y QR**: each table shows a real scannable QR tile (via `qrcode` package, already installed) linking to `?table=ID_DE_MESA`, with an "Imprimir QR" button that opens a printable page (Casa Misti logo, table number, code, cut-and-place format).
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" (soft blurred multicolor floating lights, terracota/verde/ámbar) system-wide via pseudo-elements; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar.
- Mesero: "Listo para entregar" cards show dish quantities + client notes.
- Cliente Pedidos: live chronometer per order (stops on entrega) + yellow "Descargar ticket" button (paper-saving goal). Orders sorted newest-first.
- **Mesa selection (cliente)**: occupied tables shown with light-green background + "Ocupada" label, disabled/not selectable; only free tables selectable.
- **Occupied-table block message**: "Esta mesa está ocupada. Pide ayuda a un mesero si es un error."

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- **Client visit persistence (Etapa 1)**: `tableId` + uid saved to localStorage on table pick (root cause of state loss: `selectedTable` was in-memory only in `ClientApp`/`src/App.tsx`). On reopen: restore to saved table if exists; check `orders` for active order (≠ `paid`/`cancelled`) to auto-open "Pedidos" tab. Anonymous clients: localStorage wiped when order reaches `paid`/`cancelled` and on logout; cleanup effects wait for orders load; nonexistent saved table cleared → normal selection.
- **Table occupancy state**: clients can't read other clients' `orders` (by design), so occupancy is stored on the `tables` doc itself. Cocina marks table occupied when accepting a pedido; Caja frees it on cobro (or Yape comprobante approval). Rules updated so kitchen/cashier can update table status — user must republish `firestore.rules`. Pre-existing occupied tables lack the state until next order cycle.
- **QR per table + occupied-block (Etapa 2, implemented)**:
  - Admin "Mesas y QR" generates real QR codes (deep link `?table=ID_DE_MESA`) replacing the decorative placeholder; printable per-table pages added.
  - Client entry: URL param `?table=ID` skips table selection and assigns the table directly if free.
  - Occupied check: if the table is occupied by another client (via the `tables` status flag, since clients can't read others' orders), access is blocked with the message above; if the client's own active order is on that table, entry is allowed.
  - No new Firestore rules needed for this stage — relies on existing table-status updates by kitchen/cashier.
- **Full `firestore.rules` delivered (user must paste in Firebase console and publish)**:
  - Client = any authed user without an employee record (fixes "Missing or insufficient permissions" on all 3 login paths — persists until rules published).
  - Orders: client creates `clientId == auth.uid`, `totalAmount == 0`, `status == 'pending_review'`, 1–10 items qty ≤ 20; kitchen pending_review→accepted→preparing→ready; waiter ready→delivered; cashier sets paid; admin full.
  - Payments: client creates pending/pending_verification (own order, amount > 0); cashier/owner creates paid incl. manual with `verifiedBy == auth.uid`; cashier verifies pending_verification → paid/rejected.
  - Reviews: client create only; admin read/update/resolve. Attendance: staff self check-in/out. Expenses, employee_notes: admin only. audit_logs: admin read only. Default deny-all.
- Rules require Email/Password provider enabled (plus Anonymous).
- Previously fixed: per-source Vista general loading; Caja client-side totals + method registration; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer.
- Known issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin modules use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must publish the new rules (incl. table-occupancy update) and re-test all 3 cliente login paths; service_requests permission errors persist until publication.
- Anonymous session lifetime depends on Firebase/browser persistence.
- Client visit persistence not yet user-confirmed on device.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar button, mesero detail, chronometer, ticket button, occupied-table styling not yet visually confirmed.
- QR flow (scan, direct entry, occupied-block message, printable pages) implemented but not yet user-tested on device.
- Ticket format (PDF vs image) implemented but preference unconfirmed; "Otros" methods scope long-term unclear.
- "Campaña global" banner function unclear (removal pending).
- Verify unfixed issues (kitchen delivered transition, attendance for non-owners) against the new rules set after deploy.