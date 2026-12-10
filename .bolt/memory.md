# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente panel has 3 login paths: "Entrar sin correo", "Cliente frecuente", "Crear cuenta" — in `src/lib/auth.tsx` / `src/components/LoginScreen.tsx`.
- User expects full real-time behavior, complete restaurant flow, and audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- **Persistent per-table sessions**: each QR permanently identifies a table; clients never pick a table manually. Scanning resumes or creates the table's active session; multiple phones join the same session with independent orders; session closes only when Caja confirms full payment.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages. Technical errors (e.g. Firestore permission failures) must be wrapped in friendly Spanish notices, not shown raw.

## Visual design & UX direction

- Colors/shapes/layout considered "perfect"; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: Efectivo/Yape/Otros; payment color stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real time.
- Cuenta leaves mesas-por-cobrar after cobro; each mesa lists pedido detail.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states with inline warnings.
- **Mesas y QR**: real scannable QR per table (`qrcode` package) linking to `?table=ID_DE_MESA`, printable pages.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" system-wide via pseudo-elements; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero shows dish quantities + client notes. Cliente Pedidos: live chronometer per order + yellow "Descargar ticket" button; orders newest-first.

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous (auto sign-in on QR entry).
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`, `sessions`.
- **Session system (implemented)**: `ensureTableSession` uses a Firestore transaction; `tables.activeSessionId` links atomically. Orders store `sessionId` + `tableId`; payments relate to sessionId. Only Caja closes sessions (`closeTableSession`).
- Amount protection: client creates orders with `totalAmount == 0`; real prices from `products`; shared calculation function computes totals (used by Caja).
- Rules reorganized by collection with helpers (`isStaff`, `isClient`, `hasRole`); table-session rules use `getAfter()`.
- **Sessions read rule**: any authenticated client may read sessions (only table/status/dates, no sensitive data).
- **Fix (latest turn)**: user got "sistema no pudo abrir la sesión de la mesa" even after publishing rules. Two root causes fixed: (1) tables rule rejected brand-new/never-used tables because `activeSessionId` doesn't exist yet — corrected rule accepts tables without a prior session; (2) client panel listened to ALL `service_requests`, denied by rules (only own allowed), poisoning the flow — now queries only its own. User was given manual steps to paste the full updated `firestore.rules` into Firebase console and publish; awaiting re-test.
- Payments: only Caja registers payment with computed amounts, per-order, avoiding double-charging.
- Previously fixed: per-source Vista general loading; real client totals; "Más vendidos" sums real importes; Equipo via shared data-layer.
- Known issues: cocina shows `tableId` not table number; Gastos/Reseñas admin use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; backups in `backups/` before edits; type-check and build pass.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID.
- User has published rules at least once, but latest `firestore.rules` (no-`activeSessionId` fix + service_requests scoping) may not yet be live; session/QR flow still untested on device until republish + rescan.
- Prior localStorage visit persistence vs new session system: migration/overlap unspecified.
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity pending tuning; Caja redesign, cobrar flow with sessions, occupied-table styling not visually confirmed.
- Ticket format (PDF vs image) unconfirmed; "Otros" methods scope unclear; "Campaña global" banner function unclear (removal pending).
- Verify pre-existing known issues (kitchen delivered transition, attendance for non-owners, chef preparedAt timing) against the new rules after deploy.