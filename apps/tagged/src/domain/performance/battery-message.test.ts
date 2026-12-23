import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BATTERY_MESSAGE_TYPE, isOffscreenSender, parseBatteryMessage } from './battery-message';

const policy = { extensionId: 'abc', origin: 'chrome-extension://abc' };
const good = { id: 'abc', url: 'chrome-extension://abc/offscreen.html', frameId: 0 };

describe('the offscreen page sender policy', () => {
  it('accepts the sender real Chrome gives an offscreen document (no frameId)', () => {
    const { frameId: _none, ...real } = good;
    expect(isOffscreenSender({ ...real, origin: policy.origin } as never, policy)).toBe(true);
  });

  it('accepts only our offscreen page', () => {
    expect(isOffscreenSender(good, policy)).toBe(true);
  });
  it.each([
    ['another extension', { ...good, id: 'zzz' }],
    ['another page of ours', { ...good, url: 'chrome-extension://abc/tagged.html' }],
    ['the popup', { ...good, url: 'chrome-extension://abc/popup.html' }],
    [
      'a web page claiming our id',
      { id: 'abc', url: 'https://evil.test/offscreen.html', frameId: 0, tab: { id: 1 } },
    ],
    ['another origin', { ...good, url: 'chrome-extension://other/offscreen.html' }],
    ['a query string', { ...good, url: `${good.url}?x=1` }],
    ['a fragment', { ...good, url: `${good.url}#x` }],
    ['a longer path', { ...good, url: 'chrome-extension://abc/x/offscreen.html' }],
    ['a child frame', { ...good, frameId: 3 }],
    ['an embedding tab', { ...good, tab: { id: 4 } }],
    ['no url', { id: 'abc', frameId: 0 }],
    ['an unparsable url', { ...good, url: 'not a url' }],
  ])('rejects %s', (_n, sender) => {
    expect(isOffscreenSender(sender, policy)).toBe(false);
  });
  it('rejects a missing sender', () => expect(isOffscreenSender(undefined, policy)).toBe(false));
});

describe('parseBatteryMessage', () => {
  const t = BATTERY_MESSAGE_TYPE;
  it('accepts the two documented shapes', () => {
    expect(parseBatteryMessage({ type: t, supported: false })).toEqual({ supported: false });
    expect(parseBatteryMessage({ type: t, supported: true, level: 0.5, charging: false })).toEqual({
      supported: true,
      level: 0.5,
      charging: false,
    });
  });
  it.each([
    null,
    'x',
    { type: 'other', supported: false },
    { type: t },
    { type: t, supported: true },
    { type: t, supported: true, level: 2, charging: true },
    { type: t, supported: true, level: -1, charging: true },
    { type: t, supported: true, level: Number.NaN, charging: true },
    { type: t, supported: true, level: 0.5, charging: 'yes' },
    { type: t, supported: false, extra: 1 },
  ])('rejects %j', (m) => expect(parseBatteryMessage(m)).toBeUndefined());
});

describe('the offscreen entrypoint', () => {
  it('repeats the same message type (it has no imports)', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../../../entrypoints/offscreen/main.ts'),
      'utf8'
    );
    expect(src).toContain(`const BATTERY_MESSAGE_TYPE = '${BATTERY_MESSAGE_TYPE}'`);
    expect(src).not.toMatch(/^import /m);
  });
});
