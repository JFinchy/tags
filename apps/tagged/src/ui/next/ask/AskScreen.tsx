import { useEffect, useRef, useState } from 'react';
import type { RequestPreview, RequestRunReply } from '../../../background/messages.request';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton, pressOnce, Small } from '../parts';
import { Line, many, Screen } from '../Screen';
import './ask.css';

const EXAMPLES = [
  'close duplicates',
  'suspend everything except github',
  'tag the lisbon tabs as travel',
  'group github as Review',
  'save old tabs',
];
const UNKNOWN =
  'I am not sure what that means. Start with close, save, suspend, group, tag, snooze, read or mute.';
/** Requests about single tabs, any of which can be left out. */
const ON_TABS = /^(close|stash|suspend|snooze|tag|group-as|read-later|mute)$/;
const MAX_TEXT = 300;
const TYPING_MS = 180;
/** The second question appears where nothing was, but a hurried click must still not answer it. */
const READ_MS = 600;

export interface AskDone {
  text: string;
  /** The step in History that takes it back. */
  step?: string | undefined;
  close?: boolean | undefined;
}

const Option = (props: { onClick: () => void; children: string }) => (
  <button type="button" className="choice" data-part="choice" {...props} />
);

/**
 * "Say what you want done" (`tags-c06m`). The preview follows the typing, with rules only. Enter
 * may ask the AI about words the rules do not know. Only the button changes anything.
 */
export function AskScreen({
  transport,
  start,
  onBack,
  onDone,
}: {
  transport: PaletteTransport;
  start: string;
  onBack: () => void;
  onDone: (done: AskDone) => void;
}) {
  const [text, setText] = useState(start);
  const [reply, setReply] = useState<RequestRunReply>();
  const [skip, setSkip] = useState<number[]>([]);
  const [busy, setBusy] = useState<'reading' | 'doing'>();
  const [failed, setFailed] = useState('');
  const [ready, setReady] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const asking = useRef<string | undefined>(undefined);
  const doing = useRef(false);

  /** What is on its way is about other words. */
  const forget = () => {
    latest.current += 1;
    if (asking.current) {
      void transport.send('ai.cancel', { requestId: asking.current }).catch(() => undefined);
    }
    asking.current = undefined;
  };

  const plan = async (typed: string, typing: boolean) => {
    forget();
    const own = latest.current;
    const requestId = typing ? undefined : crypto.randomUUID();
    asking.current = requestId;
    if (!typing) setBusy('reading');
    setFailed('');
    try {
      const next = await transport.send('request.plan', {
        text: typed,
        more: true,
        ...(typing ? { typing } : { requestId }),
      });
      if (own !== latest.current) return;
      setSkip([]);
      setReply(next);
    } catch {
      if (own === latest.current) setFailed('Tagged did not answer. Press Enter to try again.');
    }
    if (own !== latest.current) return;
    asking.current = undefined;
    setBusy(undefined);
  };

  const run = async (preview: RequestPreview, commandConfirm?: string) => {
    if (doing.current) return;
    doing.current = true;
    forget();
    setBusy('doing');
    setFailed('');
    try {
      const next = await transport.send('request.run', {
        choice: preview.choice,
        token: preview.token,
        ...(skip.length ? { skip } : {}),
        ...(commandConfirm ? { commandConfirm } : {}),
      });
      if (next.status === 'done') {
        onDone({ text: next.summary, step: next.step, close: next.closeSurface });
        return;
      }
      if (next.status !== 'confirm') setSkip([]);
      setReply(next);
    } catch {
      setFailed('That did not work. Look at your tabs before you try again.');
    } finally {
      doing.current = false;
      setBusy(undefined);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the words change
  useEffect(() => {
    const typed = text.trim();
    if (doing.current) return;
    forget();
    setBusy(undefined);
    setReply(undefined);
    if (!typed) return;
    const timer = setTimeout(() => void plan(typed, true), TYPING_MS);
    return () => clearTimeout(timer);
  }, [text]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, and once more on the way out
  useEffect(() => {
    input.current?.focus();
    return forget;
  }, []);

  const confirm = reply?.status === 'confirm' ? reply.commandConfirm : undefined;
  useEffect(() => {
    setReady(false);
    if (!confirm) return;
    const timer = setTimeout(() => setReady(true), READ_MS);
    return () => clearTimeout(timer);
  }, [confirm]);

  const preview =
    reply?.status === 'preview' || reply?.status === 'confirm' ? reply.preview : undefined;
  const touched = preview?.items.filter((i) => !i.kept) ?? [];
  const kept = preview?.items.filter((i) => i.kept) ?? [];
  const left = touched.length - skip.length;
  const canSkip = preview !== undefined && ON_TABS.test(preview.choice.command) && !confirm;
  const summary = preview?.summary.replace(
    many(touched.length, 'tab'),
    skip.length ? many(left, 'tab') : '$&'
  );

  return (
    <Screen title="What do you want done?" onBack={onBack}>
      <form
        className="wanted"
        onSubmit={(e) => {
          e.preventDefault();
          // Enter here only reads the words again, with AI where it is set up.
          if (text.trim() && !doing.current) void plan(text.trim(), false);
        }}
      >
        <div className="field" data-part="field">
          <input
            ref={input}
            data-part="input"
            aria-label="What do you want done?"
            placeholder="Close the recipe tabs"
            autoComplete="off"
            maxLength={MAX_TEXT}
            value={text}
            disabled={busy === 'doing'}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {text.trim() ? null : (
          <>
            <p className="soft">Try one of these:</p>
            {EXAMPLES.map((x) => (
              <Option
                key={x}
                onClick={() => {
                  setText(x);
                  input.current?.focus();
                }}
              >
                {x}
              </Option>
            ))}
          </>
        )}
        <div aria-live="polite" className="wanted">
          {busy === 'reading' ? <p className="soft">Reading that…</p> : null}
          {failed ? <p role="alert">{failed}</p> : null}
          {reply?.status === 'preview' && reply.changed ? (
            <p>Your tabs changed since, so nothing was done. Look again:</p>
          ) : null}
          {preview ? (
            <p>
              <b>{summary}</b>
            </p>
          ) : null}
          {preview?.choice.ignored ? (
            <Small>Not understood, and left out: {preview.choice.ignored}</Small>
          ) : null}
          {reply?.status === 'refused' ? <p>{reply.message}</p> : null}
          {reply?.status === 'closest' ? (
            <p>{/^(Nothing|No )/.test(reply.message) ? reply.message : UNKNOWN}</p>
          ) : null}
          {reply?.status === 'ask' ? <p>{reply.question}</p> : null}
        </div>
        {reply?.status === 'ask'
          ? reply.options.map((o) => (
              <Option
                key={o.label}
                onClick={() => {
                  forget();
                  const own = latest.current;
                  transport.send('request.plan', { choice: o.choice }).then(
                    (next) => {
                      if (own === latest.current) setReply(next);
                    },
                    () => setFailed('That did not work. Nothing was changed.')
                  );
                }}
              >
                {o.label}
              </Option>
            ))
          : null}
        {preview ? (
          <>
            {touched.length ? (
              <section aria-label="Tabs it would change">
                {touched.map((i, at) => {
                  const id = i.tabId;
                  const out = id !== undefined && skip.includes(id);
                  return (
                    <Line
                      key={id ?? `${at}`}
                      title={out ? <s>{i.title}</s> : i.title}
                      detail={i.elsewhere ? `${i.detail}, in another window` : i.detail}
                      site={i.detail}
                    >
                      {canSkip && id !== undefined ? (
                        <LinkButton
                          className="small"
                          disabled={busy !== undefined}
                          aria-label={`${out ? 'Put back' : 'Leave out'}: ${i.title}`}
                          onClick={() =>
                            setSkip(out ? skip.filter((x) => x !== id) : [...skip, id])
                          }
                        >
                          {out ? 'Put back' : 'Leave out'}
                        </LinkButton>
                      ) : null}
                    </Line>
                  );
                })}
              </section>
            ) : null}
            {kept.length ? (
              <Small>
                Left alone:{' '}
                {kept
                  .slice(0, 5)
                  .map((i) => i.title)
                  .join(', ')}
                {kept.length > 5 ? ` and ${kept.length - 5} more` : ''}
              </Small>
            ) : null}
            <div className="line">
              {confirm ? (
                <Button
                  key={confirm}
                  variant="bad"
                  disabled={!ready || busy !== undefined}
                  {...pressOnce(() => void run(preview, confirm))}
                >
                  {preview.choice.command === 'close'
                    ? `Yes, close ${many(left, 'tab')}`
                    : 'Yes, open them'}
                </Button>
              ) : (
                <Button
                  key={preview.token}
                  variant="go"
                  disabled={busy !== undefined || (touched.length > 0 && left === 0)}
                  {...pressOnce(() => void run(preview))}
                >
                  Do it
                </Button>
              )}
              <span className="soft small">
                Nothing happens before you press this.
                {canSkip && !/^(suspend|mute)$/.test(preview.choice.command)
                  ? ' Undo brings it back.'
                  : ''}
              </span>
            </div>
          </>
        ) : null}
      </form>
    </Screen>
  );
}
