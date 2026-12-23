import { describe, expect, it, vi } from 'vitest';

/** Only the worker may ask the offscreen page for the model: no tab and no other page of ours. */

const handle = vi.fn(async () => ({ ok: true }));
vi.mock('./host', () => ({ handle }));

describe('the offscreen page message guard', () => {
  it('answers the worker and ignores everyone else', async () => {
    type Listener = (m: unknown, s: object, respond: (r: unknown) => void) => boolean;
    let listener: Listener | undefined;
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'me',
        sendMessage: async () => undefined,
        onMessage: {
          addListener: (l: Listener) => {
            listener = l;
          },
        },
      },
    });
    await import('../../entrypoints/offscreen/main');
    const message = { target: 'tagged-offscreen', op: 'probe' };
    const ask = (sender: object, m: unknown = message) => listener?.(m, sender, () => undefined);
    expect(ask({ id: 'other' })).toBe(false);
    expect(ask({ id: 'me', tab: { id: 1 } })).toBe(false);
    expect(ask({ id: 'me', url: 'chrome-extension://me/popup.html' })).toBe(false);
    expect(ask({ id: 'me' }, { type: 'tagged' })).toBe(false);
    expect(handle).not.toHaveBeenCalled();
    expect(ask({ id: 'me', url: 'chrome-extension://me/background.js' })).toBe(true);
    await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });
});
