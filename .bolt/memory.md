# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Login working. Roles: owner, trabajador, mesero, chef, cliente (anonymous).
- User expects full real-time behavior and complete restaurant flow logic (pedidos end-to-end); reports incomplete/buggy UX. Demands technical audits with concrete file/function/collection evidence; no redesign, no invented collections, no rule changes without approval.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- User considers current colors, shapes, layout "perfect" overall — Caja panel explicitly authorized for redesign ("está feo y desordenado"): ordered tables (cuentas, comprobantes Yape, historial) with clear columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" opens modal with 3 methods: Efectivo, Yape, Otros (Plin/tarjeta), optional reference/operation-number field. Manual Yape registration supported.
- Payment-method color stamps in Caja history: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo (per method + total).
- **Cobrar button sizing fixed**: was stretched full-width by conflicting style classes; now compact, table-text sized.
- **Cobro UX**: after confirming method + "Confirmar cobro", the cuenta must leave the mesas-por-cobrar list automatically; arqueo updates in real time per cobro. User wants a "professional" cobros system.
- Tabbed admin interface: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos.
- Vista general loading: per-source loading states with inline warnings (no all-or-nothing spinner).
- **Cliente bottom nav**: 3 buttons (Menú, Pedidos, Opinión) evenly centered.
- **"Efecto burbuja" system-wide**: soft blurred multicolor floating lights in all panels + rotating gradient ring on login card, brand tones (terracota, verde, ámbar), via pseudo-elements. Respects `prefers-reduced-motion`. Intensity pending confirmation.
- Cocina kanban: "Por aceptar" removed — remaining: Aceptados, En preparación, Listos para entregar.
- **Mesero panel**: "Listo para entregar" cards show dish names with quantities (e.g. "2× Arroz chaufa") + client notes — user demanded this so the mesero knows exactly what to carry.
- **Cliente Pedidos**: live chronometer per order from time taken ("Esperando: 3:42"), stops automatically when mesero confirms entrega ("Entregado en X min"). Plus a **yellow "Descargar ticket" button** per order generating a downloadable comprobante (mesa, order number, date, dishes, quantities, prices, total) — user wants clients to have the ticket on their phone to save paper.
- **Caja**: each mesa-por-cobrar lists the pedido detail with dish names and quantities ("Mesa 1: 2× Lomo saltado, 1× Chicha…") to avoid confusion at cobro — user explicitly requested this.

## Decisions, constraints & rationale

- Backend: Firebase — single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth Email/Password + Anonymous. Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `employees`, attendance (asistencia).
- Real-time listeners (`onSnapshot` + unsubscribe) exist for orders/payments/tables/service_requests/products.
- **Fixed:**
  - Vista general per-source load/error handling.
  - Caja computes totals client-side from real product prices; all Cobrar flows (efectivo/yape/otros) register correct amount + method.
  - Cliente sees real total in Pagos.
  - Cocina "Entregado al mesero" and "Por aceptar" removed (new orders enter as "Aceptados", start `pending_review` server-side, bypassed in UI).
  - "Más vendidos" sums real importes in Vista general and Reportes.
  - Equipo buttons use shared data-layer functions with error surfacing.
  - Caja redesign: cobrar modal (3 methods), tables for cuentas/comprobantes/historial, arqueo per method, compact Cobrar button, auto-removal of cuenta after cobro, per-mesa dish detail.
  - Mesero panel shows dishes/quantities/notes per pedido.
  - Cliente Pedidos: live chronometer (stops on mesero entrega confirmation) + yellow "Descargar ticket" button generating downloadable comprobante.
  - **Security rules updated**: caja may register payments with any method (efectivo/yape/otros), amount/status validated. Previously only efectivo allowed → yape/otros writes silently rejected (root cause of arqueo stuck at 0). Rules take effect when deployed/published to Firebase.
- **Unfixed root causes (rules vs. frontend writes, need user approval):**
  - `createOrder` writes real `totalAmount` but rules require `totalAmount == 0` → permission-denied.
  - Payment `create` restricted to `cashier` → anonymous client can't pay.
  - Cashier can't set `status:'paid'` (backend-only) → cash/Yape verification blocked.
  - Non-owner workers: attendance listener blocked by rules.
  - Kitchen `delivered` transition may still need a rule change — verify.
- Other known issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin still use `GenericModule` hardcoded rows; listeners lack error callbacks; dashboard pie chart hardcoded (being replaced by arqueo in Caja); chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded.
- Constraints: enforce permissions in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; role permissions in rules pending approval.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Non-owner role schemas/permissions undefined; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`; owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`.
- Anonymous auth confirmed for client panel; broader QR use case unconfirmed.
- "Campaña global" banner function unclear (removal pending).
- Composite Firestore indexes: none needed yet.
- Bubble-effect intensity: pending user confirmation/tuning.
- Caja redesign, Cobrar button, mesero dish detail, chronometer, ticket button: not yet visually confirmed by user.
- Ticket download format (PDF vs image) implemented but user preference unconfirmed.
- What "Otros" methods should include long-term (Plin, tarjeta) — currently generic label.
- Updated payment security rules only take effect once published/deployed — verify yape/otros cobros post-deploy.
- Awaiting user approval on remaining security-rule changes (order totalAmount, payment create for anonymous, paid status, kitchen transitions, attendance read) and non-atomic caja payment flow.
- User says app "isn't real-time" despite working `onSnapshot` — likely downstream of permission-denied failures; re-verify after rule fixes.