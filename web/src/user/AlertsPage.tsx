import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';

type Alert = { category: string; label: string; description: string; enabled: boolean };

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [hasEnabledService, setHasEnabledService] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    api<Alert[]>('/api/me/alerts').then(setAlerts, () => setError('Could not load your alerts.'));
    api<{ enabled: boolean }[]>('/api/me/channels').then(
      (chs) => setHasEnabledService(chs.some((c) => c.enabled)),
      () => setHasEnabledService(null),
    );
  }, []);

  /** Saves immediately; on failure the switch reverts and an error is shown. */
  const toggle = async (category: string, enabled: boolean) => {
    setError(null);
    setPending(category);
    setAlerts((prev) => prev && prev.map((a) => (a.category === category ? { ...a, enabled } : a)));
    try {
      const saved = await api<Alert>(`/api/me/alerts/${category}`, { method: 'PUT', body: { enabled } });
      setAlerts((prev) => prev && prev.map((a) => (a.category === category ? saved : a)));
    } catch {
      setAlerts((prev) => prev && prev.map((a) => (a.category === category ? { ...a, enabled: !enabled } : a)));
      setError('Could not save that change. Please try again.');
    } finally {
      setPending(null);
    }
  };

  const subscribedToAny = alerts?.some((a) => a.enabled) ?? false;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Alerts</h1>
        <p className="mt-1 text-sm text-slate-500">Pick the kinds of events you want to hear about. Changes save immediately.</p>
      </div>

      {subscribedToAny && hasEnabledService === false && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="no-service-warning">
          You won't receive anything until you enable a delivery service.{' '}
          <Link className="font-medium underline" to="/services">
            Go to Services
          </Link>
        </p>
      )}
      {error && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      <div className="space-y-3">
        {alerts?.map((a) => (
          <label
            key={a.category}
            className="flex cursor-pointer items-start justify-between gap-6 rounded-xl border border-slate-200 bg-white p-5"
            data-testid={`alert-${a.category}`}
          >
            <span>
              <span className="block font-semibold">{a.label}</span>
              <span className="mt-1 block text-sm text-slate-500">{a.description}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={`${a.label} alerts`}
              className="mt-1 h-5 w-5 shrink-0 accent-slate-900"
              checked={a.enabled}
              disabled={pending === a.category}
              onChange={(e) => toggle(a.category, e.target.checked)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
