# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app for a single restaurant (explicitly NOT multitenant).
- Spanish-language UI throughout.
- Roles in scope: Administrador (owner), Trabajador, Mesero, Chef, Cliente. Owner panel + waiter panel + customer view (QR orders, private reviews/opinion tab).
- Modules: Vista general (dashboard), Productos, Equipo y permisos, Ventas y reportes, Reseñas privadas, Mesas y QR, Gastos e insumos, plus Cocina, Caja, Mesero and Cliente panels.

## Brand personality & voice

- Login screen branded **Salvia** (assumed app-shell name for Casa Misti).
- Tone: clear, direct, supportive Spanish; specific user-friendly error messages.

## Visual design & UX direction

- User considers current colors and shape/layout "perfect" — design must be preserved; only functional restructuring allowed.
- Tabbed admin interface with seven top-level sections.
- Error UX: distinct messages for wrong credentials, inactive/unassigned account, no connection.
- User wants the payment-method pie chart on dashboard removed/replaced with a more legible visualization.

## Decisions, constraints & rationale

- Backend: Firebase (Auth Email/Password + Anonymous; Firestore). Firestore rules already published; env vars configured, build passing.
- Employee model: Firestore collection `employees` keyed by Auth UID; fields `role` ("owner"), `status` ("active"), `email`, `fullName`. Owner UID: `1xo464Z08TYWXFpW2I2CnAb2T3m2`. Access requires valid role + active status.
- Audit findings (to fix, per module):
  - Gastos, Equipo, Ventas/Reportes, Reseñas admin use `GenericModule` with hardcoded rows; no Firestore collections exist for gastos, empleados, asistencia, reseñas yet.
  - "Nuevo registro" buttons are dead (repair in Gastos, remove in Reseñas; remove repetitive day/week/month filter strip in Equipo).
  - Customer review form (Opinión tab) saves nothing — no submit wired.
  - Notification bell/badge counts are hardcoded.
  - Cash payments use two non-atomic writes, no idempotency (double-charge risk).
  - Kitchen shows internal table IDs, not table numbers; `preparedAt` set on "preparación" instead of "ready".
  - Payment chart only handles "efectivo"/"Yape".
- Already working and preserved: productos, mesas, pedidos, solicitudes de atención, pagos Yape — all use real `onSnapshot` listeners; cliente carrito, cocina→mesero flow, Yape comprobante verification are real-data.
- Required architecture: real-time Firestore everywhere (onSnapshot), loading/error/confirmation/disconnect states, no duplicate listeners or memory leaks, idempotent payment ops, timezone-reliable timestamps for reports.
- Role-based permissions must be enforced in Firestore Security Rules, not just UI hiding. No multitenancy; no invented collection names — inspect existing structure first.
- Chef marking order "ready" must notify waiter panel; waiter status updates must reach customer; customer requests (cremas, adicionales, bebidas, atención) must reach waiter in real time.

## Open questions & assumptions

- Login flow staged but not yet confirmed working in Preview.
- Non-owner roles are required by the audit (trabajador, mesero, chef, cliente) but schema/permissions for them not yet defined.
- Salvia vs Casa Misti relationship still unclarified.
- Anonymous auth use case (possibly QR customer views) unconfirmed.
- Whether removal of the "campaña global" banner across panels is needed depends on whether it has a real function.