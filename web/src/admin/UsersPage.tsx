import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, issueFor } from '../lib/api';

type User = { id: number; email: string; name: string; createdAt: string };
type Draft = { email: string; name: string; password: string };

const emptyDraft: Draft = { email: '', name: '', password: '' };
const input = 'w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-slate-500 focus:outline-none';
const btn = 'rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50';

function FieldError({ err, field }: { err: unknown; field: string }) {
  const msg = issueFor(err, field);
  return msg ? <p className="mt-1 text-xs text-rose-600">{msg}</p> : null;
}

function errorBanner(err: unknown) {
  if (!err) return null;
  if (err instanceof ApiError && err.status === 401) {
    return (
      <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
        Admin sign-in required.{' '}
        <a className="font-medium underline" href="/api/admin/session">
          Sign in
        </a>
      </p>
    );
  }
  const msg = err instanceof ApiError ? err.message : 'Something went wrong';
  return <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{msg}</p>;
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = useCallback(() => {
    api<User[]>('/api/admin/users').then(setUsers, setLoadError);
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold">Users</h1>
        <p className="mt-1 text-sm text-slate-500">Users can't register themselves; create them here.</p>
      </div>
      <CreateUser onCreated={load} />
      {errorBanner(loadError)}
      {users && (
        <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Email</th>
              <th className="px-4 py-2 font-medium">Created</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {users.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                  No users yet.
                </td>
              </tr>
            )}
            {users.map((u) => (
              <UserRow key={u.id} user={u} onChange={load} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function CreateUser({ onCreated }: { onCreated: () => void }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api('/api/admin/users', { method: 'POST', body: draft });
      setDraft(emptyDraft);
      onCreated();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold">New user</h2>
      <div className="grid grid-cols-3 gap-3">
        {(['name', 'email', 'password'] as const).map((f) => (
          <label key={f} className="text-xs text-slate-600">
            {f[0]!.toUpperCase() + f.slice(1)}
            <input
              className={input}
              type={f === 'password' ? 'password' : f === 'email' ? 'email' : 'text'}
              value={draft[f]}
              onChange={(e) => setDraft({ ...draft, [f]: e.target.value })}
              autoComplete="off"
            />
            <FieldError err={err} field={f} />
          </label>
        ))}
      </div>
      {err instanceof ApiError && err.issues.length === 0 && errorBanner(err)}
      <button className={`${btn} bg-slate-900 text-white hover:bg-slate-700`} disabled={busy}>
        Create user
      </button>
    </form>
  );
}

function UserRow({ user, onChange }: { user: User; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({ email: user.email, name: user.name, password: '' });
  const [err, setErr] = useState<unknown>(null);

  const save = async () => {
    setErr(null);
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: draft });
      setEditing(false);
      onChange();
    } catch (e) {
      setErr(e);
    }
  };

  const remove = async () => {
    if (!confirm(`Delete ${user.email}? Their channels, alerts and notification history are deleted too.`)) return;
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'DELETE' });
      onChange();
    } catch (e) {
      setErr(e);
    }
  };

  if (!editing) {
    return (
      <tr className="border-t border-slate-100">
        <td className="px-4 py-2">{user.name}</td>
        <td className="px-4 py-2">{user.email}</td>
        <td className="px-4 py-2 text-slate-500">{new Date(user.createdAt).toLocaleString()}</td>
        <td className="space-x-2 px-4 py-2 text-right">
          <button className={`${btn} text-slate-700 hover:bg-slate-100`} onClick={() => setEditing(true)}>
            Edit
          </button>
          <button className={`${btn} text-rose-600 hover:bg-rose-50`} onClick={remove}>
            Delete
          </button>
          {errorBanner(err)}
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-slate-100 bg-slate-50 align-top">
      <td className="px-4 py-2">
        <input className={input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <FieldError err={err} field="name" />
      </td>
      <td className="px-4 py-2">
        <input className={input} value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
        <FieldError err={err} field="email" />
      </td>
      <td className="px-4 py-2">
        <input
          className={input}
          type="password"
          placeholder="New password (optional)"
          value={draft.password}
          onChange={(e) => setDraft({ ...draft, password: e.target.value })}
          autoComplete="new-password"
        />
        <FieldError err={err} field="password" />
      </td>
      <td className="space-x-2 px-4 py-2 text-right whitespace-nowrap">
        <button className={`${btn} bg-slate-900 text-white`} onClick={save}>
          Save
        </button>
        <button
          className={`${btn} text-slate-600 hover:bg-slate-100`}
          onClick={() => {
            setEditing(false);
            setErr(null);
            setDraft({ email: user.email, name: user.name, password: '' });
          }}
        >
          Cancel
        </button>
        {err instanceof ApiError && err.issues.length === 0 && errorBanner(err)}
      </td>
    </tr>
  );
}
