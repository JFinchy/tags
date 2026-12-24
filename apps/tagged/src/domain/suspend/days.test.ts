import { describe, expect, it } from 'vitest';
import type { Tab } from '../../platform/chrome-api';
import { protectionOf, takesCalls } from './protect';

/** Realistic days: what stays loaded, and what a memory saver may take. */

const NOW = 1_000 * 86_400_000;
const MIN = 60_000;
const HOUR = 60 * MIN;

interface Day {
  url: string;
  /** Since the person last had this tab in front. */
  away?: number;
  sound?: number;
  changed?: number;
  left?: number;
  front?: number;
  watched?: number;
  first?: boolean;
  keeps: ReturnType<typeof protectionOf>;
}

const verdict = (d: Day) => {
  const tab: Tab = {
    id: 1,
    windowId: 1,
    index: 0,
    active: false,
    pinned: false,
    url: d.url,
    title: 'T',
    ...(d.away === undefined ? {} : { lastAccessed: NOW - d.away }),
  };
  const activity = {
    ...(d.sound === undefined ? {} : { sound: NOW - d.sound }),
    ...(d.changed === undefined ? {} : { changed: NOW - d.changed }),
    ...(d.left === undefined ? {} : { left: NOW - d.left }),
    ...(d.front === undefined ? {} : { front: d.front }),
    ...(d.watched === undefined ? {} : { watched: NOW - d.watched }),
  };
  return protectionOf(tab, {
    now: NOW,
    activity,
    ownClaim: false,
    suspendFirst: d.first === true,
  });
};

const SLACK = 'https://app.slack.com/client/T1/C1';
const GMAIL = 'https://mail.google.com/mail/u/0/#inbox';
const MEET = 'https://meet.google.com/abc-defg-hij';

const DAYS: Array<[string, Day]> = [
  [
    'Slack, unread counts all day, looked at 20 min ago',
    { url: SLACK, away: 20 * MIN, changed: MIN, keeps: 'chat' },
  ],
  [
    'Slack, unread counts all day, not looked at since lunch',
    { url: SLACK, away: 3 * HOUR, changed: MIN, keeps: undefined },
  ],
  [
    'Gmail, mail every few minutes, untouched since morning',
    { url: GMAIL, away: 5 * HOUR, changed: 2 * MIN, keeps: undefined },
  ],
  ['Gmail, a reply half written 10 minutes ago', { url: GMAIL, away: 10 * MIN, keeps: 'chat' }],
  [
    'Gmail, written in for three hours, left a minute ago',
    { url: GMAIL, away: 3 * HOUR, left: MIN, keeps: 'chat' },
  ],
  ['Gmail, when Chrome gives no last-used time', { url: GMAIL, keeps: 'chat' }],
  [
    'Slack huddle, talking a minute ago',
    { url: SLACK, away: 3 * HOUR, sound: MIN, keeps: 'recent-sound' },
  ],
  [
    'Slack set to Suspend first, looked at 5 min ago',
    { url: SLACK, away: 5 * MIN, changed: MIN, first: true, keeps: undefined },
  ],
  [
    'Slack set to Suspend first, in a huddle',
    { url: SLACK, away: 5 * MIN, sound: MIN, first: true, keeps: 'recent-sound' },
  ],
  ['A silent Meet, camera off, an hour', { url: MEET, away: HOUR, keeps: 'call-site' }],
  ['A silent screen share, all afternoon', { url: MEET, away: 6 * HOUR, keeps: 'call-site' }],
  [
    'Meet set to Suspend first: a likely call still wins',
    { url: MEET, away: HOUR, first: true, keeps: 'call-site' },
  ],
  ["Yesterday's Meet tab", { url: MEET, away: 20 * HOUR, keeps: undefined }],
  [
    'Telegram, idle all day',
    { url: 'https://web.telegram.org/a/', away: 8 * HOUR, changed: MIN, keeps: undefined },
  ],
  [
    'A news page whose title ticks, read an hour ago',
    { url: 'https://news.example/', away: HOUR, changed: MIN, keeps: 'changed' },
  ],
  [
    'A news page whose title ticks, not read for three hours',
    { url: 'https://news.example/', away: 3 * HOUR, changed: MIN, keeps: undefined },
  ],
  [
    'The same read an hour ago, set to Suspend first',
    { url: 'https://news.example/', away: HOUR, changed: MIN, first: true, keeps: undefined },
  ],
  [
    'Gmail still marked as the tab in front: when it was left is not known',
    { url: GMAIL, away: 9 * HOUR, front: 2, keeps: 'chat' },
  ],
  [
    'Gmail open since before Tagged started watching a minute ago',
    { url: GMAIL, away: 9 * HOUR, watched: MIN, keeps: 'chat' },
  ],
  [
    'Gmail watched since this morning, not looked at',
    { url: GMAIL, away: 9 * HOUR, watched: 3 * HOUR, keeps: undefined },
  ],
  [
    'A PDF set to Suspend first',
    { url: 'https://x.example/a.pdf', away: HOUR, first: true, keeps: undefined },
  ],
];

describe('a realistic day', () => {
  it.each(DAYS)('%s', (_name, day) => {
    expect(verdict(day)).toBe(day.keeps);
  });
});

describe('which sites take calls', () => {
  it.each([
    MEET,
    'https://meet.google.com./abc',
    'https://app.zoom.us/wc/1',
    'https://acme.zoomgov.com/j/1',
    'https://meet.goto.com/1',
    'https://v.ringcentral.com/join/1',
    'https://app.gather.town/app/x',
    'https://riverside.fm/studio/x',
    'https://chat.google.com/room/1',
    SLACK,
    'https://discord.com/channels/1/2',
    'https://web.whatsapp.com/',
    'https://web.telegram.org/a/',
    'https://www.facebook.com/messages/t/1',
  ])('%s', (url) => {
    expect(takesCalls(url)).toBe(true);
  });

  it.each([
    'https://meet.google.com.evil.com/abc',
    'https://evil-app.slack.com.example/',
    'https://facebook.com/messagesx',
    GMAIL,
  ])('not %s', (url) => {
    expect(takesCalls(url)).toBe(false);
  });
});
