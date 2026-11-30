import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';

type Category = 'news' | 'markets' | 'disasters';
type Row = { id: number; email: string; name: string; categories: Record<Category, boolean> };
const CATEGORIES: { key: Category; label: string }[] = [
  { key: 'news', label: 'News' },
  { key: 'markets', label: 'Markets' },
  { key: 'disasters', label: 'Disasters' },
];

export default function AdminAlertsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [filter, setFilter] = useState<Category | 'all'>('all');

  useEffect(() => {
    api<Row[]>('/api/admin/alerts').then(setRows, setError);
  }, []);

  const visible = rows?.filter((r) => filter === 'all' || r.categories[filter]) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">Alerts</h1>
          <p className="mt-1 text-sm text-slate-500">Who is subscribed to what. Users manage their own subscriptions.</p>
        </div>
        <label className="text-sm text-slate-600">
          Show{' '}
          <select className="rounded-md border border-slate-300 px-2 py-1" value={filter} onChange={(e) => setFilter(e.target.value as Category | 'all')}>
            <option value="all">all users</option>
            {CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                subscribed to {c.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error != null && <AdminError err={error} />}
      {rows && (
        <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">User</th>
              {CATEGORIES.map((c) => (
                <th key={c.key} className="px-4 py-2 text-center font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                  No users match.
                </td>
              </tr>
            )}
            {visible.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="px-4 py-2">
                  <div>{r.name}</div>
                  <div className="text-xs text-slate-500">{r.email}</div>
                </td>
                {CATEGORIES.map((c) => (
                  <td key={c.key} className="px-4 py-2 text-center" data-testid={`alert-${r.id}-${c.key}`}>
                    {r.categories[c.key] ? <span className="text-emerald-600">● on</span> : <span className="text-slate-300">off</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function AdminError({ err }: { err: unknown }) {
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
  return <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{err instanceof ApiError ? err.message : 'Something went wrong'}</p>;
}
