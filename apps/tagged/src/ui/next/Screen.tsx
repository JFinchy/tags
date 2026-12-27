import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Icon } from './icons';
import { LinkButton, MessageBar } from './parts';
import type { Said, useRun } from './use-rpc';
import './screen.css';

/** A screen inside the frame: Back, its title, and what it holds. */
export function Screen({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // What was pressed to get here is gone: without this the keyboard is left on nothing.
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="panel" data-part="panel" aria-label={title}>
      <div className="panel-head on-screen" data-part="panel-head">
        <button
          type="button"
          className="icon"
          data-part="icon-button"
          aria-label="Back"
          onClick={onBack}
        >
          <Icon name="back" />
        </button>
        <h2 ref={heading} tabIndex={-1} data-part="panel-title">
          {title}
        </h2>
        <kbd className="kbd" data-part="kbd">
          esc
        </kbd>
      </div>
      {children}
    </section>
  );
}

/** The bar at the bottom that says what just happened, with Undo where there is one. */
export function SaidBar({ state }: { state: ReturnType<typeof useRun> }) {
  const { said, run, setSaid } = state;
  const undo = said?.undo;
  return (
    <div className="said-bar" aria-live="polite">
      {said?.text ? (
        <MessageBar
          message={said.text}
          onUndo={undo ? () => void run(undo as () => Promise<Said>) : undefined}
          onDismiss={() => setSaid(undefined)}
        />
      ) : null}
    </div>
  );
}

/** Before the first answer: nothing for a moment, or why there is none. */
export function Waiting({ failed, load }: { failed: boolean; load: () => Promise<void> }) {
  return failed ? (
    <p role="alert">
      Tagged did not answer. <LinkButton onClick={() => void load()}>Try again</LinkButton>
    </p>
  ) : (
    <p className="soft" aria-busy="true">
      Loading…
    </p>
  );
}

export type Choice<T> = readonly [value: T, label: string];

/** A sentence with a list in it. Offers exactly `choices`. */
export function Pick<T extends string | number | null>({
  label,
  hint,
  value,
  choices,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  choices: readonly Choice<T>[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="say" data-part="sentence">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="sel"
        data-part="select"
        value={String(value)}
        disabled={disabled}
        onChange={(e) => {
          const picked = choices.find(([v]) => String(v) === e.target.value);
          if (picked) onChange(picked[0]);
        }}
      >
        {choices.map(([v, text]) => (
          <option key={String(v)} value={String(v)}>
            {text}
          </option>
        ))}
      </select>
      {hint ? <span className="from">{hint}</span> : null}
    </div>
  );
}

/** A switch with a line about what it does. */
export function Tick({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="tick" data-part="tick">
      <span>
        <b id={id}>{label}</b>
        {hint ? <small id={`${id}h`}>{hint}</small> : null}
      </span>
      <input
        type="checkbox"
        className="cb"
        data-part="checkbox"
        aria-labelledby={id}
        aria-describedby={hint ? `${id}h` : undefined}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Part({
  title,
  aside,
  action,
  children,
}: {
  title: string;
  aside?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section" data-part="section" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {aside ? <span className="soft small">{aside}</span> : null}
        <span className="right" />
        {action}
      </header>
      {children}
    </section>
  );
}

/** One page or thing, a line about it, and its buttons. */
export function Line({
  title,
  detail,
  site,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  site?: string;
  children?: ReactNode;
}) {
  return (
    <div className="sort">
      {site === undefined ? null : (
        <span className="fav letter" aria-hidden="true">
          {(site[0] ?? '?').toUpperCase()}
        </span>
      )}
      <span className="what">
        <b dir="auto">
          <span className="t">{title}</span>
        </b>
        {detail ? <small>{detail}</small> : null}
      </span>
      {children}
    </div>
  );
}

export const many = (n: number, one: string, more = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};
