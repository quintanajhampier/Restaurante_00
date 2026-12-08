# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Login working. Roles: owner, trabajador, mesero, chef, cliente (anonymous).
- User expects full real-time behavior and complete restaurant flow logic (pedidos end-to-end); reports incomplete/buggy UX (non-working buttons, slow general panel, missing amounts in Caja).
- User demands technical audits with concrete file/function/collection evidence; no redesign, no invented collections, no rule changes without approval.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- User considers current colors, shapes, layout "perfect" overall — but explicitly authorized a Caja panel redesign ("está feo y desordenado"): Caja now uses ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- **Caja "Cobrar" button opens modal with 3 method options: Efectivo, Yape, Otros** (Plin/tarjeta), with optional reference/operation-number field. Manual Yape registration supported (client paid by Yape without sending comprobante).
- Payment-method color stamps in Caja history: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo (cash reconciliation) sums per method + total with highlighted lines.
- Tabbed admin interface: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos.
- Dashboard payment pie chart to be replaced with a more legible visualization (superseded in Caja by per-method arqueo).
- Vista general loading: per-source loading states with inline warnings (no all-or-nothing spinner); panel appears immediately even if one source fails.
- **Cliente bottom nav**: 3 buttons (Menú, Pedidos, Opinión) evenly centered.
- **"Efecto burbuja" (Apple-style) applied system-wide**: soft blurred multicolor floating lights in all panels + rotating gradient ring on login card, brand tones (terracota, verde, ámbar) via pseudo-elements, no structural markup changes. Respects `prefers-reduced-motion`. Intensity pending user confirmation.
- **Cocina kanban columns**: "Por aceptar" removed — remaining: Aceptados, En preparación, Listos para entregar.

## Decisions, constraints & rationale

- Backend: Firebase — single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth Email/Password + Anonymous. Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `employees`, attendance (asistencia). Firestore rules published.
- Real-time listeners (`onSnapshot` + unsubscribe) exist for orders/payments/tables/service_requests/products; user still perceives app as not real-time — verify propagation.
- **Fixed (no rule changes):**
  - Vista general per-source load/error handling.
  - Caja computes total client-side from real product prices; "Cobrar" registers correct amount.
  - Cliente sees real total in Pagos.
  - Cocina "Entregado al mesero" removed (mesero's job).
  - "Más vendidos" sums real importes in Vista general and Reportes.
  - Equipo buttons use shared data-layer functions with error surfacing.
  - Cliente bottom nav even 3-column split; global bubble effect via CSS pseudo-elements.
  - Cocina "Por aceptar" removed; new client orders enter directly as "Aceptados" (start `pending_review` server-side, bypassed in UI); build passes.
  - **Caja redesigned**: Payment type extended with "otros" method; all Cobrar flows (efectivo/yape/otros) register correct amount + method; tables for cuentas/comprobantes/historial; arqueo per method. Build passes. Underlying `registerCashPayment` still non-atomic (see unfixed).
- **Unfixed root causes (rules vs. frontend writes, need user approval):**
  - `createOrder` writes real `totalAmount` but rules require `totalAmount == 0` → permission-denied.
  - Payment `create` restricted to `cashier` → anonymous client can't pay.
  - Cashier can't set `status:'paid'` (backend-only) → cash/Yape verification blocked (may now matter more with manual Yape registration in Caja).
  - Non-owner workers: attendance listener blocked by rules (fix awaiting authorization).
  - Kitchen `delivered` transition may still need a rule change — verify.
- Other known issues: mesero lacks `orders` listener; cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin still use `GenericModule` hardcoded rows; listeners lack error callbacks; dashboard pie chart hardcoded to efectivo/Yape; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; role permissions in rules pending approval.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Non-owner role schemas/permissions undefined; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`; owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`.
- Anonymous auth confirmed for client panel; broader QR use case unconfirmed.
- "Campaña global" banner function unclear (removal pending).
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity: user hasn't confirmed; may need tuning.
- Caja redesign: user hasn't visually confirmed new tables; check readability on their screen (e.g., cramped tables).
- What "Otros" methods should include long-term (Plin, tarjeta) — currently generic label.
- Awaiting user approval on: security-rule changes (order totalAmount, payment create, paid status, kitchen transitions, attendance read) and non-atomic caja payment flow.
- User says app "isn't real-time" despite working `onSnapshot` — likely downstream of permission-denied failures; confirm after rule fixes.