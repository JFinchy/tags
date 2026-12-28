import type { PaletteTransport } from '../../runtime-client';
import { LinkButton } from '../parts';
import { many } from '../Screen';
import { useLoad } from '../use-rpc';
import { fromText, whenOpened } from './words';

/** Peek's line about what opened the page. Nothing while presenting: the worker does not answer. */
export function PeekTrail({
  transport,
  url,
  tabId,
  onShow,
}: {
  transport: PaletteTransport;
  url: string;
  tabId: number | undefined;
  onShow: () => void;
}) {
  const { value } = useLoad(transport, 'trail.get', ['tabs', 'sites'], {
    url,
    ...(tabId === undefined ? {} : { tabId }),
  });
  if (!value?.times) return null;
  const [last] = value.times;
  const when =
    last === undefined
      ? ''
      : ` Opened ${many(value.times.length, 'time')}, last ${whenOpened(last, value.now).replace(/^(Today|Yesterday)/, (d) => d.toLowerCase())}.`;
  return (
    <p className="peek-desc">
      {fromText(value.from)}.{when} <LinkButton onClick={onShow}>How you got here</LinkButton>
    </p>
  );
}
