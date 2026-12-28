// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTO_TAGS_RULE_ID } from '../../../domain/sites/builtins';
import {
  DUPLICATE_ACTIONS,
  DUPLICATE_MATCH_MODES,
  isOpenIn,
  MEMORY_MODES,
  SHELF_OVERRIDES,
  type SiteRule,
  validateSiteRuleInput,
} from '../../../domain/sites/types';
import { fakePerms, fakeTransport } from '../fake-transport';
import { siteTools } from './page';
import { addressOf, bodyOf, homeFrom, partOf, ruleFor, widerRules } from './rule';
import { pageInFront, SiteScreen } from './SiteScreen';
import { useRules } from './use-rules';

afterEach(cleanup);

type Stored = SiteRule & { description: string };
const rule = (id: string, pattern: string, more: Partial<Stored> = {}): Stored => ({
  id,
  pattern,
  description: '',
  createdAt: 1,
  updatedAt: 1,
  ...more,
});
const builtin = rule(AUTO_TAGS_RULE_ID, '*.*', { autoTags: true, createdAt: 0 });
const page = (tabId: number, url: string, more = {}) => ({
  id: `tab:${tabId}`,
  key: url,
  tabId,
  url,
  title: `Page ${tabId}`,
  open: true,
  tags: [],
  lastUsed: tabId,
  ...more,
});

/** A worker that checks and keeps rules the way the real one does. */
function open({
  rules = [] as Stored[],
  pages = [page(1, 'https://github.com/acme/app', { active: true })] as unknown[],
  surface = 'full-tab' as 'full-tab' | 'popover' | 'popup',
  answers = {} as Record<string, unknown>,
  perms = fakePerms(true),
  synced = true,
} = {}) {
  let stored = [builtin, ...rules];
  let made = 0;
  const t = fakeTransport({
    'tabs.list': { open: pages, saved: [], hasMoreSaved: false },
    'sites.list': () => ({
      rules: surface === 'popover' ? stored.filter((r) => !r.private) : stored,
      localOnly: [],
      syncOk: true,
      invalid: 0,
    }),
    'sites.matchCount': { ok: true, count: 2 },
    'layouts.state': { canSplit: true },
    'tags.suggest': [],
    'sites.save': async ({ id, rule: body, description }: Record<string, never>) => {
      const old = stored.find((r) => r.id === id);
      made += 1;
      const next = {
        ...(old?.extra ? { extra: old.extra } : {}),
        ...validateSiteRuleInput(body),
        id: old?.id ?? `new${made}`,
        createdAt: old?.createdAt ?? 50 + made,
        updatedAt: 99,
      };
      const kept = { ...next, description: description ?? old?.description ?? '' };
      stored = old ? stored.map((r) => (r === old ? kept : r)) : [...stored, kept];
      return { rule: next, synced };
    },
    'sites.delete': ({ id }: { id: string }) => {
      stored = stored.filter((r) => r.id !== id);
      return { deleted: true };
    },
    ...answers,
  });
  const onOpenFull = vi.fn(async () => undefined);
  const onOpened = vi.fn();
  render(
    <SiteScreen
      transport={t.transport}
      surface={surface}
      perms={perms}
      onOpenFull={onOpenFull}
      onOpened={onOpened}
      loadPages={async () => siteTools}
    />
  );
  return { ...t, onOpenFull, onOpened, perms, stored: () => stored.filter((r) => r !== builtin) };
}
const pick = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const type = async (label: string, value: string) => {
  const field = await screen.findByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};
const valuesOf = async (label: string) =>
  [...((await screen.findByLabelText(label)) as HTMLSelectElement).options].map((o) => o.value);

describe('every value the worker accepts', () => {
  it.each([
    ['If a page is already open', DUPLICATE_ACTIONS],
    ['The same page means', DUPLICATE_MATCH_MODES],
    ['When I stop using a tab', SHELF_OVERRIDES],
    ['To save memory', MEMORY_MODES],
  ])('%s', async (label, values) => {
    open();
    expect((await valuesOf(label)).sort()).toEqual(['', ...values].sort());
  });

  it('where new pages open: a group by name, a window, and anywhere apart from not set', async () => {
    const t = open();
    expect(await valuesOf('Open new pages')).toEqual(['', 'group', 'window', 'anywhere']);
    for (const kind of ['group', 'window', 'anywhere']) {
      await pick('Open new pages', kind);
      await waitFor(() => expect(isOpenIn(t.stored()[0]?.openIn)).toBe(true));
    }
    await waitFor(() => expect(t.stored()[0]?.openIn).toBe('anywhere'));
  });
});

describe('changing rules', () => {
  it('sets each kind of rule, and taking the last one away takes the rule away', async () => {
    const t = open();
    await type('When I save a page, add', ' #work, acme , work');
    await pick('If a page is already open', 'jump');
    await pick('The same page means', 'same-path');
    await pick('When I stop using a tab', 'never');
    await pick('To save memory', 'suspend-first');
    await pick('Open new pages', 'group');
    await type('Name of the group', '@Reviews');
    await type('Its home page', 'https://github.com/pulls?q=mine');
    fireEvent.click(screen.getByLabelText('Open links beside the page I am on'));
    fireEvent.click(screen.getByLabelText('Add my work tags'));
    await type('Name of this rule', 'Code');
    await type('A note to yourself', 'For work');
    await waitFor(() => expect(t.stored()[0]?.description).toBe('For work'));
    expect(t.stored()).toHaveLength(1);
    expect(t.stored()[0]).toMatchObject({
      pattern: 'github.com',
      defaultTags: ['work', 'acme'],
      duplicates: { action: 'jump', match: 'same-path' },
      shelf: 'never',
      memory: 'suspend-first',
      openIn: 'group:Reviews',
      homeUrl: '/pulls?q=mine',
      openBeside: true,
      autoTags: false,
      name: 'Code',
    });

    cleanup();
    const one = open({ rules: [rule('a', 'github.com', { shelf: 'never' })] });
    await pick('When I stop using a tab', '');
    await waitFor(() => expect(one.stored()).toEqual([]));
  });

  it('keeps every field it does not change, also ones it does not know', async () => {
    const full = rule('a', 'github.com', {
      name: 'Code',
      defaultTags: ['x'],
      duplicates: { action: 'allow', match: 'exact' },
      openIn: 'window',
      openBeside: true,
      homeUrl: '/h',
      autoTags: false,
      private: false,
      memory: 'chrome',
      description: 'note',
      extra: { later: 1 },
    });
    const t = open({ rules: [full] });
    await pick('When I stop using a tab', 'slow');
    await waitFor(() => expect(t.stored()[0]).toEqual({ ...full, shelf: 'slow', updatedAt: 99 }));
    await pick('If a page is already open', '');
    await waitFor(() => expect(t.stored()[0]?.duplicates).toEqual({ match: 'exact' }));
  });

  it('two changes at once on a new site make one rule with both', async () => {
    const t = open();
    const tags = await screen.findByLabelText('When I save a page, add');
    fireEvent.change(tags, { target: { value: 'work' } });
    fireEvent.blur(tags);
    fireEvent.change(screen.getByLabelText('To save memory'), { target: { value: 'keep-loaded' } });
    await waitFor(() => expect(t.stored()[0]?.memory).toBe('keep-loaded'));
    expect(t.stored()).toHaveLength(1);
    expect(t.stored()[0]?.defaultTags).toEqual(['work']);
  });

  it('says so when a change could not be saved, and the next one still works', async () => {
    const t = open();
    const good = t.answers['sites.save'];
    t.answers['sites.save'] = () => {
      throw new Error('no');
    };
    await pick('To save memory', 'chrome');
    expect(await screen.findByText(/could not be saved/)).toBeTruthy();
    t.answers['sites.save'] = good;
    await pick('To save memory', 'keep-loaded');
    await waitFor(() => expect(t.stored()[0]?.memory).toBe('keep-loaded'));
  });

  it('says when Chrome could not sync a rule', async () => {
    open({ synced: false });
    await pick('To save memory', 'chrome');
    expect(await screen.findByText(/this device only/)).toBeTruthy();
  });

  it('a home page on another site is not taken, and the text stays to be mended', async () => {
    const t = open();
    await type('Its home page', 'https://evil.com/x');
    const field = screen.getByLabelText('Its home page') as HTMLInputElement;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.value).toBe('https://evil.com/x');
    expect(t.argsOf('sites.save')).toEqual([]);
  });

  it('a rule that went and came back is changed, not made twice', async () => {
    const t = open({ rules: [rule('a', 'docs.test', { shelf: 'fast' })] });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the rule for docs.test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove these rules' }));
    await waitFor(() => expect(t.stored()).toEqual([]));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(t.stored()).toHaveLength(1));
    await pick('To save memory', 'chrome');
    await waitFor(() => expect(t.stored()[0]?.memory).toBe('chrome'));
    await pick('When I stop using a tab', 'never');
    await waitFor(() => expect(t.stored()[0]?.shelf).toBe('never'));
    expect(t.stored()).toHaveLength(1);
  });

  it.each([
    'Remove these rules',
    'Delete the rule for github.com',
  ])('a double click on “%s” deletes one of two rules for one address', async (name) => {
    const t = open({
      rules: [rule('a', 'github.com'), rule('b', 'github.com', { private: true })],
    });
    fireEvent.click((await screen.findAllByRole('button', { name }))[0] as Element, { detail: 1 });
    await waitFor(() => expect(t.stored().map((r) => r.id)).toEqual(['b']));
    const next = screen.getAllByRole('button', { name })[0] as Element;
    fireEvent.click(next, { detail: 2 });
    expect(fireEvent.keyDown(next, { key: 'Enter', repeat: true })).toBe(false);
    await new Promise((done) => setTimeout(done, 20));
    expect(t.stored().map((r) => r.id)).toEqual(['b']);
    fireEvent.click(next, { detail: 1 });
    await waitFor(() => expect(t.stored()).toEqual([]));
  });

  describe('two rules for one address, as two computers can make', () => {
    const twins = () => [
      rule('a', 'github.com', { shelf: 'fast' }),
      rule('b', 'github.com', { shelf: 'never', private: true }),
    ];
    const hook = () => {
      let stored = twins();
      const t = fakeTransport({
        'sites.list': () => ({ rules: stored, localOnly: [], syncOk: true, invalid: 0 }),
        'sites.save': ({ id, rule: body }: Record<string, never>) => {
          const next = { ...rule(id ?? 'new', 'github.com'), ...(body as object) };
          stored = id ? stored.map((r) => (r.id === id ? next : r)) : [...stored, next];
          return { rule: next, synced: true };
        },
        'sites.delete': ({ id }: { id: string }) => {
          const deleted = stored.some((r) => r.id === id);
          stored = stored.filter((r) => r.id !== id);
          return { deleted };
        },
      });
      const { result } = renderHook(() => useRules(t.transport));
      const undo = async () => {
        const said = result.current.bar.said;
        await act(async () => void (await said?.undo?.()));
      };
      return { result, undo, stored: () => stored };
    };

    it('undo of a delete makes the rule again and leaves the other alone', async () => {
      const { result, undo, stored } = hook();
      await waitFor(() => expect(result.current.value).toBeDefined());
      act(() => result.current.remove(twins()[0] as Stored));
      await waitFor(() => expect(result.current.bar.said?.undo).toBeDefined());
      await undo();
      expect(stored()).toHaveLength(2);
      expect(stored()[0]).toMatchObject({ id: 'b', shelf: 'never', private: true });
      expect(stored()[1]).toMatchObject({ shelf: 'fast' });
    });

    it('deleting one twice leaves the other', async () => {
      const { result, stored } = hook();
      await waitFor(() => expect(result.current.value).toBeDefined());
      act(() => {
        result.current.remove(twins()[0] as Stored);
        result.current.remove(twins()[0] as Stored);
      });
      await waitFor(() => expect(stored()).toHaveLength(1));
      await act(async () => new Promise((done) => setTimeout(done, 20)));
      expect(stored().map((r) => r.id)).toEqual(['b']);
      expect(result.current.bar.said?.text).toBe('Deleted the rule for github.com.');
      expect(result.current.bar.said?.undo).toBeDefined();
    });

    it('undo of a change does not touch the other when its own rule was deleted', async () => {
      const { result, stored } = hook();
      await waitFor(() => expect(result.current.value).toBeDefined());
      act(() => result.current.change({ key: 'github.com', id: 'a' }, { shelf: 'slow' }));
      await waitFor(() => expect(result.current.bar.said?.undo).toBeDefined());
      const said = result.current.bar.said;
      act(() => result.current.remove(twins()[0] as Stored));
      await waitFor(() => expect(stored()).toHaveLength(1));
      let answer: unknown;
      await act(async () => {
        answer = await said?.undo?.();
      });
      expect(answer).toMatch(/deleted since/);
      expect(stored()).toEqual([twins()[1]]);
    });
  });

  it('undo says so when the rule it changed was deleted since', async () => {
    const t = open({ rules: [rule('a', 'github.com')] });
    await type('Name of this rule', 'Code');
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await t.transport.send('sites.delete', { id: 'a' });
    fireEvent.focus(window);
    await screen.findByText('0');
    fireEvent.click(undo);
    await screen.findByText(/deleted since/);
    expect(t.stored()).toEqual([]);
  });

  it('undo puts back what a change replaced, and a deleted rule whole', async () => {
    const kept = rule('a', 'github.com', { memory: 'chrome', shelf: 'fast', description: 'n' });
    const t = open({ rules: [kept] });
    await pick('To save memory', 'keep-loaded');
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(t.stored()[0]?.memory).toBe('chrome'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove these rules' }));
    await waitFor(() => expect(t.stored()).toEqual([]));
    await screen.findByText(/Deleted the rule/);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(t.stored()[0]).toMatchObject({ memory: 'chrome', shelf: 'fast', description: 'n' })
    );
  });
});

describe('where a rule comes from', () => {
  const wide = rule('w', '*.com', { shelf: 'never', openBeside: true, defaultTags: ['web'] });
  it('names the wider rule it follows, and a more exact rule can cancel it', async () => {
    const t = open({ rules: [wide] });
    expect(await screen.findByText('Follow *.com: Never close it')).toBeTruthy();
    expect(screen.getByPlaceholderText('web (from *.com)')).toBeTruthy();
    await pick('When I stop using a tab', 'default');
    const beside = screen.getByLabelText('Open links beside the page I am on') as HTMLInputElement;
    expect(beside.checked).toBe(true);
    fireEvent.click(beside);
    const own = () => t.stored().find((r) => r.pattern === 'github.com');
    await waitFor(() => expect(own()).toMatchObject({ shelf: 'default', openBeside: false }));
    fireEvent.click(beside);
    await waitFor(() => expect(own()?.openBeside).toBeUndefined());
  });

  it('a rule for one part of the site is its own rule', async () => {
    const t = open({ rules: [rule('a', 'github.com', { memory: 'keep-loaded' })] });
    fireEvent.click(await screen.findByRole('button', { name: 'only github.com/acme' }));
    expect(screen.getByText('Follow github.com: Always keep it loaded')).toBeTruthy();
    await pick('To save memory', 'chrome');
    await waitFor(() => expect(t.stored().map((r) => r.pattern)).toContain('github.com/acme'));
    expect(t.stored()[0]?.memory).toBe('keep-loaded');
  });
});

describe('all your rules', () => {
  const kinds = [
    rule('1', '*.example.com', { memory: 'keep-loaded' }),
    rule('2', 'site.com/docs/deep/*/edit', { shelf: 'fast' }),
    rule('3', '*.*', { name: 'Everything', openIn: 'window' }),
    rule('4', 'nobody.test', { private: true }),
    rule('5', 'localhost:3000', { homeUrl: '/dashboard' }),
    rule('6', 'xn--mnchen-3ya.de', { defaultTags: ['city'] }),
  ];
  it('with no website known, offers a new rule and no editor for nothing', async () => {
    open({ pages: [] });
    expect(await screen.findByLabelText('Address for a new rule')).toBeTruthy();
    expect(screen.queryByLabelText('When I stop using a tab')).toBeNull();
    expect(screen.queryByText(/Cookies stay/)).toBeNull();
  });
  it('with no tab open, reaches, edits and deletes one rule of each kind', async () => {
    const t = open({ rules: kinds, pages: [] });
    const list = await screen.findByRole('region', { name: 'All your rules' });
    for (const { id, pattern } of kinds) {
      const buttons = within(list).getAllByRole('button', { name: `Edit the rule for ${pattern}` });
      fireEvent.click(buttons[0] as HTMLElement);
      await pick('The same page means', 'exact');
      await waitFor(() =>
        expect(t.stored().find((r) => r.id === id)?.duplicates).toEqual({ match: 'exact' })
      );
      fireEvent.click(within(list).getByRole('button', { name: `Delete the rule for ${pattern}` }));
      await waitFor(() => expect(t.stored().some((r) => r.id === id)).toBe(false));
    }
  });

  it('the built-in rule can be edited and never deleted', async () => {
    const t = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the rule for *.*' }));
    expect(screen.queryByRole('button', { name: /Delete the rule/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove these rules' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Add my work tags'));
    await waitFor(() => expect(t.argsOf('sites.save')).toHaveLength(1));
    expect(t.argsOf('sites.save')[0]).toMatchObject({ id: AUTO_TAGS_RULE_ID });
    expect(t.argsOf('sites.delete')).toEqual([]);
  });

  it('a new address opens its rules, and one that cannot be used is explained', async () => {
    const t = open();
    const box = await screen.findByLabelText('Address for a new rule');
    fireEvent.change(box, { target: { value: 'has space.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(screen.getByText(/Type an address/)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'https://München.de/' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    await pick('To save memory', 'chrome');
    await waitFor(() => expect(t.stored()[0]?.pattern).toBe('xn--mnchen-3ya.de'));
  });
});

describe('private sites', () => {
  it('can be made private in the full page', async () => {
    const t = open();
    fireEvent.click(await screen.findByLabelText('Private'));
    await waitFor(() => expect(t.stored()[0]?.private).toBe(true));
  });

  it('the dialog names none, and never sends anything about privacy', async () => {
    const t = open({
      surface: 'popover',
      rules: [
        rule('s', 'secret.test', { private: true }),
        rule('g', 'github.com', { private: false }),
      ],
    });
    expect(await screen.findByText(/Private sites are not named here/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('secret.test');
    expect(screen.queryByLabelText('Private')).toBeNull();
    expect((screen.getByLabelText('To save memory') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Delete the rule for github/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See them in the full page' }));
    expect(t.onOpenFull).toHaveBeenCalledWith('private-sites');
  });
});

describe('clearing a site', () => {
  const pages = [page(1, 'http://localhost:3000/x', { active: true })];
  it('asks twice, names the exact address, and asks Chrome inside the click', async () => {
    const t = open({ pages, answers: { 'sites.clearData': { status: 'cleared' } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear this site’s data' }));
    expect(t.perms.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear http://localhost:3000' }));
    expect(t.perms.request).toHaveBeenCalledWith({ permissions: ['browsingData'] });
    expect(await screen.findByText(/Its cookies are still there/)).toBeTruthy();
    expect(t.argsOf('sites.clearData')).toEqual([
      { origin: 'http://localhost:3000', confirm: true },
    ]);
  });

  it('clears nothing when Chrome is told no, and is only offered in the full page', async () => {
    const t = open({ pages, perms: fakePerms(false, false) });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear this site’s data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear http://localhost:3000' }));
    expect(await screen.findByText(/Nothing was cleared/)).toBeTruthy();
    expect(t.argsOf('sites.clearData')).toEqual([]);
    cleanup();
    const popup = open({ pages, surface: 'popup' });
    fireEvent.click(await screen.findByRole('button', { name: /in the full page/ }));
    expect(popup.onOpenFull).toHaveBeenCalledWith('stored-data');
  });
});

describe('pages of the site', () => {
  it('lists that exact address only and goes to one', async () => {
    const t = open({
      pages: [
        page(1, 'http://localhost:3000/a', { active: true }),
        page(2, 'http://localhost:4000/b'),
        page(3, 'chrome://settings/'),
      ],
      answers: {
        'results.open': { tabId: 1, url: '', kind: 'tab' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Pages 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go to it: Page 1' }));
    await waitFor(() => expect(t.onOpened).toHaveBeenCalled());
    expect(t.argsOf('results.open')).toEqual([{ target: { kind: 'tab', tabId: 1 } }]);
    fireEvent.change(screen.getByLabelText('Website'), { target: { value: 'localhost:4000' } });
    expect(screen.getByRole('button', { name: 'Go to it: Page 2' })).toBeTruthy();
  });
});

describe('addresses', () => {
  it('offers a part of a site only when a rule can be made for it', () => {
    expect(partOf('github.com', 'https://github.com/Acme/x')).toBe('github.com/Acme');
    expect(partOf('localhost:3000', 'http://localhost:3000/a?b=c')).toBe('localhost:3000/a');
    for (const url of ['https://medium.com/@me/x', 'https://medium.com/', 'nonsense', undefined])
      expect(partOf('medium.com', url)).toBe('');
    expect(partOf('a.com', 'https://a.com/*/x')).toBe('');
    expect(partOf('a.com', 'https://b.com/x')).toBe('');
  });

  it('reads a home page from a path or a link of the same site', () => {
    expect(homeFrom('/inbox', 'a.com')).toBe('/inbox');
    expect(homeFrom('https://a.com/x#y', 'a.com/x')).toBe('/x#y');
    expect(homeFrom('localhost:3000/d', 'localhost:3000')).toBe('/d');
    for (const bad of ['//evil.com', 'https://b.com/', 'inbox stuff', 'javascript:alert(1)'])
      expect(homeFrom(bad, 'a.com')).toBeUndefined();
  });

  it('finds a rule however its address was written, and the most exact wider one first', () => {
    const rules = [rule('a', 'https://A.com/'), rule('b', '*.com'), rule('c', 'a.com/x')];
    expect(ruleFor(rules, { key: 'a.com' })?.id).toBe('a');
    expect(widerRules(rules, { key: 'a.com/x/y' }).map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(widerRules(rules, { key: '*.a.com' })).toEqual([]);
    expect(addressOf('a.com/x y')).toBe('');
  });

  it('never sends what only the worker keeps', () => {
    const r = rule('a', 'a.com', { name: 'x', extra: { z: 1 }, description: 'd' });
    expect(bodyOf('a.com', r, { name: undefined, shelf: 'fast' })).toEqual({
      pattern: 'a.com',
      shelf: 'fast',
    });
  });

  it('the page in front is the active one, never one of Chrome’s own', () => {
    const list = [
      page(9, 'https://b.com/'),
      page(1, 'https://a.com/', { active: true }),
      page(10, 'chrome://x', { active: true }),
    ];
    expect(pageInFront(list as never)?.url).toBe('https://a.com/');
    expect(pageInFront([])).toBeUndefined();
  });
});
