import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { parseLocalUrl } from '../../../../domain/ai/loopback';
import type { AiStatus } from '../../../../domain/ai/service';
import { type AiServer, PRESET_URLS } from '../../../../domain/ai/settings';
import { problemText } from '../../../ai-problem';
import { Button, LinkButton } from '../../parts';
import { Pick, SaidBar, Screen, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { ScreenProps } from '../kit';

type Local = Exclude<AiServer, 'off'>;
const SERVERS: Record<Local, readonly [name: string, about: string]> = {
  ollama: [
    'Ollama',
    'Runs on this computer. You install the free Ollama app, let it talk to Tagged, and choose a model.',
  ],
  lmstudio: [
    'LM Studio',
    'Runs on this computer. Tagged cannot check whether the app sends data elsewhere.',
  ],
  custom: [
    'Another app on this computer',
    'At an address you type. Tagged cannot check whether it sends data elsewhere.',
  ],
};
const extensionOrigin = () => `chrome-extension://${browser?.runtime?.id ?? ''}`;

/** Connects AI that runs on this computer (`tags-5vwx`). */
export function AiScreen({ transport, perms, onBack }: ScreenProps) {
  const state = useRun();
  const { value: status, failed, load, set } = useLoad(transport, 'ai.status', ['settings']);
  const [server, setServer] = useState<AiServer>('off');
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  /** Undefined until the server has answered. */
  const [models, setModels] = useState<{ names: string[]; hidden: number }>();
  /** Why there is no model to choose. It stays until the app answers with one. */
  const [problem, setProblem] = useState('');

  // What is being typed stays when the status is only read again.
  const saved = status ? `${status.server} ${status.url}` : '';
  useEffect(() => {
    const at = saved.indexOf(' ');
    if (at < 0) return;
    setServer(saved.slice(0, at) as AiServer);
    setUrl(saved.slice(at + 1));
  }, [saved]);
  useEffect(() => perms.onChange(() => void load()), [perms, load]);

  const listModels = useCallback(async () => {
    const r = await transport.send('ai.models', {});
    setModels(r.problem ? undefined : { names: r.models, hidden: r.hidden });
    const wrong = r.problem
      ? problemText(r.problem)
      : r.models.length
        ? ''
        : 'Connected, but it has no model Tagged can use. Add one in the app, then connect again.';
    setProblem(wrong);
    return !wrong;
  }, [transport]);
  const connected = !!status && status.server !== 'off' && status.granted;
  useEffect(() => {
    if (connected) void listModels().catch(() => undefined);
  }, [connected, listModels]);

  const save = async (patch: Parameters<typeof transport.send<'ai.set'>>[1]) => {
    const r = await transport.send('ai.set', patch);
    if (r.status) set(r.status);
    return r.error ? `That ${r.error} was not accepted.` : '';
  };
  const choose = (next: Local) => {
    setServer(next);
    setUrl(next === status?.server ? status.url : next === 'custom' ? '' : PRESET_URLS[next]);
    setModels(undefined);
    setProblem('');
    state.setSaid(undefined);
  };
  const connect = () => {
    const address = parseLocalUrl(url);
    if (!address) {
      state.setSaid({ text: 'Only an http address on this computer: localhost or 127.0.0.1.' });
      return;
    }
    // The question is this click: nothing is awaited before it.
    const asked = perms.request({ origins: [address.origin] });
    void state.run(async () => {
      if (!(await asked)) return 'Chrome said no, so nothing was connected.';
      const error = await save({ server, url, ...(key ? { apiKey: key } : {}) });
      if (error) return error;
      setKey('');
      return (await listModels()) ? 'Connected. Choose a model.' : undefined;
    });
  };
  const without = () =>
    void state.run(async () => {
      setModels(undefined);
      setProblem('');
      return (await save({ server: 'off' })) || 'Simple rules are used.';
    });

  if (!status) {
    return (
      <Screen title="Set up AI" onBack={onBack}>
        {status === null ? (
          <p>AI is not available here.</p>
        ) : (
          <Waiting failed={failed} load={load} />
        )}
      </Screen>
    );
  }
  const names = models?.names ?? (status.model ? [status.model] : []);
  return (
    <Screen title="Set up AI" onBack={onBack}>
      <p className="soft">
        Tagged can suggest tags, name groups and sum up pages. It never closes or changes anything
        by itself.
      </p>
      <Builtin status={status} />
      {(Object.keys(SERVERS) as Local[]).map((id) => (
        <button
          key={id}
          type="button"
          className="choice"
          data-part="choice"
          aria-pressed={server === id}
          disabled={state.busy}
          onClick={() => choose(id)}
        >
          <b>
            {SERVERS[id][0]}
            {connected && !problem && status.server === id ? ', connected' : ''}
          </b>
          <span className="soft small">{SERVERS[id][1]}</span>
        </button>
      ))}
      {server === 'off' ? null : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            connect();
          }}
        >
          {server === 'ollama' ? (
            <p className="small">
              Start Ollama with <code>OLLAMA_ORIGINS={extensionOrigin()}</code> so it answers
              Tagged.
            </p>
          ) : null}
          <label>
            Address
            <input
              className="text"
              value={url}
              placeholder="http://localhost:8080/v1"
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label>
            Key, if the app asks for one
            <input
              className="text"
              type="password"
              autoComplete="off"
              value={key}
              placeholder={status.hasKey ? 'Saved' : ''}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <div className="line">
            <Button type="submit" variant="go" disabled={state.busy}>
              {status.server !== 'off' && !status.granted ? 'Reconnect' : 'Connect'}
            </Button>
            {status.hasKey ? (
              <LinkButton
                disabled={state.busy}
                onClick={() =>
                  void state.run(async () => (await save({ apiKey: '' })) || 'Key forgotten.')
                }
              >
                Forget key
              </LinkButton>
            ) : null}
          </div>
        </form>
      )}
      {status.server !== 'off' && !status.granted ? (
        <p role="alert">{problemText('reconnect')}</p>
      ) : problem ? (
        <p role="alert">{problem}</p>
      ) : null}
      {status.server !== 'off' && status.server === server && names.length ? (
        <Pick
          label="Model"
          value={status.model}
          choices={[['', 'Choose a model'], ...names.map((m) => [m, m] as const)]}
          disabled={state.busy}
          onChange={(model) =>
            void state.run(async () => (await save({ model })) || (model ? `Using ${model}.` : ''))
          }
        />
      ) : null}
      {models?.hidden ? (
        <p className="soft small">
          {models.hidden} left out, because {models.hidden === 1 ? 'it runs' : 'they run'} on
          someone else’s computer.
        </p>
      ) : null}
      <div className="line">
        <Button disabled={state.busy} onClick={status.server === 'off' ? onBack : without}>
          {status.server === 'off' ? 'Continue without AI' : 'Disconnect and forget the key'}
        </Button>
        <span className="soft small">Simple rules still work: duplicates and tabs left idle.</span>
      </div>
      <p className="soft small">
        Titles, addresses without what follows “?”, and tag names are sent to the model you choose;
        the text of a saved page only when you ask to sum it up. Private sites are never sent.
      </p>
      <SaidBar state={state} />
    </Screen>
  );
}

function Builtin({ status }: { status: AiStatus }) {
  const has = status.builtin.prompt || status.builtin.summary;
  return (
    <p className="small">
      <b>Chrome’s built-in AI:</b>{' '}
      {has
        ? 'ready on this computer. Tagged uses it by itself, with nothing to set up.'
        : 'not in your Chrome on this computer.'}
    </p>
  );
}
