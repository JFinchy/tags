import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, LinkButton } from '../../parts';
import { ALL_SITES } from '../../perms';
import { hostOf, Line, many, Part, SaidBar, Screen, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { Result, ScreenProps } from '../kit';
import { useAccess } from './use-access';

type Links = Result<'health.checkLinks'>;
type Found = Links['dead'];
const SHOWN = 20;

/** Pages saved twice, and links that no longer open (`tags-6q0l`). */
export function HealthScreen({ transport, perms, onBack }: ScreenProps) {
  const state = useRun();
  const { value: dups, failed, load } = useLoad(transport, 'health.duplicates', ['saved']);
  const access = useAccess(perms, ALL_SITES);
  const [last, setLast] = useState<Links>();
  const [dead, setDead] = useState<Found>([]);
  const [skipped, setSkipped] = useState<Found>([]);
  const [unknown, setUnknown] = useState(0);
  const [checking, setChecking] = useState(false);
  const left = useRef(false);
  const running = useRef(false);
  const stop = useCallback(
    () => void transport.send('health.cancelLinks', {}).catch(() => undefined),
    [transport]
  );
  // Leaving stops the check: out of sight, nothing could.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (running.current) stop();
    };
  }, [stop]);

  const join = (keys: string[]) =>
    void state.run(async () => {
      const { summary } = await transport.send('health.merge', { keys });
      await load();
      return summary;
    });
  const undoJoin = (id: string) =>
    void state.run(async () => {
      const { summary } = await transport.send('health.mergeUndo', { id });
      await load();
      return summary;
    });
  const check = () => {
    // The question is this click: nothing is awaited before it.
    const asked = access ? Promise.resolve(true) : perms.request(ALL_SITES);
    void state.run(async () => {
      if (!(await asked)) return 'Chrome said no, so no link was checked.';
      let offset = last?.next ?? 0;
      if (offset === 0) {
        setDead([]);
        setSkipped([]);
        setUnknown(0);
      }
      setChecking(true);
      running.current = true;
      try {
        for (;;) {
          const r = await transport.send('health.checkLinks', { offset });
          if (left.current) return undefined;
          setLast(r);
          setDead((old) => [...old, ...r.dead]);
          setSkipped((old) => [...old, ...r.notChecked]);
          setUnknown((n) => n + r.unknown);
          if (r.status === 'offline') return 'You are offline. Try again when you are back.';
          if (r.status === 'cancelled') return 'Stopped. You can go on from here.';
          if (r.status === 'no-access') return 'Access to all sites was taken away.';
          // No further than before: asking again would only go round.
          if (r.next === undefined || r.next <= offset) return 'Every link was looked at.';
          offset = r.next;
        }
      } finally {
        setChecking(false);
        running.current = false;
      }
    });
  };
  const groups = dups?.groups ?? [];
  const finished = last?.status === 'done' && last.next === undefined;
  return (
    <Screen title="Check saved pages" onBack={onBack}>
      {finished && dups && !groups.length && !dead.length ? (
        <p>
          {unknown
            ? `Nothing is saved twice, and no link is known to be broken. ${many(unknown, 'site')} did not answer.`
            : 'All good. Every link that was checked opens, and no page is saved twice.'}
        </p>
      ) : null}
      <Part title="Saved twice">
        {!dups ? <Waiting failed={failed} load={load} /> : null}
        {dups && groups.length === 0 ? <p className="soft small">No page is saved twice.</p> : null}
        {groups.slice(0, SHOWN).map((g) => (
          <Line
            key={g[0]?.key}
            title={g[0]?.title ?? ''}
            detail={`${many(g.length, 'copy', 'copies')}: ${g.map((p) => p.url).join(', ')}`}
          >
            <Button
              disabled={state.busy}
              aria-label={`Join them: ${g[0]?.title}`}
              onClick={() => join(g.map((p) => p.key))}
            >
              Join them
            </Button>
          </Line>
        ))}
        {groups.length > SHOWN ? (
          <p className="soft small">{groups.length - SHOWN} more after these.</p>
        ) : null}
        {dups?.undo ? (
          <LinkButton disabled={state.busy} onClick={() => undoJoin(dups.undo?.id as string)}>
            Undo the last join
          </LinkButton>
        ) : null}
      </Part>
      <Part title="Links that no longer open">
        <p className="soft small">
          Checking links visits each saved page once, without signing in. Private sites and
          addresses on your own network are never visited, nor links that would do something, such
          as sign you out. Nothing is deleted. {access ? '' : 'Asks for access to all sites.'}
        </p>
        <div className="line">
          <Button disabled={state.busy || access === undefined} onClick={check}>
            {last?.next === undefined ? 'Check links' : 'Go on checking'}
          </Button>
          {checking ? <LinkButton onClick={stop}>Stop</LinkButton> : null}
          {last ? (
            <output className="soft small">
              {last.next ?? last.total} of {last.total}: {dead.length} broken, {unknown} did not
              answer
            </output>
          ) : null}
        </div>
        {dead.map((d) => (
          <Line key={d.url} title={d.title} detail={d.url} site={hostOf(d.url)} url={d.url}>
            <a className="link" href={d.url} target="_blank" rel="noreferrer">
              Open
            </a>
          </Line>
        ))}
        {skipped.length ? (
          <details>
            <summary>{many(skipped.length, 'page')} not checked</summary>
            {skipped.map((d) => (
              <Line key={d.url} title={d.title} detail={d.url} />
            ))}
          </details>
        ) : null}
      </Part>
      <SaidBar state={state} />
    </Screen>
  );
}
