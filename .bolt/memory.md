# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- **Cliente access is QR-per-mesa ONLY.** The 3 login paths ("Entrar sin correo" / "Cliente frecuente" / "Crear cuenta") never existed per user and were removed permanently. Scanning a mesa QR signs in anonymously and opens that mesa's carta directly.
- User demands full real-time behavior, end-to-end order flow, no data loss of historical orders (except approved cyclical cleanup), audits with concrete evidence, no redesign/rule changes without approval.
- Deployment: Vercel with pnpm, GitHub repo "Restaurante_00" (main); user handles pushes, Vercel redeploys on push.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages. Constructive, professional tone for client-facing guides (e.g. review prompts).

## Visual design & UX direction

- Colors/shapes/layout considered "perfect"; Caja panel authorized for redesign (ordered tables: cuentas, comprobantes Yape, historial; compact Cobrar button).
- Cobrar modal: Efectivo / Yape / Otros (Plin-tarjeta). Stamps: terracota = efectivo, verde = Yape, morado = otros. Live arqueo per method.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" system-wide; respects `prefers-reduced-motion`. Cart persists on connection loss. Live chronometer per order + yellow "Descargar ticket" PDF button.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero: ready cards with quantities + notes; live service requests.
- QR flow: no-intermediate-screen entry; offline scan shows "Reintentar"; staff scanning sees "Sesión del personal detectada".
- **Opinión (cliente)**: dynamic guide text above textarea per category (Sugerencias, Críticas constructivas, Elogios del plato, Atención y mozos, Tiempo de espera).
- **Cycle countdown component (new)**: horizontal minimalist card replacing vertical stacked counter, format `40d : 00h : 59m` — large numbers, small labels (Días/Horas/Min), live via `setInterval` (updates without reload). Red + download warning in last 5 days. Applied in every panel that had the old stacked counter (Caja, Ventas y reportes, Reseñas, Gastos).

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- QR session lifecycle: scan → auto anonymous sign-in tied to mesa; persists while client has active order; clears when Caja confirms payment and no other active order remains (`stillActive` check); different-mesa QR overrides stale session.
- **Routing**: no react-router; role-derived state in `App.tsx`. No default user, no precargadas credentials, no auto-login in staff panels (audited). Visitors without valid staff session are forced to login screen; client QR (`/mesa`) direct entry is intentional.
- `firestore.rules`: client = authed user without employee record; order flow pending_review→accepted→preparing→ready→delivered→paid; payments atomic from Caja; attendance self check-in/out; expenses/notes admin only; audit_logs admin read; default deny-all.
- **Review categories**: rules accept exactly 5: `Sugerencias`, `Críticas constructivas`, `Elogios del plato`, `Atención y mozos`, `Tiempo de espera`. `tipo` = visible filter name; old reviews normalized on read.
- pnpm-lock.yaml regenerated (9.0); fixes Vercel `ERR_PNPM_OUTDATED_LOCKFILE`.
- Prior fixes: per-source Vista general loading; Caja client-side totals; "Más vendidos" sums real importes; admin tabs all real.
- **40-day cycle (new)**: countdown to cycle close/renewal date; at zero, automatic cleanup archives/clears old records (Caja, Ventas/reportes, Reseñas, Gastos) without reload so the owner downloads sales/expenses each ~40 days for analysis; intended business rationale: periodic review improves service and sales.
- **Weekly performance bars (new)**: day grouping strictly in `America/Lima` (UTC-5) local calendar dates — no `.toISOString()`/UTC grouping; week starts lunes 00:00 local. Live-synced via `onSnapshot` to the same verified-payments source of truth as Caja, so a cobro updates the week total and the correct day bar instantly.
- Constraints: permissions enforced in Security Rules, not just UI; no invented collections; timezone-reliable timestamps; no duplicate listeners; pause and consult user on risks.
- Known issues: `registerCashPayment` non-atomic; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded; some listeners lack error callbacks.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- Fases 1 y 2 contents unknown — user must restate.
- Pending user visual testing: new countdown in each panel, weekly bars with a same-day test payment, QR flow on a real phone, Caja redesign, mesero detail, chronometer, ticket.
- Ticket PDF format preference unconfirmed; "Otros" methods scope unclear.
- "Campaña global" banner function unclear (removal pending).
- Review rules: pending user publish + testing; in-place migration of legacy category values (vs read-time normalization) unconfirmed.
- Cycle cleanup: exact archival destination/format for purged records not specified by user (assumed archive-then-clear per last turn); composite Firestore indexes: none needed yet.