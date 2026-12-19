import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ClientRoutes } from './ClientApp'
import { AuthProvider } from './lib/auth'
import { ErrorBoundary } from './components/ErrorBoundary'
import './index.css'

// El menú del cliente vive en rutas propias (/mesa, /menu) separadas
// del panel del personal. Ambas comparten autenticación y listeners.
function Root() {
  const path = window.location.pathname
  if (path.startsWith('/mesa') || path === '/menu') return <ClientRoutes />
  return <App />
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <Root />
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)
