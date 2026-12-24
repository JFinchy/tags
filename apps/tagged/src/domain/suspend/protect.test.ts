import { describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { CHANGE_WINDOW_MS, protectionOf, SOUND_WINDOW_MS, takesCalls } from './protect';

const NOW = 100_000_000;
const tab = (props: Partial<Tab> = {}): Tab => ({
  id: 1,
  windowId: 1,
  index: 0,
  active: false,
  pinned: false,
  url: 'https://example.com/a',
  title: 'A',
  ...props,
});
const of = (props: Partial<Tab> = {}, extra: Partial<Parameters<typeof protectionOf>[1]> = {}) =>
  protectionOf(tab(props), { now: NOW, ownClaim: false, ...extra });

describe('protectionOf', () => {
  it('leaves an ordinary quiet page unprotected', () => {
    expect(of()).toBeUndefined();
  });

  it('recent sound protects until the window has passed', () => {
    expect(of({}, { activity: { sound: NOW - SOUND_WINDOW_MS + 1 } })).toBe('recent-sound');
    expect(of({}, { activity: { sound: NOW - SOUND_WINDOW_MS } })).toBeUndefined();
  });

  it('a background change protects until the window has passed: once an hour ago is eligible', () => {
    expect(of({}, { activity: { changed: NOW - CHANGE_WINDOW_MS + 1 } })).toBe('changed');
    expect(of({}, { activity: { changed: NOW - CHANGE_WINDOW_MS } })).toBeUndefined();
    expect(of({}, { activity: { changed: NOW - 60 * 60_000 } })).toBeUndefined();
  });

  it.each([
    'https://meet.google.com/abc-defg-hij',
    'https://us02web.zoom.us/wc/123/join',
    'https://teams.microsoft.com/v2/',
    'https://teams.live.com/meet/1',
    'https://teams.cloud.microsoft/',
    'https://acme.webex.com/meet/x',
    'https://whereby.com/room',
    'https://meet.jit.si/room',
  ])('a meeting site is protected: %s', (url) => {
    expect(of({ url })).toBe('call-site');
    expect(takesCalls(url)).toBe(true);
  });

  it.each([
    'https://app.slack.com/client/T1/C1',
    'https://discord.com/channels/1/2',
    'https://web.whatsapp.com/',
    'https://www.messenger.com/t/1',
  ])('a chat site is held for a draft: %s', (url) => {
    expect(of({ url })).toBe('chat');
  });

  it.each([
    'https://zoom.us.evil.example/',
    'https://notzoom.us/',
    'https://example.com/?u=https://meet.google.com/',
    'https://google.com/meet',
    'not a url',
  ])('a look-alike is not: %s', (url) => {
    expect(takesCalls(url)).toBe(false);
  });

  it('judges where the tab is going as well as where it is', () => {
    expect(of({ pendingUrl: 'https://meet.google.com/abc' })).toBe('call-site');
  });

  it.each([
    { url: 'https://example.com/report.pdf' },
    { url: 'https://example.com/report.PDF?dl=1#page=3' },
    { url: 'https://example.com/download?id=7', title: 'report.pdf' },
  ])('a PDF is protected: %o', (props) => {
    expect(of(props)).toBe('pdf');
  });

  it('a page only mentioning pdf is not', () => {
    expect(
      of({ url: 'https://example.com/pdf-tools?f=a.pdf', title: 'PDF tools' })
    ).toBeUndefined();
  });

  it('autoDiscardable false from someone else protects; our own claim does not', () => {
    expect(of({ autoDiscardable: false })).toBe('other-extension');
    expect(of({ autoDiscardable: false }, { ownClaim: true })).toBeUndefined();
    expect(of({ autoDiscardable: true })).toBeUndefined();
  });
});
