import { useCallback, useEffect, useState } from 'react';
import { describeStats } from '../../../SettingsView';
import { ConfirmButton } from '../../ConfirmButton';
import { Button, LinkButton } from '../../parts';
import { ALL_SITES, type Asked } from '../../perms';
import { many, SaidBar, Screen, Tick, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { Result, ScreenProps } from '../kit';
import { Bookmarks } from './Bookmarks';
import { useAccess } from './use-access';

type Run = ReturnType<typeof useRun>;
const SESSIONS: Asked = { permissions: ['sessions'] };
const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

type PartProps = Pick<ScreenProps, 'transport' | 'perms'> & { state: Run };

function Meaning({ transport, perms, state }: PartProps) {
  const { value: s, failed, load, set } = useLoad(transport, 'meaning.status', ['settings']);
  useEffect(() => perms.onChange(() => void load()), [perms, load]);
  const downloading = s?.model.state === 'downloading';
  const indexing = !!s?.enabled && s.indexed < s.pages;
  useEffect(() => {
    if (!downloading && !indexing) return;
    const timer = setInterval(() => void load(), downloading ? 500 : 2000);
    return () => clearInterval(timer);
  }, [downloading, indexing, load]);

  if (!s) return s === null ? null : <Waiting failed={failed} load={load} />;
  const act = (work: () => Promise<Result<'meaning.set'>>, done?: string) =>
    void state.run(async () => {
      set(await work());
      return done;
    });
  const model = (action: 'retry' | 'cancel' | 'remove' | 'deleteText', done?: string) =>
    act(() => transport.send('meaning.model', { action }), done);
  const everyPage = (on: boolean) => {
    // The question is this click: nothing is awaited before it.
    const asked = on ? perms.request(ALL_SITES) : Promise.resolve(true);
    void state.run(async () => {
      if (!(await asked)) return 'Chrome said no, so nothing changed.';
      set(await transport.send('meaning.set', { indexAll: on }));
      return on
        ? 'Every page you save is read as it is saved.'
        : 'Only pages you save yourself are read.';
    });
  };
  const { state: at, received, total, error } = s.model;
  const users = [
    s.lightening ? 'Lighten open pages in low power' : '',
    s.enabled && s.indexAll ? 'Search inside every saved page' : '',
  ].filter(Boolean);
  return (
    <>
      <Tick
        label="Search by meaning"
        hint={`“that article about sleep” finds it without the exact words. Downloads a ${mb(total)} model once from huggingface.co, and runs on this computer. Your pages and searches are not sent anywhere.`}
        checked={s.enabled}
        disabled={state.busy}
        onChange={(enabled) => act(() => transport.send('meaning.set', { enabled }))}
      />
      {downloading ? (
        <div className="line">
          <progress aria-label="Model download" value={received} max={total} />
          <span className="small">
            {mb(received)} of {mb(total)}
          </span>
          <LinkButton onClick={() => model('cancel', 'Stopped.')}>Stop</LinkButton>
        </div>
      ) : null}
      {s.enabled && at === 'ready' ? (
        <p className="soft small">
          {Math.min(s.indexed, s.pages)} of {many(s.pages, 'saved page')} ready to search.
          {s.paused && indexing ? ' Waiting while low power is on.' : ''}
        </p>
      ) : null}
      {s.enabled && (at === 'failed' || at === 'absent') ? (
        <div className="line" role="alert">
          <span>
            {error ? `The model is not here: ${error}.` : 'The model is not here yet.'} Search by
            words still works.
          </span>
          <Button disabled={state.busy} onClick={() => model('retry')}>
            {at === 'failed' ? 'Try again' : 'Download'}
          </Button>
        </div>
      ) : null}
      {s.enabled ? (
        <Tick
          label="Search inside every saved page"
          hint="Asks for access to all sites. Without it, only pages you save yourself are read. Private sites and private windows never are."
          checked={s.indexAll && s.allSitesGranted}
          disabled={state.busy}
          onChange={everyPage}
        />
      ) : null}
      {s.indexAll && !s.allSitesGranted ? (
        <p role="alert" className="small">
          Access to all sites was taken away, so only pages you save yourself are read.
        </p>
      ) : null}
      <div className="line">
        {s.excerpts > 0 ? (
          <ConfirmButton
            label="Delete saved text"
            sure="Delete the text of every page?"
            disabled={state.busy}
            onConfirm={() => model('deleteText', 'Saved text deleted.')}
          />
        ) : null}
        {s.enabled || at === 'ready' || s.indexed > 0 ? (
          <ConfirmButton
            label="Remove the model"
            sure="Remove it and turn this off?"
            disabled={state.busy}
            onConfirm={() => model('remove', 'Removed.')}
          />
        ) : null}
      </div>
      {s.allSitesGranted ? (
        <div className="line">
          <ConfirmButton
            label="Take back access to all sites"
            sure="Take it back?"
            disabled={state.busy}
            onConfirm={() =>
              void state.run(async () => {
                const { removed } = await transport.send('access.removeAllSites', {});
                await load();
                return removed ? 'Tagged no longer has access to all sites.' : 'Chrome kept it.';
              })
            }
          />
          <span className="soft small">
            {users.length ? `Turns off: ${users.join(', ')}. ` : ''}Saved text stays; nothing new is
            read. Checking links asks again. Local AI, GitHub and your own sites may need to be
            reconnected.
          </span>
        </div>
      ) : null}
    </>
  );
}

function Devices({ perms, state }: PartProps) {
  const has = useAccess(perms, SESSIONS);
  const [on, setOn] = useState<boolean>();
  return (
    <Tick
      label="Show tabs from my other devices"
      hint="They appear in search. Asks for permission to read your history on signed-in devices. Nothing is stored."
      checked={on ?? has === true}
      disabled={state.busy || has === undefined}
      onChange={(want) => {
        const asked = want ? perms.request(SESSIONS) : perms.remove(SESSIONS);
        void state.run(async () => {
          const ok = await asked;
          setOn(want ? ok : !ok);
          return want && !ok ? 'Chrome said no, so they are not shown.' : 'Saved.';
        });
      }}
    />
  );
}

function Counts({ transport, state, onWeek }: PartProps & Pick<ScreenProps, 'onWeek'>) {
  const { value, load } = useLoad(transport, 'retrieval.stats', ['settings']);
  const save = useCallback(
    (retrievalCounter: boolean) =>
      void state.run(async () => {
        await transport.send('settings.set', { section: 'search', patch: { retrievalCounter } });
        await load();
        return 'Saved.';
      }),
    [state.run, transport, load]
  );
  if (!value) return null;
  return (
    <>
      <Tick
        label="Count pages I find again"
        hint={`Kept on this computer. Saved pages found again: ${describeStats(value)}.`}
        checked={value.enabled}
        disabled={state.busy}
        onChange={save}
      />
      <div className="line">
        {onWeek ? <Button onClick={onWeek}>See your week</Button> : null}
        <ConfirmButton
          label="Clear these counts"
          sure="Clear them?"
          disabled={state.busy}
          onConfirm={() =>
            void state.run(async () => {
              await transport.send('retrieval.clear', {});
              await load();
              return 'Counts cleared.';
            })
          }
        />
      </div>
    </>
  );
}

/** What search looks through (`tags-5vwx`). */
export function FindScreen({ transport, perms, onBack, onWeek }: ScreenProps) {
  const state = useRun();
  const props = { transport, perms, state };
  return (
    <Screen title="Search" onBack={onBack}>
      {/* Two groups for a screen reader; the eye sees one list. */}
      <section aria-label="Bookmarks to search" style={{ display: 'contents' }}>
        <h3 style={{ fontSize: 12, fontWeight: 700, letterSpacing: '-.012em' }}>
          Bookmarks to search
        </h3>
        <Bookmarks {...props} />
      </section>
      <section aria-label="What search understands" style={{ display: 'contents' }}>
        <Meaning {...props} />
        <Devices {...props} />
        <Counts {...props} onWeek={onWeek} />
      </section>
      <SaidBar state={state} />
    </Screen>
  );
}
