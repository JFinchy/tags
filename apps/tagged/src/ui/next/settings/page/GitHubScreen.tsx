import { type FormEvent, useEffect, useState } from 'react';
import { GITHUB_ORIGIN } from '../../../../domain/github/client';
import { NEW_TOKEN_URL, PROBLEMS } from '../../../GitHubCard';
import { Button } from '../../parts';
import { Part, SaidBar, Screen, Tick, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { ScreenProps } from '../kit';

const HOST = { origins: [GITHUB_ORIGIN] };
const NO_ACCESS = 'Chrome said no, so GitHub cannot be read.';

/** Pull request states from GitHub, read with a key that can change nothing (`tags-gnre`). */
export function GitHubScreen({ transport, perms, onBack, onScreen }: ScreenProps) {
  const state = useRun();
  const { value: s, failed, load } = useLoad(transport, 'github.status', ['settings']);
  const [token, setToken] = useState('');
  useEffect(() => perms.onChange(() => void load()), [perms, load]);

  const act = (work: () => Promise<string>, wrong?: string) =>
    void state.run(async () => {
      try {
        return await work();
      } finally {
        await load();
      }
    }, wrong);
  const connect = (e: FormEvent) => {
    e.preventDefault();
    const pasted = token.trim();
    if (!pasted) return;
    // The question is this click: nothing is awaited before it.
    const asked = perms.request(HOST);
    // The key is not left on screen, whatever the answer.
    setToken('');
    act(async () => {
      if (!(await asked)) return NO_ACCESS;
      return (await transport.send('github.connect', { token: pasted })).message;
    }, 'Could not connect. Nothing was saved.');
  };
  const reconnect = () => {
    const asked = perms.request(HOST);
    act(async () => {
      if (!(await asked)) return NO_ACCESS;
      const { read } = await transport.send('github.reconnect', {});
      return read ? 'Reconnected.' : 'Allowed, but GitHub has not been read yet.';
    });
  };
  const set = (patch: Parameters<typeof transport.send<'github.settings'>>[1]['patch']) =>
    act(async () => {
      await transport.send('github.settings', { patch });
      return 'Saved.';
    });

  if (!s) {
    return (
      <Screen title="GitHub" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }
  const needsKey = !s.connected || s.problem === 'auth';
  return (
    <Screen title={s.connected ? 'GitHub' : 'Connect GitHub'} onBack={onBack}>
      {s.connected ? (
        <p>
          Connected{s.login ? ` as ${s.login}` : ''}.
          {s.lastOkAt ? ` Last read ${new Date(s.lastOkAt).toLocaleString()}.` : ''}
        </p>
      ) : (
        <p>See at a glance which pull requests are approved, merged or waiting for you.</p>
      )}
      {s.off ? (
        <p className="small">
          Paused: GitHub is off in Developer options, or github.com is a private site.
        </p>
      ) : null}
      {s.problem ? <p role="alert">{PROBLEMS[s.problem]}</p> : null}
      {s.problem === 'permission' ? (
        <div className="line">
          <Button variant="go" disabled={state.busy} onClick={reconnect}>
            Reconnect
          </Button>
        </div>
      ) : null}
      {needsKey ? (
        <form className="form" onSubmit={connect}>
          <p className="soft">
            Tagged only reads. It asks GitHub about pull requests you have open or saved, and never
            about private sites. You make a read-only key on GitHub and paste it here.
          </p>
          <p>
            <a className="link" href={NEW_TOKEN_URL} target="_blank" rel="noreferrer">
              Make the key on GitHub
            </a>{' '}
            <span className="soft small">Give it no write access. One key covers one account.</span>
          </p>
          <label style={{ display: 'block', marginTop: -14, maxWidth: 'none', font: 'inherit' }}>
            Your key
            <input
              className="text"
              style={{ fontSize: 13 }}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="github_pat_"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <p className="soft small">
            It stays on this computer and is never in a backup. Tagged cannot tell whether checks
            passed.
          </p>
          <div className="line">
            <Button type="submit" variant="go" disabled={state.busy || !token.trim()}>
              Connect
            </Button>
          </div>
        </form>
      ) : null}
      {s.connected ? (
        <>
          <Part
            title="Merged or closed"
            action={<Button onClick={() => onScreen('merged')}>See the tabs</Button>}
          >
            <p className="soft small">Tabs left over from finished pull requests.</p>
          </Part>
          <Tick
            label="Offer to put tabs away when their pull request is merged"
            checked={s.settings.offerShelve}
            disabled={state.busy}
            onChange={(offerShelve) => set({ offerShelve })}
          />
          <Tick
            label="Show reviews waiting for me"
            hint="A key covers one account, so some may be missing."
            checked={s.settings.reviewQueue}
            disabled={state.busy}
            onChange={(reviewQueue) => set({ reviewQueue })}
          />
          <div className="line">
            <Button
              variant="bad"
              disabled={state.busy}
              onClick={() =>
                act(async () => {
                  await transport.send('github.disconnect', {});
                  return 'Disconnected. The key and what was read are deleted.';
                })
              }
            >
              Disconnect
            </Button>
          </div>
        </>
      ) : null}
      <SaidBar state={state} />
    </Screen>
  );
}
