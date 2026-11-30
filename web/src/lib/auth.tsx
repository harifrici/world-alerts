import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { api, ApiError, bumpAuthGeneration, getAuthGeneration, onSessionExpired } from './api';

export type User = { id: number; email: string; name: string; createdAt: string };

type AuthState = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, confirmPassword: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // Any later 401 from /api/me… (expired or deleted session) signs the user out locally; RequireUser then
  // redirects to /login and remembers the page. Stale 401s from before a login/logout are filtered in api().
  useEffect(() => onSessionExpired(() => setUser(null)), []);

  useEffect(() => {
    // Login/logout bump the auth generation; a /api/me response that started before either is stale and
    // must not overwrite the newer state (e.g. a slow initial 401 arriving just after a successful login).
    const startedAt = getAuthGeneration();
    api<User>('/api/me')
      .then((u) => {
        if (getAuthGeneration() === startedAt) setUser(u);
      })
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 401)) console.error(e);
        if (getAuthGeneration() === startedAt) setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const u = await api<User>('/api/auth/login', { method: 'POST', body: { email, password } });
    bumpAuthGeneration();
    setUser(u);
    setLoading(false);
  }, []);

  // Registration signs the user in (the server sets the session cookie), so it updates state exactly like login.
  const register = useCallback(async (email: string, password: string, confirmPassword: string) => {
    const u = await api<User>('/api/auth/register', { method: 'POST', body: { email, password, confirmPassword } });
    bumpAuthGeneration();
    setUser(u);
    setLoading(false);
  }, []);

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' });
    bumpAuthGeneration();
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Renders children only for a signed-in user; otherwise redirects to /login, remembering where to return. */
export function RequireUser({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="p-8 text-sm text-slate-500">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}
