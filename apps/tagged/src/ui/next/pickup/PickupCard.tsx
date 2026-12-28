import { type ReactNode, useEffect, useState } from 'react';
import type { PickupView } from '../../../background/messages.pickup';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton } from '../parts';
import { FAILED, useLoad, useRun } from '../use-rpc';
import '../news/news.css';
import './pickup.css';

/** Coming back to a workspace, or leaving one (`tags-qza8`). `children` shows when neither did. */
export function PickupCard({
  transport,
  at,
  onSaid,
  children,
}: {
  transport: PaletteTransport;
  /** The workspace you are in: another one means that there may be something to say. */
  at: string | undefined;
  onSaid: (text: string, step?: string | undefined) => void;
  children?: ReactNode;
}) {
  const { value, load } = useLoad(transport, 'workspaces.pickup', ['tabs', 'saved', 'history']);
  const { busy, run } = useRun();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `at` says when to look again
  useEffect(() => void load(), [at, load]);

  const answer = (work: () => Promise<{ summary: string; step?: string } | undefined>) =>
    void run(async () => {
      try {
        const done = await work();
        if (done?.summary) onSaid(done.summary, done.step);
      } catch {
        onSaid(FAILED);
      }
      await load();
      // The button that was pressed is gone: typing goes to the search again.
      document.querySelector<HTMLElement>('.tagged-next [data-part="search-input"]')?.focus();
      return undefined;
    });
  const hide = (card: 'back' | 'ask') =>
    answer(async () => {
      await transport.send('workspaces.pickupHide', { card });
      return undefined;
    });

  const { back, ask } = value ?? {};
  if (!back && !ask) return children ?? null;
  return (
    <>
      <div aria-live="polite">
        {back ? (
          <div className="offer pickup" data-part="offer">
            <span>
              <b>Welcome back to {back.name}.</b> You were last here {back.when}.
              {back.note ? (
                <>
                  <br />
                  Your note: “{back.note}”
                </>
              ) : null}
              {back.news.length ? (
                <>
                  <br />
                  Since then: {back.news.join(', ')}
                </>
              ) : null}
            </span>
            {back.note ? (
              <Button
                disabled={busy}
                onClick={() =>
                  answer(() =>
                    transport.send('workspaces.note', { id: back.id, note: '', card: 'back' })
                  )
                }
              >
                Done with this note
              </Button>
            ) : null}
            <LinkButton className="small" disabled={busy} onClick={() => hide('back')}>
              Hide
            </LinkButton>
          </div>
        ) : null}
      </div>
      {ask ? (
        <Ask
          key={ask.id}
          ask={ask}
          busy={busy}
          onSave={(note) =>
            answer(() => transport.send('workspaces.note', { id: ask.id, note, card: 'ask' }))
          }
          onSkip={() => hide('ask')}
        />
      ) : null}
    </>
  );
}

function Ask({
  ask,
  busy,
  onSave,
  onSkip,
}: {
  ask: NonNullable<PickupView['ask']>;
  busy: boolean;
  onSave: (note: string) => void;
  onSkip: () => void;
}) {
  const [text, setText] = useState(ask.note ?? '');
  return (
    <form
      className="offer jot pickup"
      data-part="offer"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text);
      }}
    >
      <label htmlFor="jot">You left {ask.name}. What were you in the middle of?</label>
      <input
        id="jot"
        className="text"
        data-part="input"
        value={text}
        maxLength={5000}
        autoComplete="off"
        placeholder="Waiting on a review"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // While composing (Japanese, Chinese) the key belongs to the word.
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.stopPropagation();
          onSkip();
        }}
      />
      <Button type="submit" disabled={busy}>
        Save note
      </Button>
      <LinkButton className="small" disabled={busy} onClick={onSkip}>
        Skip
      </LinkButton>
    </form>
  );
}
