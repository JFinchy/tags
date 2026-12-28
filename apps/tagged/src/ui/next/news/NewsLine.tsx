import { useEffect } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import type { NewsItem } from '../../../background/messages.news';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton, pressOnce } from '../parts';
import { FAILED, useLoad, useRun } from '../use-rpc';
import './news.css';

/** One quiet line for news (`tags-c1qp`): the worker picks the most important thing waiting. */
export function NewsLine({
  transport,
  onGo,
  onSaid,
  onSteps,
}: {
  transport: PaletteTransport;
  onGo: (where: FullSpot | 'tags' | 'week' | 'day') => void;
  onSaid: (text: string, step?: string | undefined) => void;
  /** All steps of the workspace that is going, or straight to the page of one (`tags-bazv`). */
  onSteps: (id: string, step?: string) => void;
}) {
  const { value, load } = useLoad(transport, 'news.get', ['groups', 'saved', 'settings']);
  const { busy, run } = useRun();
  useEffect(() => {
    const again = () => void load();
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [load]);

  const item = value?.item;
  const steps = item?.steps;
  const send = (work: (item: NewsItem) => Promise<void>) =>
    run(async () => {
      if (!item) return undefined;
      try {
        await work(item);
      } catch {
        onSaid(FAILED);
      }
      await load();
      return undefined;
    });
  const yes = () => {
    if (item?.go) onGo(item.go);
    else if (item?.full) onGo('news');
    else {
      void send(async ({ id }) => {
        const { summary, step } = await transport.send('news.do', { id });
        onSaid(summary, step);
      });
    }
  };

  return (
    <div aria-live="polite">
      {item ? (
        <div className="offer" data-part="offer">
          {steps ? (
            <span>
              <b>
                {steps.name}: {steps.done} of {steps.total}.
              </b>{' '}
              {steps.next ? `Next: ${steps.next}` : 'Every step is done.'}
            </span>
          ) : (
            <span>
              {item.lead ? <b>{item.lead} </b> : null}
              {item.text}
            </span>
          )}
          {steps?.step ? (
            <Button onClick={() => onSteps(steps.id, steps.step)}>Open it</Button>
          ) : null}
          {/* Keyed by the item: the next one is another button, which a double click must not press. */}
          {item.yes ? (
            <Button key={item.id} disabled={busy} {...pressOnce(yes)}>
              {item.yes}
            </Button>
          ) : null}
          {steps ? (
            <LinkButton className="small" onClick={() => onSteps(steps.id)}>
              {steps.step ? 'All steps' : 'Finish'}
            </LinkButton>
          ) : (
            <LinkButton
              key={`${item.id} later`}
              className="small"
              disabled={busy}
              {...pressOnce(
                () =>
                  void send(async ({ id }) => {
                    const { summary, step } = await transport.send('news.later', { id });
                    if (summary) onSaid(summary, step);
                  })
              )}
            >
              {item.no ?? (item.yes ? 'Not now' : 'OK')}
            </LinkButton>
          )}
        </div>
      ) : null}
    </div>
  );
}
