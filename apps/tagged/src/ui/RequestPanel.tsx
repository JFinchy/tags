/**
 * "Type what you want done" (M4-5): the box itself. The model is asked only when the form is
 * submitted; nothing changes until a button under the preview is clicked.
 */
import { useEffect, useRef, useState } from 'react';
import type { RequestPreview, RequestRunReply } from '../background/messages.request';
import { MAX_REQUEST } from '../domain/request/intent';
import type { PaletteTransport } from './runtime-client';

export const DO_ROW_ID = 'tagged-do-row';

export function DoRow({
  input,
  active,
  onActivate,
  onOpen,
}: {
  input: string;
  active: boolean;
  onActivate(): void;
  onOpen(): void;
}) {
  return (
    <button
      type="button"
      id={DO_ROW_ID}
      className="tagged-result-main tagged-do-row"
      data-active={active}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={onActivate}
      onClick={onOpen}
    >
      <span className="tagged-cmd-icon" aria-hidden="true">
        ›
      </span>
      <span className="tagged-result-copy">
        <span className="tagged-result-title">Do this…</span>
        <span className="tagged-result-meta">Preview what “{input.trim()}” would do</span>
      </span>
    </button>
  );
}

type Item = RequestPreview['items'][number];

function ItemList({ label, items }: { label: string; items: Item[] }) {
  if (items.length === 0) return null;
  return (
    <>
      {label === 'Affected items' ? null : (
        <p className="tagged-muted" aria-hidden="true">
          {label}
        </p>
      )}
      <ul className="tagged-request-items" aria-label={label}>
        {items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a static list, and titles repeat
          <li key={index}>
            <span>{item.title}</span> <span className="tagged-muted">{item.detail}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Items({ preview }: { preview: RequestPreview }) {
  const touched = preview.items.filter((i) => !i.kept);
  return (
    <>
      <ItemList label="Affected items" items={touched.filter((i) => !i.elsewhere)} />
      <ItemList label="Other windows" items={touched.filter((i) => i.elsewhere)} />
      <ItemList label="Kept" items={preview.items.filter((i) => i.kept)} />
    </>
  );
}

/** What differs from the preview that was on screen, so a second look finds it. */
function difference(before: RequestPreview, after: RequestPreview): string[] {
  const names = (from: Item[], to: Item[]) => {
    const left = to.map((i) => `${i.title}\n${i.detail}`);
    return from.flatMap((i) => {
      const at = left.indexOf(`${i.title}\n${i.detail}`);
      if (at < 0) return [i.title];
      left.splice(at, 1);
      return [];
    });
  };
  const added = names(after.items, before.items);
  const gone = names(before.items, after.items);
  const lines = [
    before.summary === after.summary ? '' : `Before: ${before.summary}`,
    added.length ? `Added: ${added.join(', ')}` : '',
    gone.length ? `No longer there: ${gone.join(', ')}` : '',
  ].filter(Boolean);
  return lines.length ? lines : ['The same items, but a tab moved or changed page.'];
}

const CLOSES_OR_UNLOADS = ['close', 'stash', 'snooze', 'suspend'];

/** Enter never presses a button that closes or unloads tabs. */
const noEnter = (event: { key: string; preventDefault(): void }) => {
  if (event.key === 'Enter') event.preventDefault();
};

const tabCount = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`;

const CONFIRM_AFTER_MS = 600;

/** The second step: its own button, in its own place, dead for a moment after it appears. */
function ConfirmButton({
  label,
  busy,
  onConfirm,
}: {
  label: string;
  busy: boolean;
  onConfirm(): void;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), CONFIRM_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <button
      type="button"
      className="btn btn-sm btn-error"
      // Not where "Do it" is. Inline: the stylesheet is at its size limit.
      style={{ alignSelf: 'flex-end' }}
      disabled={busy || !ready}
      onKeyDown={noEnter}
      onClick={(event) => {
        if (event.detail <= 1) onConfirm();
      }}
    >
      {label}
    </button>
  );
}

interface RequestPanelProps {
  transport: PaletteTransport;
  initialText: string;
  onClose(): void;
  /** Puts a normal command search into the palette. */
  onSearch(text: string): void;
  onFinished(): Promise<void>;
}

export function RequestPanel({
  transport,
  initialText,
  onClose,
  onSearch,
  onFinished,
}: RequestPanelProps) {
  const [text, setText] = useState(initialText);
  const [reply, setReply] = useState<RequestRunReply | null>(null);
  const [withoutAi, setWithoutAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<string[]>([]);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const requestId = useRef<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const started = useRef(false);

  const send = async (work: () => Promise<RequestRunReply>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const own = ++generation.current;
    try {
      const next = await work();
      if (generation.current !== own) return;
      setReply(next);
      if ('withoutAi' in next && next.withoutAi) setWithoutAi(true);
      if (next.status === 'done' && next.closeSurface) await onFinished();
    } catch (e) {
      if (generation.current === own) setError(e instanceof Error ? e.message : 'That failed.');
    } finally {
      if (generation.current === own) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const plan = (typed: string) => {
    if (!typed.trim()) return;
    setReply(null);
    setChanges([]);
    setWithoutAi(false);
    requestId.current = crypto.randomUUID();
    void send(() =>
      transport.send('request.plan', { text: typed.trim(), requestId: requestId.current })
    );
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the text it opened with
  useEffect(() => {
    inputRef.current?.focus();
    if (started.current) return;
    started.current = true;
    plan(initialText);
  }, []);

  /** Drops whatever is in flight and any preview on screen: it was for other words. */
  const discard = () => {
    generation.current += 1;
    if (busyRef.current && requestId.current) {
      void transport.send('ai.cancel', { requestId: requestId.current }).catch(() => undefined);
    }
    busyRef.current = false;
    setBusy(false);
    setReply(null);
    setChanges([]);
    setError('');
  };

  const run = (preview: RequestPreview, commandConfirm?: string) =>
    void send(async () => {
      const next = await transport.send('request.run', {
        choice: preview.choice,
        token: preview.token,
        ...(commandConfirm ? { commandConfirm } : {}),
      });
      setChanges(
        next.status === 'preview' && next.changed ? difference(preview, next.preview) : []
      );
      return next;
    });

  const undo = (id: string) =>
    void send(async () => {
      const result = await transport.send('tabs.bulkUndo', { id });
      return { status: 'done', summary: result.summary };
    });

  return (
    <section
      className="tagged-request"
      aria-label="Do this"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        discard();
        onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          discard();
          plan(text);
        }}
      >
        <input
          ref={inputRef}
          className="input input-sm w-full"
          aria-label="What do you want done?"
          placeholder="e.g. suspend the tabs from github.com"
          maxLength={MAX_REQUEST}
          value={text}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            discard();
          }}
        />
      </form>
      {withoutAi && reply ? <p className="tagged-muted">Suggested without AI</p> : null}
      <output aria-live="polite">
        {busy ? 'Working…' : null}
        {error}
        {reply?.status === 'preview' && reply.changed ? (
          <>
            <p>Things changed since that preview. Nothing was done. Check it again.</p>
            {changes.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </>
        ) : null}
        {reply?.status === 'preview' || reply?.status === 'confirm' ? (
          <p>
            <strong>{reply.status === 'confirm' ? reply.summary : reply.preview.summary}</strong>
          </p>
        ) : null}
        {reply?.status === 'done' ? <p>{reply.summary}</p> : null}
        {reply?.status === 'ask' ? <p>{reply.question}</p> : null}
        {reply?.status === 'closest' || reply?.status === 'refused' ? <p>{reply.message}</p> : null}
      </output>
      {(reply?.status === 'preview' || reply?.status === 'confirm') &&
      reply.preview.choice.ignored ? (
        <p className="tagged-muted">Ignored: {reply.preview.choice.ignored}</p>
      ) : null}
      {reply?.status === 'confirm' ? (
        // Above the list, where "Do it" never is.
        <ConfirmButton
          key={reply.commandConfirm}
          busy={busy}
          label={
            reply.preview.choice.command === 'close'
              ? `Yes, close ${tabCount(reply.preview.items.filter((i) => !i.kept).length)}`
              : 'Yes, open them'
          }
          onConfirm={() => run(reply.preview, reply.commandConfirm)}
        />
      ) : null}
      {reply?.status === 'preview' || reply?.status === 'confirm' ? (
        <Items preview={reply.preview} />
      ) : null}
      {reply?.status === 'preview' ? (
        <button
          key={reply.preview.token}
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onKeyDown={CLOSES_OR_UNLOADS.includes(reply.preview.choice.command) ? noEnter : undefined}
          onClick={(event) => {
            // The second click of a double click was aimed at what was here before.
            if (event.detail <= 1) run(reply.preview);
          }}
        >
          Do it
        </button>
      ) : null}
      {reply?.status === 'ask'
        ? reply.options.map((option) => (
            <button
              type="button"
              key={option.label}
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void send(() => transport.send('request.plan', { choice: option.choice }))
              }
            >
              {option.label}
            </button>
          ))
        : null}
      {reply?.status === 'closest'
        ? reply.commands.map((command) => (
            <button
              type="button"
              key={command.id}
              className="btn btn-sm btn-ghost"
              onClick={() => onSearch(`> ${command.title}`)}
            >
              {command.title}
            </button>
          ))
        : null}
      {reply?.status === 'done' && reply.undo ? (
        <button
          type="button"
          className="tagged-undo"
          disabled={busy}
          onClick={() => undo(reply.undo?.id as string)}
        >
          Undo
        </button>
      ) : null}
    </section>
  );
}
