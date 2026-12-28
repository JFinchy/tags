import { type FormEvent, useState } from 'react';
import type { MessageMap } from '../../../background/messages';
import type { StepsAnswer } from '../../../background/messages.project';
import type { PaletteTransport } from '../../runtime-client';
import { Button, Checkbox, Fav, pressOnce } from '../parts';
import { many, Screen, Waiting } from '../Screen';
import { FAILED, useLoad, useRun } from '../use-rpc';
import './project.css';

type Steps = Extract<StepsAnswer, { status: 'ok' }>;
type Op = 'project.saveSteps' | 'project.start' | 'project.tick' | 'project.open' | 'project.end';

interface StepsProps {
  transport: PaletteTransport;
  /** The workspace. */
  id: string;
  onBack: () => void;
  onSaid: (text: string, step?: string | undefined) => void;
  /** Another window or tab is in front now. */
  onLeft: () => void;
  onEnded: () => void;
}

const time = (at: number) =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function day(at: number): string {
  const days = [0, 1].map((n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toDateString();
  });
  const n = days.indexOf(new Date(at).toDateString());
  if (n >= 0) return n === 0 ? 'today' : 'yesterday';
  const recent = Date.now() - at < 6 * 86_400_000;
  return new Date(at).toLocaleDateString(
    'en-US',
    recent ? { weekday: 'long' } : { month: 'short', day: 'numeric' }
  );
}
const shortUrl = (url: string) => {
  const { host, pathname } = new URL(url);
  return `${host.replace(/^www\./, '')}${pathname}`;
};

/** Steps on the pages of a workspace, such as a push to production (`tags-bazv`). */
export function StepsScreen(props: StepsProps) {
  const { transport, id, onBack, onSaid } = props;
  const { value, failed, load } = useLoad(transport, 'project.steps', ['history'], { id });
  const { busy, run } = useRun();
  const [editing, setEditing] = useState(false);
  const send = <K extends Op>(op: K, args: MessageMap[K]['args'], then?: () => void) =>
    run(async () => {
      try {
        const { ok, summary, step } = await transport.send(op, args);
        if (summary) onSaid(summary, step);
        if (ok) then?.();
      } catch {
        onSaid(FAILED);
      }
      await load();
      return undefined;
    });

  if (!value || value.status === 'gone') {
    return (
      <Screen title="Steps" onBack={onBack}>
        {value ? (
          <p>That workspace is no longer there.</p>
        ) : (
          <Waiting failed={failed} load={load} />
        )}
      </Screen>
    );
  }
  if (editing || value.steps.length === 0) {
    const leave = value.steps.length > 0 ? () => setEditing(false) : onBack;
    return (
      <Screen key="edit" title="Edit steps" onBack={leave}>
        {value.steps.length + value.pages.length === 0 ? (
          <p>Add a page to this workspace first.</p>
        ) : (
          <EditSteps
            steps={value}
            busy={busy}
            onCancel={leave}
            onSave={(steps) =>
              void send('project.saveSteps', { id, steps }, () => setEditing(false))
            }
          />
        )}
      </Screen>
    );
  }
  return (
    <Screen
      key="run"
      title={`${value.emoji ? `${value.emoji} ` : ''}${value.name}`}
      onBack={onBack}
    >
      <RunSteps {...props} steps={value} busy={busy} send={send} onEdit={() => setEditing(true)} />
    </Screen>
  );
}

function RunSteps({
  id,
  steps: { steps, startedAt, last, opens },
  busy,
  send,
  onLeft,
  onEnded,
  onEdit,
}: StepsProps & {
  steps: Steps;
  busy: boolean;
  send: <K extends Op>(op: K, args: MessageMap[K]['args'], then?: () => void) => Promise<void>;
  onEdit: () => void;
}) {
  const going = startedAt !== undefined;
  const done = steps.filter((s) => s.done).length;
  return (
    <div className="form">
      {going ? (
        <>
          <div
            className="steps"
            role="progressbar"
            aria-label="Steps done"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
          >
            {steps.map((s, i) => (
              <i key={s.id} className={i < done ? 'on' : undefined} />
            ))}
          </div>
          <p className="soft">
            Started {time(startedAt)}. {done} of {steps.length} done.
          </p>
        </>
      ) : (
        <p className="soft">
          {last
            ? `Last finished ${day(last.at)} at ${time(last.at)}, ${last.done} of ${many(last.total, 'step')}. `
            : ''}
          Every time you start, the ticks begin empty. Tagged opens the pages and keeps your place.
          It never pushes anything itself.
        </p>
      )}
      <div>
        {steps.map((s) => (
          <div key={s.id} className={s.done ? 'sort step gone' : 'sort step'}>
            {going ? (
              <Checkbox
                label={s.text}
                checked={s.done}
                disabled={busy}
                onChange={(on) => void send('project.tick', { id, step: s.id, on })}
              />
            ) : null}
            <Fav site={s.site} url={s.url} />
            <span className="what">
              <b dir="auto">{s.text}</b>
              <small>{shortUrl(s.url)}</small>
            </span>
            {going ? (
              <Button
                aria-label={`Open: ${s.text}`}
                disabled={busy}
                onClick={() => void send('project.open', { id, step: s.id }, onLeft)}
              >
                Open
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="line">
        {going ? (
          <>
            <Button
              variant="go"
              disabled={busy}
              {...pressOnce(() => void send('project.end', { id }, onEnded))}
            >
              {done === steps.length ? 'Finish' : 'Stop here'}
            </Button>
            <span className="soft small">Closing Tagged keeps your place.</span>
          </>
        ) : (
          <>
            <Button
              variant="go"
              disabled={busy}
              {...pressOnce(() => void send('project.start', { id }, onLeft))}
            >
              Start, and open {many(opens, 'page')}
            </Button>
            <Button onClick={onEdit}>Edit steps</Button>
          </>
        )}
      </div>
    </div>
  );
}

interface Row {
  key: string;
  id?: string;
  url: string;
  title: string;
  site: string;
  text: string;
}

function EditSteps({
  steps: { steps, pages },
  busy,
  onSave,
  onCancel,
}: {
  steps: Steps;
  busy: boolean;
  onSave: (steps: { id?: string; url: string; text: string }[]) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => [
    ...steps.map((s) => ({ ...s, key: s.id })),
    ...pages.map((p) => ({ ...p, key: p.url, text: '' })),
  ]);
  const up = (i: number) =>
    setRows((old) => {
      const next = [...old];
      const [row] = next.splice(i, 1);
      if (row) next.splice(i - 1, 0, row);
      return next;
    });
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSave(rows.map(({ id, url, text }) => ({ ...(id ? { id } : {}), url, text })));
  };
  return (
    <form className="form" onSubmit={save}>
      <p className="soft">
        Say what to do on each page, in order. Leave one empty and it is only a page.
      </p>
      {rows.map((row, i) => (
        <div key={row.key} className="say do" data-part="sentence">
          <span title={row.title}>
            <Fav site={row.site} url={row.url} />
          </span>
          <input
            className="text"
            data-part="input"
            value={row.text}
            maxLength={200}
            placeholder={`What to do on “${row.title}”`}
            aria-label={`Step on ${row.title}`}
            autoComplete="off"
            onChange={(e) => {
              const text = e.target.value;
              setRows((old) => old.map((r) => (r.key === row.key ? { ...r, text } : r)));
            }}
          />
          <Button
            aria-label={`Move up: ${row.text || row.title}`}
            disabled={i === 0}
            onClick={() => up(i)}
          >
            Move up
          </Button>
        </div>
      ))}
      <div className="line">
        <Button type="submit" variant="go" disabled={busy}>
          Save steps
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
