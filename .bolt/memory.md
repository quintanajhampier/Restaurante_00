# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo", "Cliente frecuente", "Crear cuenta" — in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`.
- User expects full real-time behavior, complete restaurant flow, and audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- Clients access via table scan/selection; strong emphasis on visit persistence — losing state on reload is unacceptable.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages (e.g. occupied-table block message).

## Visual design & UX direction

- Current colors/shapes/layout considered "perfect" overall; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: 3 methods (Efectivo, Yape, Otros/Plin-tarjeta), optional reference field, manual Yape registration. Payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real time.
- Cuenta leaves mesas-por-cobrar automatically after cobro; each mesa lists pedido detail with dish names/quantities.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings.
- **Mesas y QR**: real scannable QR tile per table (`qrcode` package) linking to `?table=ID_DE_MESA`, with "Imprimir QR" printable pages (logo, table number, cut-and-place format).
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" (soft blurred multicolor floating lights, terracota/verde/ámbar) system-wide via pseudo-elements; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero: "Listo para entregar" cards show dish quantities + client notes.
- Cliente Pedidos: live chronometer per order (stops on entrega) + yellow "Descargar ticket" button. Orders sorted newest-first.
- **Mesa selection (cliente)**: occupied tables shown with light-green background + "Ocupada" label, disabled/not selectable; occupied table tiles now respond to tap with the block message instead of being inert.

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- **Client visit persistence**: `tableId` + uid saved to localStorage on table pick. On reopen: restore to saved table; check `orders` for active order (≠ `paid`/`cancelled`) to auto-open "Pedidos" tab. On `paid`/`cancelled`, localStorage wiped; nonexistent saved table cleared → normal selection.
- **Identity for all visitors (new)**: opening the app via QR (`?table=`) with no session triggers automatic anonymous Firebase sign-in before showing tables, so every QR visitor has a uid before selecting a mesa. Manual login (correo / "Entrar sin correo") unchanged; staff login screen unaffected.
- **Occupancy check (dual-source, "always" behavior)**: block decision checks BOTH the `tables` status flag AND active `orders` (status ≠ `paid`/`cancelled`) — if an active order's `clientId` ≠ current visitor uid, the table is blocked for everyone, registered or not, with: "Esta mesa está ocupada. Pide ayuda a un mesero si es un error."
- **No self-blocking**: block decision waits until the visitor's own orders have loaded; QR/saved-visit restoration only runs when both table state and own orders are ready. Own active order on the table → normal entry.
- Occupancy is stored on the `tables` doc (clients can't read others' orders by design); Cocina marks occupied on accepting pedido, Caja frees on cobro. Rules updated for kitchen/cashier table-status updates — user must republish `firestore.rules`. Pre-existing occupied tables lack the state until next order cycle.
- **Full `firestore.rules` delivered (user must paste in Firebase console and publish)**:
  - Client = any authed user without an employee record (fixes "Missing or insufficient permissions" on all 3 login paths — persists until rules published).
  - Orders: client creates `clientId == auth.uid`, `totalAmount == 0`, `status == 'pending_review'`, 1–10 items qty ≤ 20; kitchen pending_review→accepted→preparing→ready; waiter ready→delivered; cashier sets paid; admin full.
  - Payments: client creates pending/pending_verification (own order, amount > 0); cashier/owner creates paid incl. manual with `verifiedBy == auth.uid`; cashier verifies pending_verification → paid/rejected.
  - Reviews: client create only; admin read/update/resolve. Attendance: staff self check-in/out. Expenses, employee_notes: admin only. audit_logs: admin read only. Default deny-all.
- Rules require Email/Password + Anonymous providers enabled.
- Previously fixed: per-source Vista general loading; Caja client-side totals + method registration; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer.
- Known issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin modules use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must publish the new rules (incl. table-occupancy update) and re-test all 3 cliente login paths; service_requests permission errors persist until publication.
- Anonymous session lifetime depends on Firebase/browser persistence; anonymous auto-login is currently limited to QR entry — behavior for non-QR visitors without session not explicitly specified.
- Client visit persistence and the reinforced occupied-block not yet user-confirmed on device.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar button, mesero detail, chronometer, ticket button, occupied-table styling not yet visually confirmed.
- QR flow (scan, direct entry, occupied-block message, printable pages) implemented but not yet user-tested on device.
- Ticket format (PDF vs image) implemented but preference unconfirmed; "Otros" methods scope long-term unclear.
- "Campaña global" banner function unclear (removal pending).
- Verify unfixed issues (kitchen delivered transition, attendance for non-owners) against the new rules set after deploy.