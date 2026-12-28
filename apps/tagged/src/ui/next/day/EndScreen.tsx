import { useEffect, useRef, useState } from 'react';
import { MAX_DAY_NOTE } from '../../../domain/day/limits';
import type { RemindAt } from '../../../domain/settings/day-settings';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { type Choice, many, Pick, SaidBar, Screen, Waiting } from '../Screen';
import { undoStep } from '../settings/kit';
import { FAILED, useLoad, useRun } from '../use-rpc';
import './day.css';

/** A day that was wrapped up: what is said about it, and the step that takes it back. */
export interface DayDone {
  step?: string | undefined;
  /** Absent: History has it, for the full page that Tagged opened in place of the dialog. */
  summary?: string;
  copied?: boolean | undefined;
}

interface EndProps {
  transport: PaletteTransport;
  done?: DayDone | undefined;
  onBack: () => void;
  /** To the first screen, with something to say. */
  onHome: (text?: string) => void;
}

const REMIND: readonly Choice<RemindAt>[] = [
  ['never', 'Never'],
  ['17:00', 'At 5:00 PM'],
  ['17:30', 'At 5:30 PM'],
  ['18:00', 'At 6:00 PM'],
];

/** End of day (`tags-lf75`): one form, then what was done. */
export function EndScreen({ done: given, ...props }: EndProps) {
  const [done, setDone] = useState(given);
  return done ? <Bye {...props} done={done} /> : <Form {...props} onDone={setDone} />;
}

function Form({
  transport,
  onBack,
  onDone,
}: Omit<EndProps, 'done'> & { onDone: (done: DayDone) => void }) {
  const { value: plan, failed, load } = useLoad(transport, 'day.plan', ['settings']);
  const [note, setNote] = useState('');
  const [close, setClose] = useState(true);
  const [copy, setCopy] = useState(true);
  const state = useRun();
  if (!plan) {
    return (
      <Screen title="End of day" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }

  const go = async () => {
    // First: once the tabs close, there may be no page left that can copy.
    const copied =
      copy && plan.pages > 0
        ? await Promise.resolve()
            .then(() => navigator.clipboard.writeText(plan.text))
            .then(
              () => true,
              () => false
            )
        : undefined;
    const { summary, step } = await transport.send('day.end', {
      note: note.trim(),
      close,
      ...(copied === undefined ? {} : { copied }),
    });
    onDone({ summary, step, copied });
    return undefined;
  };
  const tick = (label: string, hint: string, on: boolean, set: (on: boolean) => void) => (
    <label className="tick start" data-part="tick">
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <input
        type="checkbox"
        className="cb"
        data-part="checkbox"
        checked={on}
        onChange={(e) => set(e.target.checked)}
      />
    </label>
  );

  return (
    <Screen title="End of day" onBack={onBack}>
      <form
        className="form day"
        onSubmit={(e) => {
          e.preventDefault();
          void state.run(go, 'That did not work. Look in History for what was closed.');
        }}
      >
        <label>
          Where are you leaving off?
          <input
            className="text"
            data-part="input"
            value={note}
            maxLength={MAX_DAY_NOTE}
            placeholder="Optional. You will see it tomorrow"
            autoComplete="off"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {tick(
          `Save and close ${many(plan.tabs, 'tab')}`,
          `${plan.stays ? `${plan.stays} ` : ''}Tagged cannot see half-written text, so send it first.`,
          close,
          setClose
        )}
        {tick(
          'Copy what I did today',
          plan.pages > 0 ? `${many(plan.pages, 'page')}, ready to paste` : 'Nothing yet today',
          copy,
          setCopy
        )}
        <div className="line">
          <Button variant="go" type="submit" disabled={state.busy}>
            Wrap up
          </Button>
          <span className="soft small">One Undo brings everything back.</span>
        </div>
        <Pick
          label="Remind me"
          hint="One quiet line in Tagged, never a pop-up"
          value={plan.remindAt}
          choices={REMIND}
          disabled={state.busy}
          onChange={(at) =>
            void state.run(async () => {
              await transport.send('day.remind', { at });
              await load();
              return undefined;
            })
          }
        />
      </form>
      <SaidBar state={state} />
    </Screen>
  );
}

const copySaid = (copied: boolean | undefined) =>
  copied === undefined
    ? ''
    : copied
      ? ' Your day is copied, ready to paste.'
      : ' Could not copy your day. Type > and choose What I did today.';

function Bye({ transport, done, onBack, onHome }: EndProps & { done: DayDone }) {
  const [summary, setSummary] = useState(done.summary);
  const { step } = done;
  const state = useRun();
  const buttons = useRef<HTMLDivElement>(null);

  // Enter closes: it must not undo the day by accident.
  useEffect(() => buttons.current?.querySelector('button')?.focus(), []);

  // The full page opens before the tabs close: it asks until the step is finished.
  useEffect(() => {
    if (summary !== undefined || !step) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const list = await transport.send('history.list', { limit: 20 }).catch(() => undefined);
      if (!alive) return;
      const row = list?.entries.find((e) => e.id === step);
      if (list && !row) setSummary('Wrapped up.');
      else if (row && row.status !== 'pending') setSummary(`${row.label}.`);
      else timer = setTimeout(() => void ask(), 300);
    };
    void ask();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [step, summary, transport]);

  return (
    <Screen key="bye" title="Done for today" onBack={onBack}>
      <p>
        {summary === undefined ? 'Saving and closing your tabs…' : summary + copySaid(done.copied)}
      </p>
      <p className="soft">Your session is saved. Tomorrow, Tagged offers it back with your note.</p>
      <div className="line" ref={buttons}>
        <Button variant="go" onClick={() => onHome()}>
          Close
        </Button>
        {step ? (
          <Button
            disabled={state.busy || summary === undefined}
            onClick={() =>
              void state.run(async () => {
                onHome(String(await undoStep(transport, step)?.()));
                return undefined;
              }, FAILED)
            }
          >
            Undo
          </Button>
        ) : null}
      </div>
      <SaidBar state={state} />
    </Screen>
  );
}
