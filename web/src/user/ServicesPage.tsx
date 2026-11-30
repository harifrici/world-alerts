import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, issueFor } from '../lib/api';

type ConfigField = { name: string; label: string; input: 'email' | 'url' | 'text'; placeholder?: string; help?: string };
type ChannelView = {
  type: string;
  label: string;
  configFields: ConfigField[];
  enabled: boolean;
  config: Record<string, unknown>;
};

export default function ServicesPage() {
  const [channels, setChannels] = useState<ChannelView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ChannelView[]>('/api/me/channels').then(setChannels, () => setError('Could not load your services.'));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Services</h1>
        <p className="mt-1 text-sm text-slate-500">Choose where your alerts are delivered. Every enabled service receives every alert.</p>
      </div>
      {error && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {channels?.map((c) => <ChannelCard key={c.type} initial={c} />)}
    </div>
  );
}

/** Rendered entirely from the server's channel description, so a new channel needs no UI code (D35). */
function ChannelCard({ initial }: { initial: ChannelView }) {
  const [saved, setSaved] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [config, setConfig] = useState<Record<string, string>>(() =>
    Object.fromEntries(initial.configFields.map((f) => [f.name, String(initial.config[f.name] ?? '')])),
  );
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [flash, setFlash] = useState<{ kind: 'ok' | 'error'; text: string; link?: string } | null>(null);

  const dirty =
    enabled !== saved.enabled || saved.configFields.some((f) => config[f.name] !== String(saved.config[f.name] ?? ''));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setErr(null);
    setFlash(null);
    try {
      const next = await api<ChannelView>(`/api/me/channels/${saved.type}`, { method: 'PUT', body: { enabled, config } });
      setSaved(next);
      setEnabled(next.enabled);
      setConfig(Object.fromEntries(next.configFields.map((f) => [f.name, String(next.config[f.name] ?? '')])));
      setFlash({ kind: 'ok', text: 'Saved.' });
    } catch (e) {
      setErr(e);
      if (!(e instanceof ApiError && e.issues.length)) setFlash({ kind: 'error', text: 'Could not save.' });
    } finally {
      setBusy(null);
    }
  };

  const sendTest = async () => {
    setBusy('test');
    setFlash(null);
    try {
      const res = await api<{ previewUrl?: string }>(`/api/me/channels/${saved.type}/test`, { method: 'POST' });
      setFlash({ kind: 'ok', text: 'Test sent.', link: res.previewUrl });
    } catch (e) {
      setFlash({ kind: 'error', text: e instanceof ApiError ? e.message : 'Test failed.' });
    } finally {
      setBusy(null);
    }
  };

  const input = 'mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';
  const btn = 'rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50';

  return (
    <form onSubmit={save} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5" data-testid={`channel-${saved.type}`}>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{saved.label}</h2>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="h-4 w-4 accent-slate-900" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          {enabled ? 'Enabled' : 'Disabled'}
        </label>
      </div>

      {saved.configFields.map((f) => (
        <label key={f.name} className="block text-sm text-slate-700">
          {f.label}
          <input
            className={input}
            type={f.input}
            placeholder={f.placeholder}
            value={config[f.name] ?? ''}
            onChange={(e) => setConfig({ ...config, [f.name]: e.target.value })}
          />
          {f.help && <span className="mt-1 block text-xs text-slate-400">{f.help}</span>}
          {issueFor(err, `config.${f.name}`) && <span className="mt-1 block text-xs text-rose-600">{issueFor(err, `config.${f.name}`)}</span>}
        </label>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <button className={`${btn} bg-slate-900 text-white hover:bg-slate-700`} disabled={busy !== null || !dirty}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          className={`${btn} border border-slate-300 text-slate-700 hover:bg-slate-50`}
          disabled={busy !== null || dirty}
          title={dirty ? 'Save your changes first' : 'Send a test notification using the saved settings'}
          onClick={sendTest}
        >
          {busy === 'test' ? 'Sending…' : 'Send test'}
        </button>
        {flash && (
          <span className={`text-sm ${flash.kind === 'ok' ? 'text-emerald-700' : 'text-rose-700'}`} data-testid="flash">
            {flash.text}{' '}
            {flash.link && (
              <a className="underline" href={flash.link} target="_blank" rel="noreferrer">
                View message
              </a>
            )}
          </span>
        )}
      </div>
    </form>
  );
}
