import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { parseLocalUrl } from '../domain/ai/loopback';
import type { AiStatus } from '../domain/ai/service';
import { type AiServer, PRESET_URLS } from '../domain/ai/settings';
import { problemText } from './ai-problem';
import type { PaletteTransport } from './runtime-client';

export interface AiPermissionPort {
  request(origin: string): Promise<boolean>;
  extensionOrigin(): string;
  /** Access can go from elsewhere: Settings > Search or Developer, or the browser's settings. */
  onChange?(listener: () => void): () => void;
}

const realPermission: AiPermissionPort = {
  request: (origin) => browser.permissions.request({ origins: [origin] }),
  extensionOrigin: () => `chrome-extension://${browser.runtime.id}`,
  onChange: (listener) => {
    const events = [browser?.permissions?.onAdded, browser?.permissions?.onRemoved];
    for (const event of events) event?.addListener(listener);
    return () => {
      for (const event of events) event?.removeListener(listener);
    };
  },
};

const presetOf = (server: AiServer): string =>
  server === 'ollama' || server === 'lmstudio' ? PRESET_URLS[server] : '';

/** Settings > Local AI: connect to a model server on this computer. */
export function AiCard({
  transport,
  permission = realPermission,
}: {
  transport: PaletteTransport;
  permission?: AiPermissionPort;
}) {
  const [status, setStatus] = useState<AiStatus>();
  const [server, setServer] = useState<AiServer>('off');
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  /** Undefined until the server has answered. */
  const [models, setModels] = useState<string[]>();
  const [hidden, setHidden] = useState(0);
  const [message, setMessage] = useState('');

  const listModels = useCallback(async () => {
    const r = await transport.send('ai.models', {});
    setModels(r.problem ? undefined : r.models);
    setHidden(r.hidden ?? 0);
    setMessage(r.problem ? problemText(r.problem) : '');
  }, [transport]);

  const show = useCallback((s: AiStatus) => {
    setStatus(s);
    setServer(s.server);
    setUrl(s.url);
  }, []);

  useEffect(() => {
    let alive = true;
    transport.send('ai.status', {}).then(
      (s) => {
        if (!alive || !s?.builtin) return;
        show(s);
        if (s.server !== 'off' && s.granted) void listModels().catch(() => undefined);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport, show, listModels]);

  // Only the status is reread, so an address being typed is left alone.
  useEffect(
    () =>
      permission.onChange?.(() => {
        transport.send('ai.status', {}).then(
          (s) => s?.builtin && setStatus(s),
          () => undefined
        );
      }),
    [transport, permission]
  );

  if (!status) return null;

  const save = async (patch: Parameters<typeof transport.send<'ai.set'>>[1]) => {
    const r = await transport.send('ai.set', patch);
    if (r.status) show(r.status);
    if (r.error) setMessage(`That ${r.error} was not accepted.`);
    return !r.error;
  };
  const failed = () => setMessage('That did not work.');

  const choose = (next: AiServer) => {
    setServer(next);
    setUrl(next === status.server ? status.url : presetOf(next));
    setModels(undefined);
    setHidden(0);
    setMessage('');
    if (next === 'off') void save({ server: 'off' }).catch(failed);
  };

  // `permissions.request` only works inside the click: no await before it.
  const connect = () => {
    const address = parseLocalUrl(url);
    if (!address) {
      setMessage('Only an http address on this computer: localhost or 127.0.0.1.');
      return;
    }
    const asked = permission.request(address.origin);
    void (async () => {
      if (!(await asked)) return setMessage('Access was not granted, so nothing was connected.');
      const key = apiKey ? { apiKey } : {};
      if (!(await save({ server, url, ...key }))) return;
      setApiKey('');
      await listModels();
    })().catch(failed);
  };

  const origin = permission.extensionOrigin();
  const builtin = status.builtin.prompt || status.builtin.summary;

  return (
    <section
      className="card bg-base-100 border border-base-300"
      aria-labelledby="settings-ai"
      data-testid="local-ai"
    >
      <div className="card-body gap-2">
        <h2 id="settings-ai" className="card-title text-base">
          Local AI
        </h2>
        <p className="text-xs opacity-70">
          Suggests tags, group names and summaries using a model on this computer. Titles, addresses
          without their query and tag names are sent to it; saved page text only for a summary.
          Private sites are never sent. Nothing changes until you click.
        </p>
        <label className="flex items-center gap-3">
          <span>Server</span>
          <select
            className="select select-sm"
            value={server}
            onChange={(e) => choose(e.target.value as AiServer)}
          >
            <option value="off">Off</option>
            <option value="ollama">Ollama</option>
            <option value="lmstudio">LM Studio</option>
            <option value="custom">Custom address (unsupported)</option>
          </select>
        </label>
        {server === 'off' ? null : (
          <>
            <label className="flex items-center gap-3">
              <span>Address</span>
              <input
                className="input input-sm grow"
                value={url}
                placeholder="http://localhost:8080/v1"
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-3">
              <span>API key (optional)</span>
              <input
                type="password"
                autoComplete="off"
                className="input input-sm grow"
                value={apiKey}
                placeholder={status.hasKey ? 'Saved' : ''}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </label>
            {server === 'custom' || server === 'lmstudio' ? (
              <p className="text-xs">Tagged can't check whether this app sends data elsewhere.</p>
            ) : null}
            {server === 'ollama' ? (
              <p className="text-xs">
                Start Ollama with <code>OLLAMA_ORIGINS={origin}</code> so it accepts Tagged.
              </p>
            ) : null}
            <div className="flex gap-2 items-center">
              <button type="button" className="btn btn-sm" onClick={connect}>
                {status.server !== 'off' && !status.granted ? 'Reconnect' : 'Connect'}
              </button>
              {status.hasKey ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => void save({ apiKey: '' }).catch(failed)}
                >
                  Forget key
                </button>
              ) : null}
            </div>
            {status.server !== 'off' && !status.granted ? (
              <p role="alert" className="text-sm text-warning">
                {problemText('reconnect')}
              </p>
            ) : null}
            {models?.length || status.model ? (
              <label className="flex items-center gap-3">
                <span>Model</span>
                <select
                  className="select select-sm"
                  value={status.model}
                  onChange={(e) => void save({ model: e.target.value }).catch(failed)}
                >
                  <option value="">Choose a model</option>
                  {/* The saved model shows while the server is silent, never once left out. */}
                  {(models ?? (status.model ? [status.model] : [])).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </>
        )}
        {hidden > 0 ? (
          <p className="text-xs">
            {hidden === 1
              ? '1 cloud model hidden, because it sends data off your computer.'
              : `${hidden} cloud models hidden, because they send data off your computer.`}
          </p>
        ) : null}
        <p className="text-xs opacity-70">
          Chrome's built-in AI: {builtin ? 'available' : 'not available here'}.
        </p>
        <output aria-live="polite" className="text-sm block min-h-5">
          {message}
        </output>
      </div>
    </section>
  );
}
