import { describe, expect, it } from 'vitest';
import { readUiNext, UI_NEXT_KEY } from './ui-next';

const area = (stored: Record<string, unknown>) => ({
  get: async () => stored,
  set: async () => undefined,
});

describe('the `ui.next` switch', () => {
  it('is stored under the key `ui.next`', () => {
    expect(UI_NEXT_KEY).toBe('ui.next');
  });

  it('is off when nothing is stored', async () => {
    expect(await readUiNext(area({}))).toBe(false);
  });

  it.each(['true', 1, {}, [], null, false])('is off for the stored value %j', async (value) => {
    expect(await readUiNext(area({ 'ui.next': value }))).toBe(false);
  });

  it('is on only for `true`', async () => {
    expect(await readUiNext(area({ 'ui.next': true }))).toBe(true);
  });

  it('is off, without rejecting, when storage fails', async () => {
    const broken = {
      get: () => Promise.reject(new Error('storage is gone')),
      set: async () => undefined,
    };
    expect(await readUiNext(broken)).toBe(false);
  });
});
