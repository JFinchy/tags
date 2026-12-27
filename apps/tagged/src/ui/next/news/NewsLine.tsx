import { useEffect } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import type { NewsItem } from '../../../background/messages.news';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton, pressOnce } from '../parts';
import { useLoad, useRun } from '../use-rpc';
import './news.css';

/** One quiet line for news (`tags-c1qp`): the worker picks the most important thing waiting. */
export function NewsLine({
  transport,
  onGo,
  onSaid,
}: {
  transport: PaletteTransport;
  onGo: (where: FullSpot | 'tags') => void;
  onSaid: (text: string, step?: string | undefined) => void;
}) {
  const { value, load } = useLoad(transport, 'news.get', ['groups', 'saved', 'settings']);
  const { busy, run } = useRun();
  useEffect(() => {
    const again = () => void load();
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [load]);

  const item = value?.item;
  const send = (work: (item: NewsItem) => Promise<void>) =>
    run(async () => {
      if (!item) return undefined;
      try {
        await work(item);
      } catch {
        onSaid('That did not work. Nothing was changed.');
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
          <span>{item.text}</span>
          {/* Keyed by the item: the next one is another button, which a double click must not press. */}
          {item.yes ? (
            <Button key={item.id} disabled={busy} {...pressOnce(yes)}>
              {item.yes}
            </Button>
          ) : null}
          <LinkButton
            key={`${item.id} later`}
            className="small"
            disabled={busy}
            {...pressOnce(
              () =>
                void send(async ({ id }) => {
                  await transport.send('news.later', { id });
                })
            )}
          >
            {item.yes ? 'Not now' : 'OK'}
          </LinkButton>
        </div>
      ) : null}
    </div>
  );
}
