import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Env, makeEnv } from '../../test-support/env';
import { goHome, homeTarget } from './home';
import { isHomePath, validateSiteRuleInput } from './types';

let e: Env;
beforeEach(async () => {
  e = makeEnv();
  await e.sites.ready();
  await e.sites.create({ pattern: 'mail.test', homeUrl: '/inbox' });
});
afterEach(() => e.close());

const pinned = (url: string, pin = true) => e.api.fake.addTab({ url, pinned: pin });

describe('Back to home', () => {
  it('takes a pinned tab home on its own origin', async () => {
    const tab = pinned('https://mail.test/thread/9?x=1');
    expect(await goHome(e.api, tab.id, e.sites.rules())).toBe(true);
    const after = await e.api.tabs.get(tab.id);
    expect(after.pendingUrl ?? after.url).toBe('https://mail.test/inbox');
  });

  it('keeps the subdomain the tab is on', () => {
    expect(homeTarget(pinned('https://a.mail.test/x'), e.sites.rules())).toBe(
      'https://a.mail.test/inbox'
    );
  });

  it.each([
    ['not pinned', 'https://mail.test/x', false],
    ['already home', 'https://mail.test/inbox', true],
    ['another site', 'https://other.test/x', true],
    ['not a web page', 'chrome://settings/', true],
  ])('does nothing when %s', (_name, url, pin) => {
    expect(homeTarget(pinned(url, pin), e.sites.rules())).toBeUndefined();
  });

  it.each([
    '//evil.test/a',
    'https://evil.test/',
    'inbox',
    '/a\\b',
    '/\\evil.test',
    '/a b',
    '',
  ])('refuses %j as a home path', (path) => {
    expect(isHomePath(path)).toBe(false);
    expect(() => validateSiteRuleInput({ pattern: 'mail.test', homeUrl: path })).toThrow();
  });

  it('a stored rule that could leave the site is ignored', () => {
    const tab = pinned('https://mail.test/x');
    const rules = [
      { id: 'r', pattern: 'mail.test', homeUrl: '//evil.test/a', createdAt: 0, updatedAt: 0 },
    ];
    expect(homeTarget(tab, rules)).toBeUndefined();
  });
});
