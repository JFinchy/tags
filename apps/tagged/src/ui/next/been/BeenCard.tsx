import { useEffect, useState } from 'react';
import type { MessageMap } from '../../../background/messages';
import { normalisedKey } from '../../../domain/url-key';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import { Button, LinkButton } from '../parts';
import { many } from '../Screen';

type Been = NonNullable<MessageMap['been.get']['result']>;
const DAY = 86_400_000;

/** The page Tagged was opened over was saved before: when, your note, and what goes with it. */
export function BeenCard({
  surface,
  transport,
  onPeek,
}: {
  surface: PaletteSurface;
  transport: PaletteTransport;
  onPeek: (tabId: number) => void;
}) {
  const [been, setBeen] = useState<Been | null>(null);
  const [related, setRelated] = useState(0);
  useEffect(() => {
    if (surface === 'full-tab') return;
    let alive = true;
    const load = async () => {
      const found = await transport.send('been.get', {});
      if (!alive || !found) return;
      setBeen(found);
      const { tabId, url } = found;
      const peek = await transport.send('tabs.peek', { key: normalisedKey(url), url, tabId });
      if (alive) setRelated(peek.related.length);
    };
    load().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [surface, transport]);

  if (!been) return null;
  const days = Math.max(1, Math.round((been.now - been.savedAt) / DAY));
  return (
    <output className="offer" data-part="offer">
      <span dir="auto">
        You saved this page {many(days, 'day')} ago.{been.note ? ` Your note: “${been.note}”` : ''}
      </span>
      {related ? (
        <Button onClick={() => onPeek(been.tabId)}>Show {many(related, 'related page')}</Button>
      ) : null}
      <LinkButton
        className="small"
        onClick={() => {
          setBeen(null);
          void transport.send('been.hide', { tabId: been.tabId }).catch(() => undefined);
        }}
      >
        Hide
      </LinkButton>
    </output>
  );
}
