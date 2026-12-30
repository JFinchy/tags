import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { AiProblem } from '../../../../domain/ai/local';
import { parseLocalUrl } from '../../../../domain/ai/loopback';
import type { AiStatus } from '../../../../domain/ai/service';
import { type AiServer, PRESET_URLS } from '../../../../domain/ai/settings';
import { problemText, sourceText } from '../../../ai-problem';
import { Button, LinkButton } from '../../parts';
import { Pick, SaidBar, Screen, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { ScreenProps } from '../kit';
import { AiSteps } from './AiSteps';

type Local = Exclude<AiServer, 'off'>;
const SERVERS: Record<Local, readonly [name: string, about: string]> = {
  ollama: ['Ollama', 'A free app that runs models on this computer.'],
  lmstudio: [
    'LM Studio',
    'Runs on this computer. Tagged cannot check whether the app sends data elsewhere.',
  ],
  custom: [
    'Another app on this computer',
    'At an address you type. Tagged cannot check whether it sends data elsewhere.',
  ],
};
const nameOf = (server: Local) => (server === 'custom' ? 'Your AI app' : SERVERS[server][0]);
const extensionOrigin = () => `chrome-extension://${browser?.runtime?.id ?? ''}`;

/** A made-up page, so that trying the model sends nothing of the person's. */
const SAMPLE = { url: 'https://example.com/lemon-cake', title: 'Lemon cake with olive oil' };

/** What the app said the last time it was asked for its models. */
type Answer =
  | { state: 'asking' }
  | { state: 'ok'; names: string[]; hidden: number }
  | { state: 'problem'; problem: AiProblem };

/** Connects AI that runs on this computer (`tags-5vwx`), and says whether it works. */
export function AiScreen({ transport, perms, onBack, onScreen }: ScreenProps) {
  const state = useRun();
  const { value: status, failed, load, set } = useLoad(transport, 'ai.status', ['settings']);
  const [server, setServer] = useState<AiServer>('off');
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [answer, setAnswer] = useState<Answer>({ state: 'asking' });
  /** Changing the app or its address, while one is connected. */
  const [changing, setChanging] = useState(false);
  const [tried, setTried] = useState('');

  // What is being typed stays when the status is only read again.
  const saved = status ? `${status.server} ${status.url}` : '';
  useEffect(() => {
    const at = saved.indexOf(' ');
    if (at < 0) return;
    setServer(saved.slice(0, at) as AiServer);
    setUrl(saved.slice(at + 1));
  }, [saved]);
  useEffect(() => perms.onChange(() => void load()), [perms, load]);

  const latest = useRef(0);
  const check = useCallback(
    async (quietly = false) => {
      latest.current += 1;
      const own = latest.current;
      if (!quietly) setAnswer({ state: 'asking' });
      let next: Answer;
      try {
        const r = await transport.send('ai.models', {});
        next = r.problem
          ? { state: 'problem', problem: r.problem }
          : { state: 'ok', names: r.models, hidden: r.hidden };
      } catch {
        next = { state: 'problem', problem: 'unreachable' };
      }
      // An answer about an address that was changed since is not about this one.
      if (own === latest.current) setAnswer(next);
      return next.state === 'ok';
    },
    [transport]
  );

  const chosen = status && status.server !== 'off' ? status.server : undefined;
  const granted = !!status?.granted;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `saved` is another app or address
  useEffect(() => {
    if (chosen && granted) void check();
  }, [chosen, granted, saved, check]);
  // Back from starting the app: look again, so nobody has to find a button for it.
  const stuck =
    chosen &&
    granted &&
    (answer.state === 'problem' || (answer.state === 'ok' && !answer.names.length));
  useEffect(() => {
    if (!stuck) return;
    // Quietly: the steps being followed must not jump.
    const again = () => void check(true);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [stuck, check]);

  const save = async (patch: Parameters<typeof transport.send<'ai.set'>>[1]) => {
    const r = await transport.send('ai.set', patch);
    setTried('');
    if (r.status) set(r.status);
    return r.error ? `That ${r.error} was not accepted.` : '';
  };
  const choose = (next: Local) => {
    setServer(next);
    setUrl(next === status?.server ? status.url : next === 'custom' ? '' : PRESET_URLS[next]);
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
      setChanging(false);
      await check();
      return undefined;
    });
  };
  const without = () =>
    void state.run(async () => {
      setChanging(false);
      return (await save({ server: 'off' })) || 'Disconnected. Simple rules are used.';
    });
  const tryIt = () =>
    void state.run(async () => {
      setTried('Asking the model. The first answer can take a minute.');
      try {
        const r = await transport.send('ai.suggestTags', { ...SAMPLE, kind: 'model' });
        const works = r.source !== undefined && r.source !== 'similar';
        const said = r.tags.length ? `: ${r.tags.join(', ')}` : ', with no tags this time';
        setTried(
          [
            r.problem ? problemText(r.problem) : '',
            works ? `It works. For a page called “${SAMPLE.title}” it suggested tags${said}.` : '',
            works ? `${sourceText(r.source, r.model)}.` : r.problem ? '' : 'No model answered.',
          ]
            .filter(Boolean)
            .join(' ')
        );
      } catch {
        setTried('Tagged did not answer. Try again.');
      }
      return undefined;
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

  const builtin = status.builtin.prompt || status.builtin.summary;
  const names = answer.state === 'ok' ? answer.names : [];
  const missing = answer.state === 'ok' && !!status.model && !names.includes(status.model);
  const ready = !!chosen && granted && !!status.model && names.includes(status.model);
  const setup = !chosen || changing;
  return (
    <Screen title="Set up AI" onBack={onBack}>
      <div className="ai-now" data-part="ai-now" data-ready={ready || (!chosen && builtin)}>
        <div aria-live="polite">
          <Now
            status={status}
            chosen={chosen}
            answer={answer}
            ready={ready}
            missing={missing}
            builtin={builtin}
          />
        </div>
        {chosen && granted && answer.state === 'ok' && names.length ? (
          <Pick
            label="Model"
            value={missing ? '' : status.model}
            choices={[['', 'Choose a model'], ...names.map((m) => [m, m] as const)]}
            disabled={state.busy}
            onChange={(model) => void state.run(async () => (await save({ model })) || undefined)}
          />
        ) : null}
        {answer.state === 'ok' && chosen && answer.hidden ? (
          <p className="soft small">
            {answer.hidden} left out, because {answer.hidden === 1 ? 'it runs' : 'they run'} on
            someone else’s computer.
          </p>
        ) : null}
        <div className="line">
          {ready || (!chosen && status.builtin.prompt) ? (
            <Button variant="go" disabled={state.busy} onClick={tryIt}>
              Try it
            </Button>
          ) : null}
          {chosen && !granted ? (
            <Button variant="go" disabled={state.busy} onClick={connect}>
              Allow and reconnect
            </Button>
          ) : null}
          {stuck ? (
            <Button variant="go" disabled={state.busy} onClick={() => void check()}>
              Check again
            </Button>
          ) : null}
          {chosen ? (
            <>
              <Button
                disabled={state.busy}
                aria-expanded={changing}
                onClick={() => {
                  setChanging(!changing);
                  setServer(status.server);
                  setUrl(status.url);
                }}
              >
                {changing ? 'Keep it as it is' : 'Change app or address'}
              </Button>
              <Button disabled={state.busy} onClick={without}>
                {status.hasKey ? 'Disconnect and forget the key' : 'Disconnect'}
              </Button>
            </>
          ) : null}
        </div>
        <output className="small">{tried}</output>
      </div>

      {chosen && !changing && answer.state === 'problem' && answer.problem !== 'unauthorized' ? (
        <AiSteps server={chosen} origin={extensionOrigin()} />
      ) : null}

      {setup ? (
        <>
          <h3 className="set-head">{chosen ? 'Change the app' : 'Choose an app'}</h3>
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
              <b>{SERVERS[id][0]}</b>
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
              <AiSteps server={server} origin={extensionOrigin()} connect />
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
                  Connect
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
          {chosen ? null : (
            <div className="line">
              <Button disabled={state.busy} onClick={onBack}>
                Continue without AI
              </Button>
              <span className="soft small">
                Simple rules still work: duplicates and tabs left idle.
              </span>
            </div>
          )}
        </>
      ) : null}

      {ready || (!chosen && builtin) ? <Uses onGroups={() => onScreen('tidy')} /> : null}
      <p className="soft small">
        It never closes or changes anything by itself. Titles, addresses without what follows “?”,
        and tag names are sent to the model you choose; the text of a saved page only when you ask
        to sum it up. Private sites are never sent.
      </p>
      <SaidBar state={state} />
    </Screen>
  );
}

/** One line for where things stand, and one for what to do about it. */
function Now({
  status,
  chosen,
  answer,
  ready,
  missing,
  builtin,
}: {
  status: AiStatus;
  chosen: Local | undefined;
  answer: Answer;
  ready: boolean;
  missing: boolean;
  builtin: boolean;
}) {
  const say = (title: string, more: ReactNode) => (
    <>
      <h3>{title}</h3>
      {more ? <p className="small">{more}</p> : null}
    </>
  );
  if (!chosen) {
    if (!builtin)
      return say(
        'AI is not set up',
        'It can suggest tags, name tab groups and sum up saved pages. Chrome’s built-in AI is not in your Chrome, so choose an app below.'
      );
    const what = status.builtin.prompt
      ? 'Tagged uses it by itself, with nothing to set up. You can use a model of your own instead.'
      : 'It can sum up saved pages. For everything else, choose an app below.';
    return say('Chrome’s built-in AI is ready', what);
  }
  const app = nameOf(chosen);
  if (!status.granted) {
    return say(`${app} is not connected`, 'Chrome no longer lets Tagged reach it.');
  }
  if (answer.state === 'asking') return say(`Checking ${app}…`, '');
  if (answer.state === 'problem') {
    return say(
      answer.problem === 'unreachable' || answer.problem === 'timeout'
        ? `${app} is not answering`
        : `${app} is not ready`,
      answer.problem === 'unreachable'
        ? 'Is it running? Tagged looks again when you come back to this page.'
        : problemText(answer.problem)
    );
  }
  if (answer.names.length === 0) {
    return say(
      `${app} is connected, but has no model`,
      <>
        Add one in the app.
        {chosen === 'ollama' ? (
          <>
            {' '}
            For example, in a terminal: <code>ollama pull llama3.2</code>
          </>
        ) : null}
      </>
    );
  }
  if (ready) return say('AI is ready', `${app} is connected and uses ${status.model}.`);
  return say(
    `${app} is connected`,
    missing
      ? `It no longer has ${status.model}. Choose another model.`
      : 'Choose a model to finish.'
  );
}

/** Where AI shows up, so that being connected leads somewhere. */
function Uses({ onGroups }: { onGroups: () => void }) {
  return (
    <section aria-label="Where to use it">
      <h3 className="set-head">Where to use it</h3>
      <ul className="ai-uses">
        <li>
          <b>Tag a page.</b> Press <kbd className="kbd">⌥L</kbd> on a page in Tabs. Its ideas are
          under the field.
        </li>
        <li>
          <b>Sum up a saved page.</b> Press <kbd className="kbd">space</kbd> to peek, then{' '}
          <b>Summarise</b>.
        </li>
        <li>
          <b>Name tab groups.</b> <LinkButton onClick={onGroups}>Suggest tab groups</LinkButton>
        </li>
        <li>
          <b>Say what you want done.</b> Type <kbd className="kbd">&gt;own words</kbd> in the search
          box. Press Enter when Tagged does not understand, and AI reads it too.
        </li>
      </ul>
    </section>
  );
}
