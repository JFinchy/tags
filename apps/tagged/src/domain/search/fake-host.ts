/** `ModelHost` without a model or a network: unit tests and e2e builds. */
import { fakeEmbed } from './fake';
import type { MeaningService, ModelHost } from './service';
import { MODEL_TOTAL } from './settings';

export function createFakeHost(service: () => MeaningService | undefined): ModelHost {
  return {
    async download() {
      setTimeout(
        () =>
          void service()?.onModelStatus({
            state: 'ready',
            received: MODEL_TOTAL,
            total: MODEL_TOTAL,
          }),
        0
      );
    },
    cancel: async () => undefined,
    remove: async () => undefined,
    isDownloading: async () => false,
    embed: async (texts) => texts.map(fakeEmbed),
    release: async () => undefined,
  };
}
