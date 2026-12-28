// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePerms, fakeTransport } from '../fake-transport';
import { SaidBar } from '../Screen';
import { useRun } from '../use-rpc';
import { siteTools } from './page';
import { SiteScreen } from './SiteScreen';

const SITE = 'http://localhost:3000';
const SECRET = 'PLANTED-SECRET-9f3';
const HOST = { origins: ['http://localhost/*'] };
const items = [
  { type: 'local', key: 'debug', value: 'true' },
  { type: 'local', key: '__proto__', value: '{"a":' },
  { type: 'session', key: 'step', value: SECRET },
  { type: 'cookie', key: 'sid', value: SECRET, httpOnly: true, path: '/', domain: 'localhost' },
  { type: 'cookie', key: 'sid', value: 'deep', path: '/app', domain: 'localhost' },
];
const ok = { status: 'ok', tabId: 7, title: 'Acme', pages: 1, cookies: true, items };
const copied = vi.fn(async (_: string) => undefined);

beforeEach(() => {
  copied.mockClear();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: copied },
  });
});
afterEach(cleanup);

function open(answers: Record<string, unknown> = {}, perms = fakePerms(true)) {
  const t = fakeTransport({
    'stored.list': ok,
    'stored.change': { done: true, step: 'h1' },
    'stored.clear': { cleared: 3 },
    'history.undo': { ok: true, status: 'undone', notes: [] },
    ...answers,
  });
  const onSaveAsUser = vi.fn();
  function Host() {
    const bar = useRun();
    return (
      <>
        <siteTools.Stored
          transport={t.transport}
          perms={perms}
          origin={SITE}
          bar={bar}
          onSaveAsUser={onSaveAsUser}
        />
        <SaidBar state={bar} />
      </>
    );
  }
  render(<Host />);
  return { ...t, perms, onSaveAsUser };
}
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('the list', () => {
  it('hides every value until it is asked for, one at a time, and marks HttpOnly', async () => {
    open();
    await screen.findByRole('table');
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain('deep');
    expect(screen.getByText('HttpOnly')).toBeTruthy();
    expect(screen.getByText('only for /app')).toBeTruthy();
    expect(screen.getByText('Broken JSON')).toBeTruthy();
    await press('Show the value of sid, HttpOnly');
    expect(screen.getAllByText(SECRET)).toHaveLength(1);
    expect(document.body.innerHTML).not.toContain('deep');
    await press('Hide the value of sid, HttpOnly');
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('puts shown values away when nobody is looking', async () => {
    open();
    await press('Show the value of step');
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(document.body.innerHTML).not.toContain(SECRET));
    state.mockRestore();
  });

  it('finds by key and by value, without showing the value', async () => {
    open();
    await screen.findByRole('table');
    fill('Find a key or value', 'DEB');
    expect(rows()).toHaveLength(1);
    fill('Find a key or value', 'planted');
    expect(rows()).toHaveLength(2);
    expect(rows()[0]?.textContent).not.toContain(SECRET);
    fill('Find a key or value', 'nothing like it');
    expect(screen.getByText('Nothing here.')).toBeTruthy();
  });

  it('shows the start of a value of 1 MB, and copies all of it', async () => {
    const big = 'x'.repeat(1_200_000);
    open({ 'stored.list': { ...ok, items: [{ type: 'local', key: 'big', value: big }] } });
    await press('Show the value of big');
    expect(screen.getByRole('table').textContent?.length).toBeLessThan(3_000);
    expect(screen.getByText(/1.2 million characters/)).toBeTruthy();
    await press('Copy: big');
    await screen.findByText('Copied the value.');
    expect(copied.mock.calls[0]?.[0].length).toBe(1_200_000);
  });

  it('says whose sessionStorage it is when several pages are open', async () => {
    open({ 'stored.list': { ...ok, pages: 2 } });
    expect(await screen.findByText(/the one of “Acme”/)).toBeTruthy();
  });
});

describe('access', () => {
  it('asks inside the click, for that one site and cookies, and reads after it', async () => {
    let given = false;
    const perms = fakePerms(false);
    perms.request.mockImplementation(async () => {
      given = true;
      return true;
    });
    const t = open({ 'stored.list': () => (given ? ok : { status: 'access' }) }, perms);
    await press('Allow access to localhost:3000');
    expect(perms.request).toHaveBeenCalledWith({ ...HOST, permissions: ['cookies'] });
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(t.argsOf('stored.list')).toHaveLength(2);
  });

  it('taken away while it is open: the values are gone', async () => {
    let status: unknown = ok;
    let tell = () => {};
    const perms = {
      ...fakePerms(true),
      onChange: vi.fn((listener: () => void) => {
        tell = listener;
        return () => undefined;
      }),
    };
    open({ 'stored.list': () => status }, perms as never);
    await press('Show the value of step');
    status = { status: 'access' };
    tell();
    expect(await screen.findByRole('button', { name: /Allow access/ })).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('without cookies it lists the rest and offers no cookie to add', async () => {
    const t = open({ 'stored.list': { ...ok, cookies: false, items: items.slice(0, 3) } });
    await press('Allow cookies');
    expect(t.perms.request).toHaveBeenCalledWith({ ...HOST, permissions: ['cookies'] });
    await press('Add item');
    expect(screen.queryByRole('option', { name: 'Cookie' })).toBeNull();
  });

  it.each([
    ['none', /Open a page of localhost:3000 first/],
    ['asleep', /is suspended/],
    ['private', /is private/],
    ['silent', /did not answer/],
  ])('%s: says what to do, and asks Chrome for nothing', async (status, text) => {
    const t = open({ 'stored.list': { status, tabId: 1 } });
    expect(await screen.findByText(text)).toBeTruthy();
    expect(t.perms.request).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('changing', () => {
  it('turns on and off, only for true and false', async () => {
    const t = open();
    await press('Turn off: debug');
    expect(await screen.findByText('debug is now false.')).toBeTruthy();
    expect(t.argsOf('stored.change')).toEqual([
      {
        origin: SITE,
        tabId: 7,
        from: { type: 'local', key: 'debug' },
        to: { type: 'local', key: 'debug', value: 'false' },
      },
    ]);
    expect(screen.queryAllByRole('button', { name: /^Turn/ })).toHaveLength(1);
  });

  it('deletes exactly the one pressed, and Undo takes back that step', async () => {
    const t = open();
    await press('Delete: sid, only for /app');
    await press('Undo');
    await screen.findByText('Undone.');
    expect(t.argsOf('stored.change')).toEqual([
      {
        origin: SITE,
        tabId: 7,
        from: { type: 'cookie', key: 'sid', path: '/app', domain: 'localhost' },
      },
    ]);
    expect(t.argsOf('history.undo')).toEqual([{ id: 'h1' }]);
  });

  it('the page went away while editing: says so and keeps what was typed', async () => {
    const problem = 'Open a page of localhost:3000 first. Nothing was changed.';
    let gone = false;
    open({
      'stored.list': () => (gone ? { status: 'none' } : ok),
      'stored.change': () => {
        gone = true;
        return { done: false, problem };
      },
    });
    await press('Edit: step');
    fill('Value', 'typed by hand');
    await press('Save changes');
    expect((await screen.findByRole('alert')).textContent).toBe(problem);
    expect((screen.getByLabelText('Value') as HTMLTextAreaElement).value).toBe('typed by hand');
  });

  it('keeps an odd key as it is, trims a typed one, and warns about broken JSON', async () => {
    const odd = { type: 'local', key: ' odd ', value: 'a\r\nb' };
    const t = open({ 'stored.list': { ...ok, items: [odd] } });
    fireEvent.click((await screen.findAllByRole('button', { name: /^Edit/ }))[0] as HTMLElement);
    fill('Value', '{"a\nb');
    expect(screen.getByText(/looks like JSON/)).toBeTruthy();
    await press('Save changes');
    await screen.findByRole('table');
    await press('Add item');
    fill('Key', ' new ');
    await press('Add item');
    await waitFor(() => expect(t.argsOf('stored.change')).toHaveLength(2));
    expect(t.argsOf('stored.change')).toEqual([
      expect.objectContaining({ to: { type: 'local', key: ' odd ', value: '{"a\r\nb' } }),
      { origin: SITE, tabId: 7, to: { type: 'local', key: 'new', value: '' } },
    ]);
  });

  it('Clear all asks first, says cookies stay, and offers no Undo', async () => {
    const t = open();
    await press('Clear all');
    expect(screen.getByText(/Cookies stay, .* It cannot be undone/)).toBeTruthy();
    expect(t.argsOf('stored.clear')).toEqual([]);
    await press('Clear it');
    expect(t.perms.request).toHaveBeenCalledWith({ permissions: ['browsingData'] });
    expect(
      await screen.findByText(/Cleared 3 stored items .* Its cookies stay. This cannot be undone/)
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('clears nothing when Chrome is told no', async () => {
    const t = open({}, fakePerms(true, false));
    await press('Clear all');
    await press('Clear it');
    expect(await screen.findByText(/Nothing was cleared/)).toBeTruthy();
    expect(t.argsOf('stored.clear')).toEqual([]);
  });
});

it.each(['popover', 'popup'] as const)('the %s only leads to the full page', async (surface) => {
  const t = fakeTransport({
    'tabs.list': {
      open: [
        {
          id: 'tab:1',
          key: `${SITE}/`,
          tabId: 1,
          url: `${SITE}/`,
          title: 'x',
          open: true,
          tags: [],
          lastUsed: 1,
        },
      ],
      saved: [],
    },
    'sites.list': { rules: [], localOnly: [], syncOk: true, invalid: 0 },
  });
  const onOpenFull = vi.fn(async () => undefined);
  render(
    <SiteScreen
      transport={t.transport}
      surface={surface}
      perms={fakePerms(true)}
      onOpenFull={onOpenFull}
      onOpened={() => undefined}
      start="stored"
      loadPages={async () => siteTools}
    />
  );
  await press('Open the full page');
  expect(onOpenFull).toHaveBeenCalledWith('stored-data');
  expect(t.argsOf('stored.list')).toEqual([]);
});
