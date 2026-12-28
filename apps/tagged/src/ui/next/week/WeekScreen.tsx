import type { WeekPage } from '../../../domain/week/week';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton, pressOnce, Tag } from '../parts';
import { Line, many, Part, Screen, Tick, Waiting } from '../Screen';
import { FAILED, useLoad, useRun } from '../use-rpc';
import './week.css';

const DAY = 86_400_000;
const ago = (at: number, now: number) => {
  const days = Math.round((now - at) / DAY);
  return days < 1 ? 'today' : `${many(days, 'day')} ago`;
};

/** What a week of saving was good for, and what can go (`tags-olsw`). */
export function WeekScreen({
  transport,
  onBack,
  onOpened,
  onSaid,
}: {
  transport: PaletteTransport;
  onBack: () => void;
  onOpened: () => void;
  onSaid: (text: string, step?: string) => void;
}) {
  const { value, failed, load } = useLoad(transport, 'week.get', [
    'saved',
    'settings',
    'history',
    'sites',
  ]);
  const { busy, run } = useRun();
  if (!value) {
    return (
      <Screen title="Your week" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }
  const act = (work: () => Promise<{ summary: string; undo?: string } | undefined>) =>
    pressOnce(
      () =>
        void run(async () => {
          try {
            const done = await work();
            if (done) onSaid(done.summary, done.undo);
          } catch {
            onSaid(FAILED);
          }
          await load();
          return undefined;
        })
    );
  const open = ({ key }: WeekPage) =>
    void transport
      .send('results.open', { target: { kind: 'archive', key } })
      .then(onOpened, () => onSaid('Could not open that page.'));
  const { saved, found, closed, now } = value;

  return (
    <Screen title="Your week" onBack={onBack}>
      <div className="counts">
        {(
          [
            [saved, 'saved'],
            [found, 'found again'],
            [closed, 'closed for you'],
          ] as const
        ).map(([n, what]) => (
          <span key={what}>
            <b>{n}</b> {what}
          </span>
        ))}
      </div>
      {value.paidOff.length ? (
        <Part title="Saving these paid off">
          {value.paidOff.map((p) => (
            <Line
              key={p.key}
              title={p.title}
              site={p.site}
              url={p.url}
              detail={`Found again ${p.times === 1 ? 'once' : `${p.times} times`}`}
            >
              <Button of={p.title} onClick={() => open(p)}>
                Open
              </Button>
            </Line>
          ))}
        </Part>
      ) : null}
      {value.unopened.length ? (
        <Part title="Saved, never opened">
          {value.unopened.map((p) => (
            <Line
              key={p.key}
              title={p.title}
              site={p.site}
              url={p.url}
              detail={`Saved ${ago(p.addedAt, now)}${p.words ? `, ${Math.max(1, Math.round(p.words / 230))} min read` : ''}`}
            >
              <Button of={p.title} onClick={() => open(p)}>
                Read now
              </Button>
              <LinkButton
                className="small"
                aria-label={`Remove ${p.title}`}
                disabled={busy}
                {...act(() =>
                  transport.send('reading.remove', { keys: [p.key], deletePages: true })
                )}
              >
                Remove
              </LinkButton>
            </Line>
          ))}
        </Part>
      ) : null}
      {value.emptyTags.length ? (
        <Part title="Tags with no pages">
          {value.emptyTags.map(({ id, name, color, emoji }) => (
            <div key={id} className="sort">
              <span className="what">
                <Tag name={name} color={color} emoji={emoji} />
              </span>
              <Button
                of={name}
                disabled={busy}
                {...act(() => transport.send('tags.apply', { op: 'delete', name, scope: 'only' }))}
              >
                Delete
              </Button>
              <LinkButton
                className="small"
                aria-label={`Keep ${name}`}
                disabled={busy}
                {...act(async () => {
                  await transport.send('week.keepTag', { id });
                  return undefined;
                })}
              >
                Keep
              </LinkButton>
            </div>
          ))}
        </Part>
      ) : null}
      <Tick
        label="Show this on Mondays"
        hint="One line above the list. Counted on this computer, never sent."
        checked={value.onMondays}
        disabled={busy}
        onChange={(weekLine) =>
          void run(async () => {
            await transport
              .send('settings.set', { section: 'search', patch: { weekLine } })
              .catch(() => onSaid(FAILED));
            await load();
            return undefined;
          })
        }
      />
      <p className="soft small">
        {value.ended ? 'Last week, Monday to Sunday.' : 'This week, since Monday.'}
      </p>
    </Screen>
  );
}
