import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import App from './App';
import AdminLayout, { ComingSoon } from './admin/AdminLayout';
import UsersPage from './admin/UsersPage';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<App />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="users" replace />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="alerts" element={<ComingSoon title="Alerts" task="T10" />} />
          <Route path="notifications" element={<ComingSoon title="Notifications" task="T10" />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
