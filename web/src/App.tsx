import { useEffect, useState } from 'react';

type Status = 'loading' | 'ok' | 'down';

export default function App() {
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((body: { ok: boolean }) => setStatus(body.ok ? 'ok' : 'down'))
      .catch(() => setStatus('down'));
  }, []);

  const color = { loading: 'bg-slate-400', ok: 'bg-emerald-500', down: 'bg-rose-500' }[status];

  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-2xl font-semibold">World Alerts</h1>
      <p className="mt-4 flex items-center gap-2 text-sm text-slate-600">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} data-testid="api-dot" />
        API: <span data-testid="api-status">{status}</span>
      </p>
    </main>
  );
}
