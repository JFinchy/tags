// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakePerms, fakeTransport } from '../fake-transport';
import { SaidBar } from '../Screen';
import { useRun } from '../use-rpc';
import { siteTools } from './page';

afterEach(cleanup);
const LOCAL = 'http://localhost:3000';
const admin = {
  id: 'u1',
  name: 'Admin',
  pattern: 'http://localhost/*',
  port: 3000,
  about: 'Runs it',
  localStorage: ['token'],
  cookies: [
    {
      name: 'sid',
      secure: true,
      httpOnly: false,
      sameSite: 'strict',
      path: '/a',
      expiresInDays: 7,
    },
  ],
};
const other = {
  id: 'u2',
  name: 'Shopper',
  pattern: 'https://shop.test/*',
  localStorage: [],
  cookies: [],
};

function open({
  users = [admin, other] as unknown[],
  full = true,
  perms = fakePerms(true),
  answers = {} as Record<string, unknown>,
  fromStored = false,
} = {}) {
  const t = fakeTransport({
    'users.list': { users },
    'users.use': { used: true, summary: 'You are now “Admin” on localhost:3000.' },
    'users.readNow': { localStorage: { token: 'abc' }, cookies: [], left: ['huge'] },
    'paths.list': { site: 'localhost:3000', addresses: [], paths: [], users: [] },
    'dev.profiles.save': { profile: admin },
    'dev.profiles.delete': { deleted: true },
    'dev.profiles.reveal': ({ key }: { key: string }) => ({ value: `value of ${key}` }),
    ...answers,
  });
  const onOpened = vi.fn();
  const onOpenFull = vi.fn(async () => undefined);
  function Host() {
    const bar = useRun();
    return (
      <>
        <siteTools.Users
          transport={t.transport}
          perms={perms}
          host="localhost:3000"
          origin={LOCAL}
          full={full}
          fromStored={fromStored}
          bar={bar}
          onOpenFull={onOpenFull}
          onOpened={onOpened}
        />
        <SaidBar state={bar} />
      </>
    );
  }
  render(<Host />);
  return { ...t, perms, onOpened, onOpenFull };
}
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the list', () => {
  it('shows this site’s, keeps the others apart, and uses one', async () => {
    const t = open();
    const card = await screen.findByRole('region', { name: 'Admin' });
    expect(within(card).getByText('localhost:3000')).toBeTruthy();
    expect(screen.getByText('1 test user of other sites')).toBeTruthy();
    await press('Use Admin now');
    expect(await screen.findByText(/You are now “Admin”/)).toBeTruthy();
    expect(t.argsOf('users.use')).toEqual([{ id: 'u1' }]);
    expect(t.onOpened).toHaveBeenCalled();
  });

  it('counts the site’s other addresses as the site', async () => {
    open({
      answers: {
        'paths.list': {
          site: 'localhost:3000',
          addresses: [{ id: 'a', label: 'Shop', origin: 'https://shop.test' }],
          paths: [],
          users: [],
        },
      },
    });
    await waitFor(() => expect(screen.queryByText(/of other sites/)).toBeNull());
    expect(screen.getByRole('region', { name: 'Shopper' })).toBeTruthy();
  });

  it('values are read when asked for, and put away when the page is hidden', async () => {
    const t = open();
    await screen.findByRole('region', { name: 'Admin' });
    expect(t.argsOf('dev.profiles.reveal')).toEqual([]);
    await press('Show values');
    expect(await screen.findByText('token = value of token')).toBeTruthy();
    expect(screen.getByText('sid = value of sid')).toBeTruthy();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(screen.queryByText(/value of/)).toBeNull());
    state.mockRestore();
  });

  it('the popup shows no values and reads no page', async () => {
    const t = open({ full: false });
    await screen.findByRole('region', { name: 'Admin' });
    expect(screen.queryByText('Show values')).toBeNull();
    await press(/in the full page/);
    expect(t.onOpenFull).toHaveBeenCalledWith('test-users');
  });

  it('without access it offers to allow it, for that address only', async () => {
    const t = open({ perms: fakePerms(false) });
    await press('Allow access for Admin');
    expect(t.perms.request).toHaveBeenCalledWith({
      origins: ['http://localhost/*'],
      permissions: ['cookies'],
    });
    expect(await screen.findByText('Admin can be used now.')).toBeTruthy();
  });

  it('deleting gives the website back and can be undone, by its own step', async () => {
    const step = (id: string, label: string, status = 'done') => ({
      id,
      kind: 'dev.profile',
      label,
      status,
    });
    let gone = false;
    const t = open({
      answers: {
        'users.list': () => ({ users: gone ? [admin] : [admin, other] }),
        'dev.profiles.delete': () => {
          gone = true;
          return { deleted: true };
        },
        'history.list': {
          entries: [
            step('h2', 'Updated test user "Admin"'),
            step('h1', 'Deleted test user "Shopper"'),
          ],
        },
        'history.undo': { ok: true },
      },
    });
    await press('Delete Shopper');
    await press('Undo');
    expect(await screen.findByText('Undone.')).toBeTruthy();
    expect(t.perms.remove).toHaveBeenCalledWith({ origins: ['https://shop.test/*'] });
    expect(t.argsOf('history.undo')).toEqual([{ id: 'h1' }]);
  });
});

describe('the form', () => {
  it.each([
    ['another key', () => fill('Key 1', 'jwt')],
    ['another type', () => fill('Type 1', 'cookie')],
  ])('a stored value under %s has to be typed again, not saved empty', async (_name, change) => {
    const t = open();
    await press('Edit Admin');
    change();
    await press('Save changes');
    expect((await screen.findByRole('alert')).textContent).toMatch(/type the value of/);
    expect(t.argsOf('dev.profiles.save')).toEqual([]);
    fill('Value 1', 'abc');
    await press('Save changes');
    await waitFor(() => expect(t.argsOf('dev.profiles.save')).toHaveLength(1));
  });

  it('saving without a change sends back every setting, and no value', async () => {
    const t = open();
    await press('Edit Admin');
    await press('Save changes');
    await screen.findByText('Saved “Admin”.');
    const { value: _, ...cookie } = { ...admin.cookies[0], value: undefined };
    expect(t.argsOf('dev.profiles.save')).toEqual([
      {
        id: 'u1',
        name: 'Admin',
        about: 'Runs it',
        auto: false,
        pattern: 'http://localhost/*',
        port: 3000,
        localStorage: { token: null },
        cookies: [cookie],
      },
    ]);
  });

  it('keeps an address made before that cannot be typed', async () => {
    const t = open({ users: [{ ...admin, pattern: 'http://localhost/a*b', port: undefined }] });
    await press('Edit Admin');
    await press('Save changes');
    await screen.findByText('Saved “Admin”.');
    expect(t.argsOf('dev.profiles.save')[0]).toMatchObject({ pattern: 'http://localhost/a*b' });
  });

  it('asks for access before anything is sent, and says when it was refused', async () => {
    const perms = fakePerms(false, false);
    const order: string[] = [];
    perms.request.mockImplementation(async () => {
      order.push('asked');
      return false;
    });
    const t = open({
      users: [],
      perms,
      answers: {
        'dev.profiles.save': () => {
          order.push('saved');
          return { profile: admin };
        },
      },
    });
    await press('New test user');
    fill('Name', 'Guest');
    fill('Where it works', 'staging.test/app');
    fill('Key 1', 'who');
    fill('Value 1', 'guest');
    await press('Make test user');
    expect(await screen.findByText(/until you allow access/)).toBeTruthy();
    expect(order).toEqual(['asked', 'saved']);
    expect(t.argsOf('dev.profiles.save')).toEqual([
      {
        name: 'Guest',
        about: '',
        auto: false,
        pattern: 'https://staging.test/app*',
        localStorage: { who: 'guest' },
      },
    ]);
  });

  it('a refused save stays open with what is wrong, and gives new access back', async () => {
    const t = open({
      users: [],
      perms: fakePerms(false),
      answers: { 'dev.profiles.save': { error: 'That name is taken.' } },
    });
    await press('New test user');
    fill('Name', 'Guest');
    fill('Where it works', 'staging.test');
    await press('Make test user');
    expect((await screen.findByRole('alert')).textContent).toBe('That name is taken.');
    await waitFor(() =>
      expect(t.perms.remove).toHaveBeenCalledWith({ origins: ['https://staging.test/*'] })
    );
  });

  it.each([
    ['http://staging.test', false, /cannot be used/],
    ['localhost', true, /exact port/],
  ])('refuses %s (by itself: %s)', async (where, auto, said) => {
    const t = open();
    await press('New test user');
    fill('Name', 'x');
    fill('Where it works', where);
    if (auto) fireEvent.click(screen.getByLabelText(/Apply by itself/));
    await press('Make test user');
    expect((await screen.findByRole('alert')).textContent).toMatch(said);
    expect(t.perms.request).not.toHaveBeenCalled();
    expect(t.argsOf('dev.profiles.save')).toEqual([]);
  });

  it('refuses the same key twice, but not as localStorage and cookie', async () => {
    const t = open();
    await press('Edit Admin');
    await press('Add value');
    fill('Key 3', 'token');
    await press('Save changes');
    expect((await screen.findByRole('alert')).textContent).toMatch(/“token” is there twice/);
    fill('Type 3', 'cookie');
    fill('Value 3', 'v');
    fireEvent.click(screen.getAllByLabelText('HttpOnly')[1] as HTMLElement);
    await press('Save changes');
    await waitFor(() => expect(t.argsOf('dev.profiles.save')).toHaveLength(1));
    const [{ cookies }] = t.argsOf('dev.profiles.save') as [{ cookies: unknown[] }];
    expect(cookies[1]).toEqual({ name: 'token', value: 'v', httpOnly: false });
  });
});

describe('saving what is stored now', () => {
  it('fills the form, hidden, and says what was left out', async () => {
    const t = open({ users: [], perms: fakePerms(false) });
    await press('Save what is stored now as one');
    const value = (await screen.findByLabelText('Value 1')) as HTMLInputElement;
    expect([value.type, value.value]).toEqual(['password', 'abc']);
    expect(screen.getByText(/huge/)).toBeTruthy();
    expect((screen.getByLabelText('Where it works') as HTMLInputElement).value).toBe(
      'localhost:3000'
    );
    expect(t.perms.request).toHaveBeenCalledWith({
      origins: ['http://localhost/*'],
      permissions: ['cookies'],
    });
    // Not kept: the access goes back.
    await press('Cancel');
    await waitFor(() => expect(t.perms.remove).toHaveBeenCalledTimes(2));
  });

  it('reads nothing when access is refused', async () => {
    const t = open({ perms: fakePerms(false, false) });
    await press('Save what is stored now as one');
    expect(await screen.findByText(/Nothing was read/)).toBeTruthy();
    expect(t.argsOf('users.readNow')).toEqual([]);
    expect(t.perms.remove).not.toHaveBeenCalled();
  });
});

it('coming from Stored data it reads the page at once, one time', async () => {
  const t = open({ fromStored: true });
  expect(await screen.findByLabelText('Name')).toBeTruthy();
  expect(t.argsOf('users.readNow')).toEqual([{ origin: LOCAL }]);
  await press('Cancel');
  await screen.findByRole('region', { name: 'Admin' });
  expect(t.argsOf('users.readNow')).toHaveLength(1);
});
