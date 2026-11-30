import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import AdminLayout from './admin/AdminLayout';
import AdminAlertsPage from './admin/AlertsPage';
import AdminNotificationsPage from './admin/NotificationsPage';
import UsersPage from './admin/UsersPage';
import { AuthProvider, RequireUser } from './lib/auth';
import Login from './pages/Login';
import Register from './pages/Register';
import AlertsPage from './user/AlertsPage';
import ServicesPage from './user/ServicesPage';
import UserLayout from './user/UserLayout';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Admin area: HTTP Basic auth, separate from user sessions (D12). */}
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="users" replace />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="alerts" element={<AdminAlertsPage />} />
          <Route path="notifications" element={<AdminNotificationsPage />} />
          {/* Absolute target: a relative "users" inside a splat route would resolve under the splat and loop. */}
          <Route path="*" element={<Navigate to="/admin/users" replace />} />
        </Route>

        {/* User app: cookie session. */}
        <Route
          path="/*"
          element={
            <AuthProvider>
              <Routes>
                <Route path="login" element={<Login />} />
                <Route path="register" element={<Register />} />
                <Route
                  element={
                    <RequireUser>
                      <UserLayout />
                    </RequireUser>
                  }
                >
                  <Route index element={<Navigate to="services" replace />} />
                  <Route path="services" element={<ServicesPage />} />
                  <Route path="alerts" element={<AlertsPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </AuthProvider>
          }
        />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
