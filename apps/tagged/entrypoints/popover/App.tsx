import type { PaletteTransport } from '../../src/ui/runtime-client';
import { TaggedApp } from '../../src/ui/TaggedApp';

export default function App({ transport }: { transport?: PaletteTransport }) {
  return <TaggedApp title="Tagged" surface="popover" transport={transport} />;
}
