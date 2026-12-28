import { describe, expect, it } from 'vitest';
import { noteMoved, readUiNext, UI_MOVED_KEY, UI_NEXT_KEY } from './ui-next';

const area = (stored: Record<string, unknown>) => ({
  get: async () => stored,
  set: async () => undefined,
});

describe('the `ui.next` switch', () => {
  it('is stored under the key `ui.next`', () => {
    expect(UI_NEXT_KEY).toBe('ui.next');
  });

  it('is on when nothing is stored', async () => {
    expect(await readUiNext(area({}))).toBe(true);
  });

  it.each([true, 'false', 0, {}, [], null])('is on for the stored value %j', async (value) => {
    expect(await readUiNext(area({ 'ui.next': value }))).toBe(true);
  });

  it('is off only for `false`, what going back to the old one stores', async () => {
    expect(await readUiNext(area({ 'ui.next': false }))).toBe(false);
  });

  it('is off, without rejecting, when storage fails', async () => {
    const broken = {
      get: () => Promise.reject(new Error('storage is gone')),
      set: async () => undefined,
    };
    expect(await readUiNext(broken)).toBe(false);
  });
});

describe('the note about what moved where', () => {
  const noted = async (stored: Record<string, unknown>, ...reasons: string[]) => {
    const data = { ...stored };
    const kept = {
      get: async () => ({ ...data }),
      set: async (items: Record<string, unknown>) => void Object.assign(data, items),
    };
    for (const reason of reasons) await noteMoved(kept, reason);
    return data[UI_MOVED_KEY];
  };

  it('waits for somebody who updates from the old interface', async () => {
    expect(await noted({}, 'update')).toBe(true);
    expect(await noted({}, 'update', 'update')).toBe(true);
  });

  it('is never for a new install, also after its first update', async () => {
    expect(await noted({}, 'install', 'update')).toBe(false);
  });

  it('does not come back with the next update once it was read', async () => {
    expect(await noted({ [UI_MOVED_KEY]: false }, 'update')).toBe(false);
  });

  it('is left alone when only Chrome was updated', async () => {
    expect(await noted({}, 'chrome_update', 'shared_module_update')).toBeUndefined();
  });
});
