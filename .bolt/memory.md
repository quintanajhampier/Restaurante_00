# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- **Cliente access is QR-per-mesa ONLY.** The 3 login paths ("Entrar sin correo" / "Cliente frecuente" / "Crear cuenta") never existed per user and were removed permanently. Scanning a mesa QR signs in anonymously and opens that mesa's carta directly.
- User demands full real-time behavior, end-to-end order flow, no data loss of historical orders, audits with concrete evidence, no redesign/rule changes without approval. Asks for load/navigation time comparison before finishing.
- Deployment: Vercel with pnpm, GitHub repo "Restaurante_00" (main); user handles pushes, Vercel redeploys on push to main.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages. Constructive, professional tone for client-facing guides (e.g. review prompts).

## Visual design & UX direction

- Colors/shapes/layout considered "perfect"; only Caja panel authorized for redesign (ordered tables: cuentas, comprobantes Yape, historial; compact Cobrar button).
- Cobrar modal: Efectivo / Yape / Otros (Plin-tarjeta). Stamps: terracota = efectivo, verde = Yape, morado = otros. Live arqueo per method; cuenta leaves mesas-por-cobrar after cobro.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" system-wide; respects `prefers-reduced-motion`. Cart persists on connection loss. Live chronometer per order + yellow "Descargar ticket" PDF button.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero: ready cards with quantities + notes; live service requests.
- QR flow: no-intermediate-screen entry; offline scan shows "Reintentar"; staff scanning sees "Sesión del personal detectada".
- **Opinión (cliente)**: dynamic guide text above textarea per category (Sugerencias, Críticas constructivas, Elogios del plato, Atención y mozos, Tiempo de espera).

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante-00`. Auth: Email/Password + Anonymous.
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- QR session lifecycle: scan → auto anonymous sign-in tied to mesa; persists while client has active order; clears when Caja confirms payment and no other active order remains (`stillActive` check); different-mesa QR overrides stale session.
- **Routing**: no react-router; "routing" is role-derived state in `App.tsx`. No default user, no precargadas credentials, no auto-login in staff panels (audited). Fixed hole: stale anonymous client session on main URL previously fell through to a default case mounting the Administrador panel; now any visitor without a valid staff session is forced to the login screen. Client QR (`/mesa`) direct entry is intentional and legitimate.
- **"Permisos insuficientes" on orders root cause**: client session mounted admin panel which listens to all `orders`; rules restrict clients to own orders. Fix removes the mount, so the error should only appear if a valid staff member reports it (then check Equipo record active + role in Firebase).
- `firestore.rules`: client = authed user without employee record; order flow pending_review→accepted→preparing→ready→delivered→paid; payments atomic from Caja; attendance self check-in/out; expenses/notes admin only; audit_logs admin read; default deny-all.
- **Review categories unified**: rules accept exactly 5 categories: `Sugerencias`, `Críticas constructivas`, `Elogios del plato`, `Atención y mozos`, `Tiempo de espera`. `tipo` stored value = visible filter name. Old reviews normalized on read. User must publish updated rules.
- pnpm-lock.yaml regenerated (9.0); fixes Vercel `ERR_PNPM_OUTDATED_LOCKFILE`.
- Prior fixes: per-source Vista general loading; Caja client-side totals; "Más vendidos" sums real importes; admin tabs all real.
- Phase plan (fases 1 y 2) approved but detail lost; awaiting user re-statement. No invented changes.
- Constraints: permissions enforced in Security Rules, not just UI; no invented collections; no limits/filters sacrificing history; timezone-reliable timestamps; no duplicate listeners; pause and consult user on risks.
- Known issues: `registerCashPayment` non-atomic; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded; some listeners lack error callbacks.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- Fases 1 y 2 contents unknown — user must restate.
- Auth/route fix pending user testing in a clean browser (or after logout); QR flow not yet tested on a real phone; visual confirmation pending for Caja redesign, mesero detail, chronometer, ticket.
- Ticket PDF format preference unconfirmed; "Otros" methods scope unclear.
- "Campaña global" banner function unclear (removal pending).
- Review rules: pending user publish + testing; in-place migration of legacy category values (vs read-time normalization) unconfirmed.
- Composite Firestore indexes: none needed yet.