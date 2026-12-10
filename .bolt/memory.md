# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo", "Cliente frecuente", "Crear cuenta" — in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`.
- User expects full real-time behavior, complete restaurant flow, and audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- **Persistent per-table sessions (new)**: each QR permanently identifies a table; clients never pick a table manually. Scanning resumes or creates the table's active session; multiple phones can join the same session with independent orders; session closes only when Caja confirms full payment, freeing the table for the next scan.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages (e.g. occupied-table block message).

## Visual design & UX direction

- Current colors/shapes/layout considered "perfect" overall; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: 3 methods (Efectivo, Yape, Otros/Plin-tarjeta), optional reference field, manual Yape registration. Payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real time.
- Cuenta leaves mesas-por-cobrar automatically after cobro; each mesa lists pedido detail with dish names/quantities.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings.
- **Mesas y QR**: real scannable QR tile per table (`qrcode` package) linking to `?table=ID_DE_MESA`, with "Imprimir QR" printable pages.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" system-wide via pseudo-elements; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero: "Listo para entregar" cards show dish quantities + client notes.
- Cliente Pedidos: live chronometer per order (stops on entrega) + yellow "Descargar ticket" button. Orders sorted newest-first.

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous. Anonymous auto sign-in on QR entry so every QR visitor has a uid.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`, **`sessions`**.
- **Session system (implemented, replacing/absorbing localStorage-based visit persistence)**:
  - `ensureTableSession` opens sessions via Firestore **transaction** — concurrent scans of the same QR get the same session, never duplicated. One active session per table; `tables.activeSessionId` references it; session + table link written atomically.
  - Orders store `sessionId` + `tableId`; payments relate to sessionId. Cocina/mesero/caja/admin consume them in real time unchanged.
  - Caja groups by session: sees all session orders, total, paid, and balance. Only Caja closes sessions on full payment (`closeTableSession`); next scan opens a new session.
  - Amount protection kept: client creates orders with `totalAmount == 0` sending only products/qty/notes; real prices come from `products`; Caja computes totals from shared calculation function (moved out of client panel into shared module).
- **Rules reorganized by collection with security helper functions** (`isStaff`, `isClient`, `hasRole`…), no duplicates/incompatibles. Table-session rules use `getAfter()` so the atomic session+table-link batch validates post-write state (otherwise the first QR scan would be rejected).
- Payments rules: client never sends payments; only Caja registers payment with computed amounts, per-order, avoiding double-charging (fixed `registerCashPayment` parameter misuse).
- Previously fixed: per-source Vista general loading; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer.
- Known issues: cocina shows `tableId` not table number; Gastos/Reseñas admin modules use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; backup copies in `backups/` before edits; type-check and build pass.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must publish updated rules (sessions, `getAfter()`, table-occupancy updates) in Firebase console; sessions/payments flow untested on device until then.
- Prior localStorage visit persistence vs new session system: migration/overlap behavior not explicitly specified by user.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar flow with sessions, occupied-table styling not yet visually confirmed.
- QR flow (scan, direct entry, session resume, printable pages) implemented but not yet user-tested on device.
- Ticket format (PDF vs image) preference unconfirmed; "Otros" methods scope long-term unclear.
- "Campaña global" banner function unclear (removal pending).
- Verify pre-existing known issues (kitchen delivered transition, attendance for non-owners,厨师 preparedAt timing) against the new rules after deploy.