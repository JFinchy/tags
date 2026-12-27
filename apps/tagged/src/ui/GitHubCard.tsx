import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MessageMap } from '../background/messages';
import { GITHUB_ORIGIN } from '../domain/github/client';
import type { PaletteTransport } from './runtime-client';

type Status = MessageMap['github.status']['result'];

export const requestGithubHost = (): Promise<boolean> =>
  browser.permissions.request({ origins: [GITHUB_ORIGIN] });

const onPermissionChange = (listener: () => void) => {
  const events = [browser?.permissions?.onAdded, browser?.permissions?.onRemoved];
  for (const event of events) event?.addListener(listener);
  return () => {
    for (const event of events) event?.removeListener(listener);
  };
};

/** GitHub fills the form in from this; the person still picks the repositories. */
export const NEW_TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new?name=Tagged+read-only' +
  '&description=Read+only+state+for+Tagged&pull_requests=read&issues=read&statuses=read&deployments=read';

export const PROBLEMS: Record<NonNullable<Status['problem']>, string> = {
  auth: 'GitHub rejected the token: it has expired or was revoked. Connect again.',
  sso: 'The token needs to be authorised for your organisation’s single sign-on.',
  denied: 'GitHub refused the request. Check the token’s permissions and repositories.',
  rate: 'GitHub is limiting requests. Tagged will wait.',
  offline: 'GitHub could not be reached.',
  server: 'GitHub did not answer.',
  permission: 'Access to api.github.com was removed. Your token is still here.',
};

/** Settings > Developer > Connect GitHub (§7.9, §7.17). */
export function GitHubCard({
  transport,
  requestHost = requestGithubHost,
  onPermissions = onPermissionChange,
}: {
  transport: PaletteTransport;
  requestHost?: () => Promise<boolean>;
  onPermissions?: (listener: () => void) => () => void;
}) {
  const [status, setStatus] = useState<Status>();
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      transport.send('github.status', {}).then(setStatus, () => {
        setMessage('Could not read the GitHub settings.');
      }),
    [transport]
  );
  useEffect(() => {
    void load();
  }, [load]);
  // Another card's switch can take the host away: show Reconnect without a reload.
  useEffect(() => onPermissions(() => void load()), [onPermissions, load]);

  const connect = (event: FormEvent) => {
    event.preventDefault();
    // The prompt is this click: nothing is awaited before it (§7.2).
    const asked = requestHost();
    const pasted = token;
    setToken('');
    setBusy(true);
    asked
      .then(async (granted) => {
        if (!granted) return setMessage('Access to api.github.com was not allowed.');
        setMessage((await transport.send('github.connect', { token: pasted })).message);
      })
      .catch(() => setMessage('Could not connect. Nothing was saved.'))
      .finally(() => {
        setBusy(false);
        void load();
      });
  };

  const disconnect = () => {
    setBusy(true);
    transport
      .send('github.disconnect', {})
      .then(() => setMessage('Disconnected. The token and what was read are deleted.'))
      .catch(() => setMessage('That did not work.'))
      .finally(() => {
        setBusy(false);
        void load();
      });
  };

  const reconnectHost = () => {
    // The prompt is this click: nothing is awaited before it (§7.2).
    const asked = requestHost();
    setBusy(true);
    asked
      .then(async (granted) => {
        if (!granted) return setMessage('Access to api.github.com was not allowed.');
        const { read } = await transport.send('github.reconnect', {});
        setMessage(read ? 'Reconnected.' : 'Allowed, but GitHub has not been read yet.');
      })
      .catch(() => setMessage('That did not work.'))
      .finally(() => {
        setBusy(false);
        void load();
      });
  };

  const set = (patch: MessageMap['github.settings']['args']['patch']) =>
    transport
      .send('github.settings', { patch })
      .then(load)
      .catch(() => setMessage('That did not work. Nothing was changed.'));

  if (!status) return <output className="text-sm">{message}</output>;
  const needsToken = !status.connected || status.problem === 'auth';

  return (
    <section className="card bg-base-200 p-4 grid gap-3" aria-labelledby="github-heading">
      <h3 id="github-heading" className="font-medium text-sm">
        Connect GitHub
      </h3>
      <p className="text-sm opacity-70">
        Shows pull request state and your review queue. Tagged only reads, and asks GitHub about
        pull requests you have open or saved, never those on private sites.
      </p>
      <p className="text-sm opacity-70">
        A limited (fine-grained) token cannot reliably read checks, so Tagged never says they
        passed. It shows failing or pending when GitHub reports that; otherwise look on GitHub. A
        token covers one account or organisation, so the review queue may be incomplete.
      </p>
      {status.connected ? (
        <p className="text-sm">
          Connected{status.login ? ` as ${status.login}` : ''}.
          {status.lastOkAt ? ` Last read ${new Date(status.lastOkAt).toLocaleString()}.` : ''}
        </p>
      ) : null}
      {status.off ? (
        <p className="text-sm">
          Paused: GitHub is switched off in Developer settings, or github.com is marked private.
        </p>
      ) : null}
      {status.problem ? <p className="text-sm text-warning">{PROBLEMS[status.problem]}</p> : null}
      {status.problem === 'permission' ? (
        <button
          type="button"
          className="btn btn-sm justify-self-start"
          disabled={busy}
          onClick={reconnectHost}
        >
          Reconnect
        </button>
      ) : null}
      {needsToken ? (
        <form className="grid gap-2" onSubmit={connect}>
          <p className="text-sm">
            <a className="link" href={NEW_TOKEN_URL} target="_blank" rel="noreferrer">
              Create a fine-grained token
            </a>{' '}
            with read-only access to Pull requests, Issues, Commit statuses and Deployments
            (Metadata is added by GitHub). Give it no write access. It is kept on this device only.
          </p>
          <label className="grid gap-1 text-sm">
            Token
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="input input-sm input-bordered"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="github_pat_…"
              required
            />
          </label>
          <button type="submit" className="btn btn-sm justify-self-start" disabled={busy}>
            Connect
          </button>
        </form>
      ) : null}
      {status.connected ? (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              checked={status.settings.offerShelve}
              onChange={(e) => void set({ offerShelve: e.target.checked })}
            />
            Offer to shelve tabs of merged or closed pull requests
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="toggle toggle-sm"
              checked={status.settings.reviewQueue}
              onChange={(e) => void set({ reviewQueue: e.target.checked })}
            />
            Review queue in the palette
          </label>
          <button
            type="button"
            className="btn btn-sm btn-ghost justify-self-start"
            disabled={busy}
            onClick={disconnect}
          >
            Disconnect
          </button>
        </>
      ) : null}
      <output className="text-sm">{message}</output>
    </section>
  );
}
