import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { ApiError, issueFor } from '../lib/api';
import { useAuth } from '../lib/auth';

/** Self-registration (T17): email + password twice. The server validates everything and signs the user in. */
export default function Register() {
  const { user, loading, register } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (!loading && user) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await register(email, password, confirmPassword);
      navigate('/services', { replace: true });
    } catch (error) {
      setErr(error);
    } finally {
      setBusy(false);
    }
  };

  // 409 = email already registered: shown under the email field, with the server's "Sign in instead" message.
  const duplicate = err instanceof ApiError && err.status === 409 ? err.message : undefined;
  const fieldErrors = {
    email: issueFor(err, 'email') ?? duplicate,
    password: issueFor(err, 'password'),
    confirmPassword: issueFor(err, 'confirmPassword'),
  };
  const otherError =
    err != null && !Object.values(fieldErrors).some(Boolean) ? 'Registration failed, try again' : null;

  const input = 'mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';
  const fieldError = (msg?: string) => msg && <span className="mt-1 block text-xs text-rose-600">{msg}</span>;

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm" noValidate>
        <div>
          <h1 className="text-xl font-semibold">Create an account</h1>
          <p className="mt-1 text-sm text-slate-500">Get alerts about world events by email or Slack.</p>
        </div>
        <label className="block text-sm text-slate-700">
          Email
          <input className={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          {fieldError(fieldErrors.email)}
        </label>
        <label className="block text-sm text-slate-700">
          Password
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {fieldError(fieldErrors.password) ?? <span className="mt-1 block text-xs text-slate-400">At least 8 characters.</span>}
        </label>
        <label className="block text-sm text-slate-700">
          Confirm password
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
          {fieldError(fieldErrors.confirmPassword)}
        </label>
        {otherError && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{otherError}</p>}
        <button className="w-full rounded-md bg-slate-900 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
        <p className="text-center text-sm text-slate-500">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-slate-900 underline">
            Sign in
          </Link>
        </p>
      </form>
    </main>
  );
}
