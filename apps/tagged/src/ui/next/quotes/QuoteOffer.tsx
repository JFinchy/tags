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
  answered,
  onAnswer,
}: {
  surface: PaletteSurface;
  transport: PaletteTransport;
  onSaid: (text: string, step?: string) => void;
  /** The text that was saved or refused while Tagged is open. */
  answered: string | undefined;
  onAnswer: (text: string | undefined) => void;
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

  if (!offer || offer.text === answered) return null;
  const save = () => {
    onAnswer(offer.text);
    transport.send('quotes.save', { url: offer.url, text: offer.text }).then(
      ({ summary, step }) => onSaid(summary, step),
      () => {
        onAnswer(undefined);
        onSaid(FAILED);
      }
    );
  };
  return (
    <output className="offer" data-part="offer">
      <span dir="auto">
        You selected “{short(offer.text)}”
        {offer.cut ? ' It is long: only the start is kept.' : null}
      </span>
      <Button {...pressOnce(save)}>Save this quote</Button>
      <LinkButton className="small" onClick={() => onAnswer(offer.text)}>
        Not now
      </LinkButton>
    </output>
  );
}
