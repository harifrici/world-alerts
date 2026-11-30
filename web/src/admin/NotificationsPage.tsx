import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, issueFor } from '../lib/api';
import { AdminError } from './AlertsPage';

type Item = {
  id: number;
  sentAt: string;
  status: 'sent' | 'failed';
  channel: string;
  error: string | null;
  previewUrl: string | null;
  user: { id: number; email: string; name: string };
  event: { id: number; title: string; category: string; source: string; severity: string | null };
};
type Page = { items: Item[]; totals: Record<string, number>; nextBefore: number | null };

export default function AdminNotificationsPage() {
  const [status, setStatus] = useState<'all' | 'sent' | 'failed'>('all');
  const [items, setItems] = useState<Item[]>([]);
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (before?: number) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ limit: '50' });
        if (status !== 'all') qs.set('status', status);
        if (before) qs.set('before', String(before));
        const page = await api<Page>(`/api/admin/notifications?${qs}`);
        setItems((prev) => (before ? [...prev, ...page.items] : page.items));
        setTotals(page.totals);
        setNextBefore(page.nextBefore);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [status],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Notifications</h1>
      <TriggerForm onTriggered={() => setTimeout(() => void load(), 1500)} />

      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-600" data-testid="totals">
          <span className="text-emerald-700">{totals.sent ?? 0} sent</span> · <span className="text-rose-700">{totals.failed ?? 0} failed</span>
        </p>
        <div className="flex items-center gap-2 text-sm">
          <select className="rounded-md border border-slate-300 px-2 py-1" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">All statuses</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
          </select>
          <button className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>

      {error != null && <AdminError err={error} />}

      <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">When</th>
            <th className="px-3 py-2 font-medium">User</th>
            <th className="px-3 py-2 font-medium">Event</th>
            <th className="px-3 py-2 font-medium">Channel</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && !loading && (
            <tr>
              <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                No notifications yet.
              </td>
            </tr>
          )}
          {items.map((n) => (
            <tr key={n.id} className="border-t border-slate-100 align-top" data-testid={`notification-${n.id}`}>
              <td className="px-3 py-2 whitespace-nowrap text-slate-500">{new Date(n.sentAt).toLocaleString()}</td>
              <td className="px-3 py-2">{n.user.email}</td>
              <td className="px-3 py-2">
                <div>{n.event.title}</div>
                <div className="text-xs text-slate-500">
                  {[n.event.category, n.event.severity, n.event.source].filter(Boolean).join(' · ')}
                </div>
              </td>
              <td className="px-3 py-2">{n.channel}</td>
              <td className="px-3 py-2">
                {n.status === 'sent' ? (
                  <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">sent</span>
                ) : (
                  <span className="rounded bg-rose-50 px-2 py-0.5 text-xs text-rose-700" title={n.error ?? undefined}>
                    failed
                  </span>
                )}
                {n.error && <div className="mt-1 max-w-xs truncate text-xs text-rose-600" title={n.error}>{n.error}</div>}
              </td>
              <td className="px-3 py-2 text-right">
                {n.previewUrl && (
                  // Ethereal previews are public to anyone with the URL: admin-only view (T6 note).
                  <a className="text-slate-700 underline" href={n.previewUrl} target="_blank" rel="noreferrer">
                    View
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {nextBefore && (
        <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => void load(nextBefore)} disabled={loading}>
          Load more
        </button>
      )}
    </div>
  );
}

const emptyEvent = { category: 'disasters', title: '', body: '', url: '', severity: '' };

function TriggerForm({ onTriggered }: { onTriggered: () => void }) {
  const [draft, setDraft] = useState(emptyEvent);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      await api('/api/admin/events/manual', { method: 'POST', body: draft });
      setDone(`"${draft.title}" stored, sending in the background. The list refreshes shortly.`);
      setDraft(emptyEvent);
      onTriggered();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-slate-500 focus:outline-none';
  const field = (name: keyof typeof emptyEvent, label: string, el: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs text-slate-600">
      {label}
      {el}
      {issueFor(err, name) && <span className="text-rose-600">{issueFor(err, name)}</span>}
    </label>
  );
  const text = (name: keyof typeof emptyEvent, placeholder = '') => (
    <input className={input} value={draft[name]} placeholder={placeholder} onChange={(e) => setDraft({ ...draft, [name]: e.target.value })} />
  );

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" data-testid="trigger-form">
      <h2 className="text-sm font-semibold">Trigger event</h2>
      <p className="text-xs text-slate-500">Creates a manual event and notifies everyone subscribed to its category.</p>
      <div className="grid grid-cols-4 gap-3">
        {field(
          'category',
          'Category',
          <select className={input} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
            <option value="news">News</option>
            <option value="markets">Markets</option>
            <option value="disasters">Disasters</option>
          </select>,
        )}
        <div className="col-span-2">{field('title', 'Title', text('title', 'M6.4 earthquake off the coast'))}</div>
        {field('severity', 'Severity (optional)', text('severity', 'M6.4'))}
        <div className="col-span-2">{field('body', 'Details (optional)', text('body'))}</div>
        <div className="col-span-2">{field('url', 'Link (optional)', text('url', 'https://…'))}</div>
      </div>
      {err instanceof ApiError && err.issues.length === 0 && <AdminError err={err} />}
      {done && <p className="text-sm text-emerald-700" data-testid="trigger-done">{done}</p>}
      <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50" disabled={busy}>
        {busy ? 'Triggering…' : 'Trigger event'}
      </button>
    </form>
  );
}
