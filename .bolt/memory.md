# Project memory

## Product intent & audience

- **Casa Misti**: restaurant management app ("Salvia" branded shell/login) for a single restaurant (NOT multitenant). Spanish-language UI.
- Panels: Administrador, Cliente, Cocina, Caja, Mesero. Roles: owner, trabajador, mesero, chef, cliente.
- **Cliente access is QR-per-mesa ONLY.** The 3 login paths ("Entrar sin correo" / "Cliente frecuente" / "Crear cuenta") never existed per user and were removed permanently (`LoginScreen`/`QuickClient` deleted). Scanning a mesa QR signs in anonymously automatically and opens that mesa's carta directly.
- User demands full real-time behavior, end-to-end order flow, no data loss of historical orders, audits with concrete file/collection evidence, no redesign or rule changes without approval. Asks for load/navigation time comparison before finishing. Strongly speed-sensitive: QR entry must be near-instant for paying customers.
- Deployment: Vercel with pnpm, GitHub repo "Restaurante_00" (main branch); user handles pushes, Vercel redeploys on push to main.

## Brand personality & voice

- Clear, direct, supportive Spanish; specific user-facing error messages.

## Visual design & UX direction

- Colors/shapes/layout considered "perfect"; only Caja panel authorized for redesign (ordered tables: cuentas, comprobantes Yape, historial; clear columns; compact Cobrar button).
- Cobrar modal: Efectivo / Yape / Otros (Plin-tarjeta), optional reference, manual Yape registration. Stamps: terracota = efectivo, verde = Yape, morado = otros. Live arqueo per method + total; cuenta leaves mesas-por-cobrar after cobro.
- Tabbed admin: Vista general, Productos, Equipo, Ventas/Reportes, Reseñas, Mesas y QR, Gastos e insumos; per-source loading states. Mesas y QR: token per mesa, direct link entry.
- Cliente bottom nav: Menú, Pedidos, Opinión. "Efecto burbuja" (soft blurred floating lights) system-wide; respects `prefers-reduced-motion`. Cart persists on connection loss. Live chronometer per order + yellow "Descargar ticket" PDF button.
- Cocina kanban: Aceptados, En preparación, Listos para entregar. Mesero: ready cards with quantities + notes; live service requests.
- QR flow UX: scanning must show "MESA 0X" immediately with the real table number from the QR token (never "?" or empty menu); menu loads beneath with "Cargando menú…"/"Reconectando…" states instead of blank screens. Offline scan shows "Reintentar" notice; staff scanning sees "Sesión del personal detectada" notice instead of the carta.

## Decisions, constraints & rationale

- Firebase, single init in `src/lib/firebase.ts`, project `restaurante_00`. Auth: Email/Password + Anonymous. Firestore now initialized with auto channel detection (faster first connection on mobile networks; fixes ~1 min QR entry delays).
- Collections: `orders`, `payments`, `service_requests`, `tables`, `products`, `categories`, `employees`, `attendance`, `reviews`, `expenses`, `employee_notes`, `audit_logs`.
- **QR session lifecycle (user-specified)**: scan → auto anonymous sign-in tied to that mesa; session persists in the browser across reloads/power-off while the client has any active order; session auto-clears only when Caja confirms payment (cash `registerCashPayment` OR `verifyPayment` for Yape/comprobante) and no other active order remains on the mesa (`stillActive` check). A scanned QR for a different mesa overrides a stale saved session.
- **QR entry performance fix (this session)**: `/mesa` route no longer waits for the full live tables feed to resolve the mesa. It resolves the QR token via a single direct read (getDoc by token) for instant table number + menu entry; live feed continues in parallel for realtime updates. This fixed: empty menu on scan, "?" table number, ~1 min entry delay.
- **Full `firestore.rules` delivered and published by user**: client = authed user without employee record; order status flow pending_review→accepted→preparing→ready (kitchen)→delivered (waiter)→paid (cashier); payments atomic from Caja; reviews client-create/admin-manage; attendance self check-in/out; expenses/notes admin only; audit_logs admin read; default deny-all.
- pnpm-lock.yaml regenerated (9.0); fixes Vercel `ERR_PNPM_OUTDATED_LOCKFILE`.
- Prior fixes: per-source Vista general loading; Caja client-side totals + method registration; real client totals; "Más vendidos" sums real importes; admin tabs all real.
- Phase plan (fases 1 y 2) approved by user but detail lost in prior session; awaiting user re-statement before continuing. No invented changes.
- Constraints: permissions enforced in Security Rules, not just UI; no invented collections; no limits/filters sacrificing history; timezone-reliable timestamps; no duplicate listeners; pause and consult user on detected risks.
- Known issues: `registerCashPayment` non-atomic; chef sets `preparedAt` on "preparación" not "ready"; notification badge counts hardcoded; some listeners lack error callbacks. Console permissions error on `expenses` read for non-admin roles is expected rules behavior, not a bug.

## Open questions & assumptions

- Salvia vs Casa Misti naming unclarified.
- Owner UID `1xo464Z08TYWXFpW2I2CnAb2T3m2`; `employees/{uid}` keyed by Auth UID with `role`, `status`, `email`, `fullName`.
- Exact contents of fases 1 y 2 unknown — user must restate them.
- QR speed fix not yet confirmed by user on real phone with mobile data; visual confirmation pending for Caja redesign, mesero detail, chronometer, ticket.
- Ticket PDF format implemented but preference unconfirmed; "Otros" methods scope unclear.
- "Campaña global" banner function unclear (removal pending).
- Composite Firestore indexes: none needed yet.