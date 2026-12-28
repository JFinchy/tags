import { useEffect, useState } from 'react';
import type { MessageMap } from '../../../background/messages';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import { Button, LinkButton, pressOnce } from '../parts';
import { FAILED } from '../use-rpc';

type Offer = NonNullable<MessageMap['quotes.offer']['result']>;

/** Enough to know it by. */
const short = (text: string) => (text.length > 160 ? `${text.slice(0, 160).trimEnd()}…` : text);

/** Offers to save what was selected when Tagged was opened over the page (`tags-6hbg`). */
export function QuoteOffer({
  surface,
  transport,
  onSaid,
}: {
  surface: PaletteSurface;
  transport: PaletteTransport;
  onSaid: (text: string, step?: string) => void;
}) {
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    // Behind the full page there is no page, and nobody gave access to one.
    if (surface === 'full-tab') return;
    let alive = true;
    transport.send('quotes.offer', {}).then(
      (found) => {
        if (alive) setOffer(found?.text ? found : null);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [surface, transport]);

  if (!offer) return null;
  const save = () => {
    setOffer(null);
    transport.send('quotes.save', { url: offer.url, text: offer.text }).then(
      ({ summary, step }) => onSaid(summary, step),
      () => onSaid(FAILED)
    );
  };
  return (
    <output className="offer" data-part="offer">
      <span dir="auto">
        You selected “{short(offer.text)}”
        {offer.cut ? ' It is long: only the start is kept.' : null}
      </span>
      <Button {...pressOnce(save)}>Save this quote</Button>
      <LinkButton className="small" onClick={() => setOffer(null)}>
        Not now
      </LinkButton>
    </output>
  );
}
