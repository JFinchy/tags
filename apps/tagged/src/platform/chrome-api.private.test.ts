import { describe, expect, it, vi } from 'vitest';
import { createRealChromeApi } from './chrome-api.real';

const raw = (id: number, incognito: boolean) => ({
  id,
  windowId: 1,
  index: id,
  active: false,
  pinned: false,
  incognito,
});
const query = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({
  browser: { tabs: { query }, storage: { local: {}, session: {}, sync: {} } },
}));

describe('real adapter: private tabs', () => {
  it('leaves them out unless asked, and never passes the flag to the browser', async () => {
    query.mockResolvedValue([raw(1, false), raw(2, true)]);
    const api = createRealChromeApi();
    expect((await api.tabs.query({ active: true })).map((t) => t.id)).toEqual([1]);
    expect((await api.tabs.query({ includePrivate: true })).map((t) => t.id)).toEqual([1, 2]);
    expect(query.mock.calls).toEqual([[{ active: true }], [{}]]);
  });
});
