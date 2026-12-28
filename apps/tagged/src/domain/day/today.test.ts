import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { updateDeveloperSettings } from '../settings';
import { tagPage } from '../tags';
import { NOTHING_TODAY, pagesToday, todayText } from './today';

const NOW = new Date(2026, 11, 24, 15).getTime();
const HOUR = 3_600_000;
let e: Env;
let secret: string[];
let now: number;
beforeEach(() => {
  e = makeEnv();
  secret = [];
  now = NOW;
});
afterEach(() => e.close());

const deps = () => ({
  api: e.api,
  db: e.db,
  mru: { activations: async () => new Map<number, number>() },
  now: () => now,
  isPrivate: (url: string) => secret.some((s) => url.includes(s)),
});
function open(url: string, title: string, at = NOW - HOUR) {
  const tab = e.api.fake.addTab({ url, title, active: false });
  e.api.fake.setLastAccessed(tab.id, at);
  return tab;
}
const opened = (url: string, ...at: number[]) =>
  e.db.openings.put({ key: url, url, entries: at.map((t) => ({ at: t })) });
const titles = async () => (await pagesToday(deps())).map((p) => p.title);
const text = async (links = false) => todayText(await pagesToday(deps()), { links });

describe('what I did today', () => {
  it('sorts by kind, the last used first, with links when asked', async () => {
    open('https://docs.example/a', 'Reading about logins', NOW - 3 * HOUR);
    open('https://github.com/acme/tags/issues/471', 'Login loops', NOW - HOUR);
    open('https://github.com/acme/tags/pull/482', 'Fix login', NOW - 2 * HOUR);
    open('https://docs.example/adr/7', 'Sessions', NOW - 2 * HOUR);
    open('https://docs.example/b', 'Newer', NOW - 60_000);
    open('http://localhost:3000/', 'Acme, local');
    expect(await text()).toBe(
      [
        'Pull requests\n- Fix login',
        'Issues and tickets\n- Login loops',
        'Decisions\n- Sessions',
        'Sites and dashboards\n- Acme, local',
        'Read\n- Newer\n- Reading about logins',
      ].join('\n\n')
    );
    expect(await text(true)).toContain('- Fix login (https://github.com/acme/tags/pull/482)');
  });

  it('leaves out mail, private sites and private windows', async () => {
    secret = ['bank.example'];
    for (const url of [
      'https://mail.google.com/mail/u/0/',
      'https://webmail.acme.example/inbox',
      'https://outlook.office.com/mail/',
      'https://app.hey.com/imbox',
      'https://bank.example/account',
    ]) {
      open(url, `Secret ${url}`);
      await opened(url, NOW - HOUR);
    }
    e.api.fake.setIncognito(open('https://docs.example/x', 'In a private window').id, true);
    await opened('https://bank.example/closed', NOW - HOUR);
    // Mail about, and a site that only sounds like it.
    open('https://mailchimp.com/pricing', 'Pricing');
    expect(await titles()).toEqual(['Pricing']);
  });

  it('counts a closed page by its opening, and an open one by its tab', async () => {
    await opened('https://docs.example/closed', NOW - 30 * HOUR, NOW - HOUR);
    await tagPage(e.db, { url: 'https://docs.example/closed', title: 'Closed since' }, ['x'], {
      now: () => NOW,
    });
    await opened('https://docs.example/never-named', NOW - 2 * HOUR);
    // Opened today in the background, and not looked at since yesterday.
    open('https://docs.example/unseen', 'Not looked at', NOW - 30 * HOUR);
    await opened('https://docs.example/unseen', NOW - HOUR);
    await opened('https://docs.example/old', NOW - 30 * HOUR);
    expect(await titles()).toEqual(['Closed since', 'docs.example/never-named']);
  });

  it('after midnight it is still about the evening, until four', async () => {
    open('https://docs.example/a', 'In the evening', new Date(2026, 11, 24, 22).getTime());
    now = new Date(2026, 11, 25, 1).getTime();
    expect(await titles()).toEqual(['In the evening']);
    now = new Date(2026, 11, 25, 8).getTime();
    expect(await text()).toBe(NOTHING_TODAY);
  });

  it('lists a pull request once, whatever part of it was open', async () => {
    open('https://github.com/acme/tags/pull/482', 'Fix login', NOW - 2 * HOUR);
    open('https://github.com/acme/tags/pull/482/files', 'Fix login, files', NOW - HOUR);
    expect(await titles()).toEqual(['Fix login, files']);
    // With the developer options off, a pull request is a page like any other.
    await updateDeveloperSettings(e.api, { enabled: false });
    expect((await pagesToday(deps())).map((p) => p.kind)).toEqual(['Read', 'Read']);
  });

  it('keeps a title on one line, and no sign-in in a link', async () => {
    open('https://me:hunter2@docs.example/a', 'Two\n- lines');
    expect(await text(true)).toBe('Read\n- Two - lines (https://docs.example/a)');
  });
});
