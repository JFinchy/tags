import type { PaletteTransport } from '../../runtime-client';
import { LinkButton, pressOnce } from '../parts';
import { FAILED, useLoad } from '../use-rpc';
import './quotes.css';

/** The quotes saved with a page, in Peek. Nothing while presenting: the worker does not answer. */
export function PeekQuotes({
  transport,
  url,
  onSaid,
  onOpened,
}: {
  transport: PaletteTransport;
  url: string;
  onSaid: (text: string, step?: string) => void;
  onOpened: () => void;
}) {
  const { value, load } = useLoad(transport, 'quotes.list', ['saved', 'history'], { url });
  const key = value?.key ?? '';
  const failed = () => onSaid(FAILED);
  const go = (at: number, link: string) => {
    if (!value?.here) {
      // From the click itself: Chrome takes a link to a sentence only from a person.
      window.open(link, '_blank', 'noopener');
      onOpened();
      return;
    }
    transport
      .send('quotes.open', { key, at })
      .then(
        ({ found }) => (found ? onOpened() : onSaid('That text is not on this page now.')),
        failed
      );
  };
  return (value?.quotes ?? []).map(({ text, at, link }) => (
    <blockquote key={at} className="quote" data-part="quote" dir="auto">
      {text}{' '}
      <LinkButton
        className="small"
        title="Opens the page at this sentence. If the page has changed, it opens at the top."
        onClick={() => go(at, link)}
      >
        Go to it
      </LinkButton>{' '}
      <LinkButton
        className="small"
        {...pressOnce(() => {
          void transport.send('quotes.remove', { key, at }).then(({ summary, step }) => {
            onSaid(summary, step);
            return load();
          }, failed);
        })}
      >
        Remove
      </LinkButton>
    </blockquote>
  ));
}
