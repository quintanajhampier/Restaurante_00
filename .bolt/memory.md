# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Staff panels: Administrador, Cocina, Caja, Mesero. Cliente access exclusively via QR (`/mesa/<token>`); cliente entry point removed from LoginScreen. Roles: owner, trabajador, mesero, chef, cliente.
- Cliente components (ClientApp, TableGate, menú/pedidos/opinión screens, anonymous auth) preserved intact.
- User expects full real-time behavior, technical audits with concrete file/collection evidence; no redesign, no invented collections, no rule changes without approval.
- Deployment: Vercel with pnpm, GitHub repo "Restaurante_00". Workspace is NOT a git clone — user handles commits/pushes via Bolt sync or manually.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- Overall colors/shapes/layout "perfect"; Caja panel authorized for redesign: ordered tables (cuentas, comprobantes Yape, historial) with columns (mesa, pedido, hora, importe, estado).
- Caja "Cobrar" modal: Efectivo, Yape, Otros/Plin-tarjeta; optional reference; payment stamps: terracota = efectivo, verde = Yape, morado = otros. Daily arqueo per method + total, real-time.
- Cuenta leaves mesas-por-cobrar after cobro; compact Cobrar button; tabbed admin (Vista general, Productos, Equipo, Ventas, Reseñas, Mesas y QR, Gastos) with per-source loading states.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" ambient lights system-wide; respects `prefers-reduced-motion`.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero cards show dish quantities + client notes. Cliente Pedidos: live chronometer + yellow "Descargar ticket".

## Decisions, constraints & rationale

- Firebase single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`, plus QR/session collections `table_sessions`, `table_credentials` (reuse; do not duplicate).
- Admin → Mesas y QR: each mesa has a unique permanent link (`/mesa/<token>`, high-entropy token; stored encrypted + hashed, never plaintext). Admin can copy/view/revoke/regenerate; link auto-generated on mesa creation. Revoked link blocks access immediately.
- Session model (hardened in QR-continuación fix): every access to `/mesa/<token>` goes through TableGate validation — App.tsx no longer lets an already-authenticated Firebase user enter ClientApp directly. Server `resume` validates: link → mesa, session open and belonging to that mesa, and that this phone is a participant (joins if not); it always returns a fresh credential (custom token) that the client signs in with before entering — guaranteeing fresh auth claims. Client identity is reused across reloads (no new anonymous users per reload), and staff identities are never reused for cliente sessions.
- Session ends only when Caja confirms payment of all its orders; mesa then released and the same QR starts a new session (server detects the stale saved session and joins/creates the mesa's open session automatically).
- Firestore rules already cover: credentials server-only, sessions readable by participants, orders require open session. Server env vars on Vercel: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `QR_ENCRYPTION_KEY` (never store values in memory or repo).
- `pnpm-lock.yaml` regenerated (v9.0) fixing Vercel `ERR_PNPM_OUTDATED_LOCKFILE`; user commits/pushes it.
- Full `firestore.rules` delivered previously (user must publish in console); client = authed user without employee record; status transitions for staff; default deny-all.
- Known remaining issues: cocina shows `tableId` not table number; `registerCashPayment` non-atomic; Gastos/Reseñas admin use hardcoded `GenericModule` rows; listeners lack error callbacks; chef sets `preparedAt` early; notification badge counts hardcoded; some pre-existing type errors in data layer (don't break the build).
- Constraints: enforce permissions in Security Rules; no invented collections; timezone-reliable timestamps; no duplicate listeners; no production deploys or rules publishing without approval. Build-only changes approved for the QR session-validation fix (build passes; not deployed).

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- User must: set Vercel env vars, publish rules, push/sync main branch, then live-test QR flow: scan → reload (direct entry expected) → Caja closes session → rescan same QR (new session expected).
- Bubble-effect intensity pending tuning; Caja redesign, mesero detail, chronometer, ticket button not visually confirmed.
- Ticket format (PDF vs image) unconfirmed; "Otros" methods scope unclear; "Campaña global" banner function unclear.
- Verify against new rules after deploy: kitchen delivered transition, attendance for non-owners, and the new resume/participant validation path.