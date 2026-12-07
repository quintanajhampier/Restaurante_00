# Restaurante_00

Sistema de operación para un solo restaurante: menú para clientes, pedidos en vivo, cocina, atención de mesas, caja y administración.

## Arquitectura

- **Frontend:** React 19, TypeScript y Vite.
- **Identidad:** Firebase Authentication (correo/contraseña para personal y acceso anónimo para clientes).
- **Datos en tiempo real:** Cloud Firestore con listeners `onSnapshot`.
- **Backend confiable:** Firebase Cloud Functions v2 con Firebase Admin SDK. Los importes de pedidos y los cambios de pagos se calculan/verifican en el servidor.
- **Imágenes de productos:** Cloudinary (configuración del preset independiente de Firebase Storage).

El sistema es para un restaurante; no es multitenant.

## Requisitos

- Node.js 22 o superior.
- npm.
- Firebase CLI actualizado.
- Un proyecto Firebase configurado con Authentication, Firestore, Functions y (solo si se usa) Cloud Storage.
- Una cuenta de Cloudinary si se mantiene la carga actual de imágenes.

## Desarrollo local

1. Clona el repositorio.
2. Instala dependencias: `npm ci`.
3. Copia `.env.example` a `.env.local` y completa la configuración pública de Firebase y Cloudinary.
4. Ejecuta `npm run dev`.

Antes de crear una versión, ejecuta:

```bash
npm run typecheck
npm run build
```

Funciones:

```bash
cd functions
npm install
npm run build
```

## Firebase

El alias predeterminado está en `.firebaserc` y apunta a `restaurante-00`. Verifica que ese sea el proyecto correcto antes de desplegar.

Habilita en Authentication:
- Email/Password para los trabajadores.
- Anonymous para los clientes.

Despliega reglas, índices y funciones después de probar primero en un proyecto de pruebas o en Firebase Emulator Suite:

```bash
firebase emulators:start
firebase deploy --only firestore:rules,firestore:indexes,storage
firebase deploy --only functions
```

No despliegues estas reglas antes de tener las funciones publicadas: las escrituras de pedidos y pagos desde el navegador se han bloqueado intencionalmente y ahora dependen de las funciones callable.

La primera instalación de Functions puede solicitar vincular facturación (plan Blaze). Revisa el coste esperado de Functions, Firestore y otros servicios antes de activar producción.

## Variables de entorno

Las variables `VITE_*` son visibles en el navegador. No pongas secretos privados en ellas. Las credenciales de Firebase Admin SDK y secretos de proveedores deben permanecer en configuración segura del entorno de Functions, nunca en el frontend.

La carga actual de Cloudinary usa un upload preset desde el navegador. Configura ese preset con restricciones estrictas (formatos, tamaño, carpeta y límites) en Cloudinary. Para un entorno de alto riesgo, migra a firmas de subida generadas por backend antes de abrir la aplicación a público amplio.

## Flujos principales

- Cliente crea pedido: la función valida mesa/productos, fija precios y guarda el total.
- Cocina: recibe cambios en Firestore en tiempo real y avanza los estados permitidos.
- Mesero: entrega pedidos listos y procesa solicitudes de atención.
- Personal: registra entrada y salida una sola vez por día, con fecha oficial de America/Lima.
- Caja: registra efectivo o verifica el aviso de Yape; el importe se compara con el total guardado del pedido.
- Administración: administra productos, mesas, trabajadores, gastos, reportes y reseñas.

## Seguridad

- Las reglas de Firestore aplican denegación por defecto.
- El cliente no puede escribir directamente pedidos ni pagos.
- Las funciones validan identidad, rol activo y estado del pedido.
- Los pagos se registran en transacciones de Firestore e intentan ser idempotentes.
- Los registros de auditoría se escriben desde el servidor.

## Estado de validación

La CI ejecuta typecheck/build del frontend y compilación de Functions. La validación en CI no sustituye las pruebas con Firebase Emulator ni las pruebas de aceptación en el proyecto Firebase real (roles, mesas, pedidos concurrentes, cobros, denegaciones y recuperación de conexión).
