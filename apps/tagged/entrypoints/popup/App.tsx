import { OffersBanner } from '../../src/ui/OffersBanner';
import { getDefaultExtensionTransport } from '../../src/ui/runtime-client';
import { TaggedApp } from '../../src/ui/TaggedApp';

export default function App() {
  return (
    <>
      <OffersBanner transport={getDefaultExtensionTransport()} />
      <TaggedApp title="Tagged" surface="popup" />
    </>
  );
}
