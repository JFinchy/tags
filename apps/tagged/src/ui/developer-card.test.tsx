// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { DeveloperCard, type DevPermissionsPort, devPermissionsPort } from './DeveloperCard';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);

type Profile = MessageMap['dev.list']['result']['items'][number];

function transport(initial: Profile[] = []) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const profiles = [...initial];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'dev.list') {
        const { filter } = args as MessageMap['dev.list']['args'];
        const needle = filter.toLowerCase();
        return {
          items: profiles.filter((p) => needle === '' || p.name.toLowerCase().includes(needle)),
        } as never;
      }
      if (op === 'dev.profiles.save') {
        const a = args as MessageMap['dev.profiles.save']['args'];
        if (a.name === 'taken')
          return { error: 'A profile named "taken" already exists.' } as never;
        const profile = {
          id: `p-${profiles.length + 1}`,
          kind: 'profile' as const,
          name: a.name,
          detail: a.pattern,
        };
        profiles.push(profile);
        return {
          profile: { id: profile.id, name: a.name, pattern: a.pattern, createdAt: 1 },
        } as never;
      }
      if (op === 'dev.profiles.delete') {
        const a = args as MessageMap['dev.profiles.delete']['args'];
        const at = profiles.findIndex((p) => p.id === a.id);
        if (at >= 0) profiles.splice(at, 1);
        return { deleted: at >= 0 } as never;
      }
      if (op === 'dev.environments.save' || op === 'dev.presets.save') {
        const a = args as { label?: string; name?: string };
        profiles.push({
          id: `d-${profiles.length + 1}`,
          kind: op === 'dev.environments.save' ? 'environment' : 'preset',
          name: a.label ?? a.name ?? '',
          detail: 'detail',
        });
        return {} as never;
      }
      if (op === 'dev.environments.delete' || op === 'dev.presets.delete') {
        const a = args as { id: string };
        const at = profiles.findIndex((p) => p.id === a.id);
        if (at >= 0) profiles.splice(at, 1);
        return { deleted: at >= 0 } as never;
      }
      if (op === 'ai.status') return ai.status as never;
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls, profiles };
}

/** What `ai.status` answers. */
const ai: { status: unknown } = { status: null };
afterEach(() => {
  ai.status = null;
});

function permissionsPort(overrides: Partial<DevPermissionsPort> = {}) {
  const port: DevPermissionsPort = {
    contains: vi.fn().mockResolvedValue(false),
    request: vi.fn().mockResolvedValue(true),
    remove: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  return port;
}

const seeded: Profile[] = [
  { kind: 'profile', id: 'p1', name: 'admin', detail: 'http://localhost/*' },
];

describe('DeveloperCard (Settings → Developer, §7.9)', () => {
  it('lists stored profiles and shows the permission state without prompting', async () => {
    const { t, calls } = transport(seeded);
    const port = permissionsPort({ contains: vi.fn().mockResolvedValue(true) });
    render(<DeveloperCard transport={t} permissions={port} />);
    await screen.findByText('admin');
    expect(screen.getByText('http://localhost/*')).toBeTruthy();
    expect(((await screen.findByRole('checkbox')) as HTMLInputElement).checked).toBe(true);
    // The prompt happens on enable, never on render (§7.2: never at install).
    expect(port.request).not.toHaveBeenCalled();
    // Reads only: nothing is written and nothing prompts.
    expect(calls.map((c) => c.op).sort()).toEqual(['dev.list', 'developer.get']);
  });

  it('asks for the optional permissions from the toggle click, and revokes on the way off', async () => {
    const { t } = transport(seeded);
    const port = permissionsPort();
    render(<DeveloperCard transport={t} permissions={port} />);
    const toggle = (await screen.findByRole('checkbox')) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    await waitFor(() => expect(port.request).toHaveBeenCalledTimes(1));
    // The request itself is the user gesture: cookies plus the two localhost hosts, once.
    await waitFor(() => expect(toggle.checked).toBe(true));

    fireEvent.click(toggle);
    await waitFor(() => expect(port.remove).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toggle.checked).toBe(false));
  });

  it.each([
    ['http://localhost:11434/v1', 'http://localhost/*', 'http://127.0.0.1/*'],
    ['http://127.0.0.1:1234/v1', 'http://127.0.0.1/*', 'http://localhost/*'],
  ])('switching access off keeps the host local AI uses (%s)', async (url, kept, dropped) => {
    ai.status = { server: 'custom', url };
    const { t } = transport(seeded);
    const remove = vi.fn().mockResolvedValue(true);
    const port = devPermissionsPort({
      contains: async () => true,
      request: async () => true,
      remove,
    });
    render(<DeveloperCard transport={t} permissions={port} />);
    const toggle = (await screen.findByRole('checkbox')) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(true));
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith({ permissions: ['cookies'], origins: [dropped] })
    );
    await screen.findByText(new RegExp(`${kept.slice(7, 16)}.*local AI uses it`));
  });

  it('re-reads the state when access changes elsewhere', async () => {
    const { t } = transport(seeded);
    const contains = vi.fn().mockResolvedValue(true);
    let change = () => {};
    const off = vi.fn();
    const port = permissionsPort({
      contains,
      onChange: (listener) => {
        change = listener;
        return off;
      },
    });
    const view = render(<DeveloperCard transport={t} permissions={port} />);
    const toggle = (await screen.findByRole('checkbox')) as HTMLInputElement;
    await waitFor(() => expect(toggle.checked).toBe(true));
    contains.mockResolvedValue(false);
    act(() => change());
    await waitFor(() => expect(toggle.checked).toBe(false));
    view.unmount();
    expect(off).toHaveBeenCalled();
  });

  it('adds a profile, showing a validation error verbatim when the save refuses', async () => {
    const { t, calls } = transport([]);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    await screen.findByText(/no profiles yet/i);

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'taken' } });
    fireEvent.change(screen.getByLabelText(/pattern/i), {
      target: { value: 'http://localhost/*' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    await screen.findByText('A profile named "taken" already exists.');
    expect(calls.some((c) => c.op === 'dev.profiles.save')).toBe(true);
    expect(screen.queryByText('taken')).toBeNull();

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'local' } });
    fireEvent.change(screen.getByLabelText(/^localStorage/), {
      target: { value: '{"theme":"dark"}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    await screen.findByText(/saved/i);
    const save = calls.filter((c) => c.op === 'dev.profiles.save').at(-1);
    expect(save?.args).toMatchObject({
      name: 'local',
      pattern: 'http://localhost/*',
      localStorage: { theme: 'dark' },
    });
    await screen.findByText('local');
    expect((screen.getByLabelText(/name/i) as HTMLInputElement).value).toBe('');
  });

  it('rejects malformed localStorage JSON before anything is sent', async () => {
    const { t, calls } = transport([]);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    await screen.findByText(/no profiles yet/i);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText(/pattern/i), {
      target: { value: 'http://localhost/*' },
    });
    fireEvent.change(screen.getByLabelText(/^localStorage/), { target: { value: '{oops' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    await screen.findByText(/localStorage must be a JSON object/i);
    expect(calls.some((c) => c.op === 'dev.profiles.save')).toBe(false);
  });

  it('deletes a profile through the card', async () => {
    const { t, calls } = transport(seeded);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    await screen.findByText('admin');
    fireEvent.click(screen.getByRole('button', { name: /delete admin/i }));
    await waitFor(() =>
      expect(calls).toContainEqual({ op: 'dev.profiles.delete', args: { id: 'p1' } })
    );
    await waitFor(() => expect(screen.queryByText('admin')).toBeNull());
  });

  it('adds and deletes an environment and a query preset', async () => {
    const { t, calls } = transport([]);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    await screen.findByText(/no environments yet/i);
    fireEvent.change(screen.getByLabelText('Environment label'), { target: { value: 'qa' } });
    fireEvent.change(screen.getByLabelText('Environment origin'), {
      target: { value: 'https://qa.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add environment' }));
    await screen.findByText('qa');
    expect(calls).toContainEqual({
      op: 'dev.environments.save',
      args: { label: 'qa', origin: 'https://qa.test' },
    });

    fireEvent.change(screen.getByLabelText('Preset title'), { target: { value: 'debug' } });
    fireEvent.change(screen.getByLabelText('Preset query'), {
      target: { value: '?debug=1&v=a%20b' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add preset' }));
    await screen.findByText('debug');
    expect(calls).toContainEqual({
      op: 'dev.presets.save',
      args: { name: 'debug', params: { debug: '1', v: 'a b' } },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete qa' }));
    await waitFor(() => expect(screen.queryByText('qa')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Delete debug' }));
    await waitFor(() => expect(screen.queryByText('debug')).toBeNull());
  });

  it('sends cookies with a profile', async () => {
    const { t, calls } = transport([]);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    await screen.findByText(/no profiles yet/i);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'ck' } });
    fireEvent.change(screen.getByLabelText(/pattern/i), {
      target: { value: 'http://localhost/*' },
    });
    fireEvent.change(screen.getByLabelText(/^Cookies/), { target: { value: '{"sid":"1"}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    await screen.findByText(/saved/i);
    expect(calls.find((c) => c.op === 'dev.profiles.save')?.args).toMatchObject({
      cookies: [{ name: 'sid', value: '1' }],
    });
  });
});

describe('DeveloperCard editing (§7.9)', () => {
  const stored: Profile[] = [
    { kind: 'environment', id: 'e1', name: 'qa', detail: 'https://qa.test' },
    { kind: 'preset', id: 'q1', name: 'debug', detail: 'debug=1' },
    { kind: 'profile', id: 'p1', name: 'admin', detail: 'http://localhost/*' },
  ];

  function editing() {
    const base = transport(stored);
    const send = base.t.send.bind(base.t);
    base.t.send = (async (op: MessageOp, args: any) => {
      if (op === 'dev.profiles.get') {
        base.calls.push({ op, args });
        return {
          profile: {
            id: 'p1',
            name: 'admin',
            pattern: 'http://localhost/*',
            port: 3000,
            localStorage: ['token', 'theme'],
            cookies: [{ name: 'sid', httpOnly: false }],
          },
        };
      }
      if (op === 'dev.profiles.reveal') {
        base.calls.push({ op, args });
        return { value: 'SECRET-A' };
      }
      return send(op, args);
    }) as PaletteTransport['send'];
    return base;
  }

  it('edits an environment and a preset in place', async () => {
    const { t, calls } = editing();
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit qa' }));
    fireEvent.change(screen.getByLabelText('Environment origin'), {
      target: { value: 'https://qa2.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save environment' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        op: 'dev.environments.save',
        args: { id: 'e1', label: 'qa', origin: 'https://qa2.test' },
      })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit debug' }));
    expect((screen.getByLabelText('Preset query') as HTMLInputElement).value).toBe('debug=1');
    fireEvent.click(screen.getByRole('button', { name: 'Save preset' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        op: 'dev.presets.save',
        args: { id: 'q1', name: 'debug', params: { debug: '1' } },
      })
    );
  });

  it('shows saved values as "saved", reveals one on request and keeps the rest', async () => {
    const { t, calls } = editing();
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit admin' }));
    await screen.findByLabelText('New value for token');
    expect(screen.queryByText('SECRET-A')).toBeNull();
    expect((screen.getByLabelText(/^Port/) as HTMLInputElement).value).toBe('3000');

    fireEvent.click(screen.getByRole('button', { name: 'Reveal token' }));
    await screen.findByText('SECRET-A');
    expect(calls).toContainEqual({
      op: 'dev.profiles.reveal',
      args: { id: 'p1', kind: 'localStorage', key: 'token' },
    });
    expect(calls.filter((c) => c.op === 'dev.profiles.reveal')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('New value for theme'), { target: { value: 'light' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText('Saved');
    expect(calls.find((c) => c.op === 'dev.profiles.save')?.args).toEqual({
      id: 'p1',
      name: 'admin',
      pattern: 'http://localhost/*',
      port: 3000,
      localStorage: { token: null, theme: 'light' },
      cookies: [{ name: 'sid', httpOnly: false }],
    });
    expect(screen.queryByText('SECRET-A')).toBeNull();
  });

  it('removes a stored item, and takes cookie flags and a port on a new profile', async () => {
    const { t, calls } = editing();
    render(<DeveloperCard transport={t} permissions={permissionsPort()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit admin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove token' }));
    fireEvent.change(screen.getByLabelText(/^Port/), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/^Cookies/), {
      target: { value: '{"t":{"value":"v","secure":true}}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText('Saved');
    expect(calls.find((c) => c.op === 'dev.profiles.save')?.args).toEqual({
      id: 'p1',
      name: 'admin',
      pattern: 'http://localhost/*',
      localStorage: { theme: null },
      cookies: [
        { name: 'sid', httpOnly: false },
        { name: 't', value: 'v', secure: true },
      ],
    });
  });
});

describe('DeveloperCard privacy', () => {
  const NOTE = /Cookies ignore ports/;
  const stored: Profile[] = [
    { kind: 'profile', id: 'p1', name: 'admin', detail: 'http://localhost/*' },
  ];
  function withProfile() {
    const base = transport(stored);
    const send = base.t.send.bind(base.t);
    base.t.send = (async (op: MessageOp, args: any) => {
      if (op === 'dev.profiles.get') {
        return {
          profile: {
            id: 'p1',
            name: 'admin',
            pattern: 'http://localhost/*',
            localStorage: ['token'],
            cookies: [{ name: 'sid' }],
          },
        };
      }
      if (op === 'dev.profiles.reveal') return { value: 'SECRET-A' };
      return send(op, args);
    }) as PaletteTransport['send'];
    return base;
  }
  const open = async () => {
    render(<DeveloperCard transport={withProfile().t} permissions={permissionsPort()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit admin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reveal token' }));
    await screen.findByText('SECRET-A');
  };
  const port = (value: string) =>
    fireEvent.change(screen.getByLabelText(/^Port/), { target: { value } });

  it('says cookies ignore ports only when a profile has both a port and a cookie', async () => {
    await open();
    expect(screen.queryByText(NOTE)).toBeNull();
    port('3000');
    expect(screen.getByText(NOTE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove sid' }));
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Cookies/), { target: { value: '{"a":"1"}' } });
    expect(screen.getByText(NOTE)).toBeTruthy();
    port('');
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('Hide, closing the editor and hiding the tab clear a revealed value', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Hide token' }));
    expect(screen.queryByText('SECRET-A')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reveal token' }));
    await screen.findByText('SECRET-A');
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.queryByText('SECRET-A')).toBeNull();
    // A reply that lands while the tab is hidden is dropped too.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reveal token' }));
    });
    expect(screen.queryByText('SECRET-A')).toBeNull();
    state.mockRestore();

    fireEvent.click(screen.getByRole('button', { name: 'Reveal token' }));
    await screen.findByText('SECRET-A');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('SECRET-A')).toBeNull();
  });

  it('deleting the profile being edited closes its editor', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete admin' }));
    await screen.findByText('Deleted admin');
    expect(screen.queryByRole('button', { name: 'Save profile' })).toBeNull();
    expect(screen.queryByText('SECRET-A')).toBeNull();
  });
});

describe('DeveloperCard profile hosts (§7.2)', () => {
  const staging: Profile = {
    kind: 'profile',
    id: 'p1',
    name: 'qa',
    detail: 'https://staging.example.com/*',
    origin: 'https://staging.example.com/*',
    cookies: true,
  };
  const hostsPort = (granted: boolean) => ({
    contains: vi.fn().mockResolvedValue(granted),
    request: vi.fn().mockResolvedValue(true),
    remove: vi.fn().mockResolvedValue(true),
  });
  const fill = (pattern: string) => {
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'qa' } });
    fireEvent.change(screen.getByLabelText(/pattern/i), { target: { value: pattern } });
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
  };

  it('asks for exactly the one https origin, inside the submit click', async () => {
    const { t, calls } = transport([]);
    const hosts = hostsPort(true);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} hosts={hosts} />);
    await screen.findByText(/no profiles yet/i);
    fill('https://staging.example.com/app/*');
    // Synchronously: a request made after any await loses the user gesture.
    expect(hosts.request).toHaveBeenCalledWith({ origins: ['https://staging.example.com/*'] });
    await waitFor(() => expect(calls.some((c) => c.op === 'dev.profiles.save')).toBe(true));
  });

  it.each([
    'https://*/*',
    '<all_urls>',
    'http://localhost/*',
  ])('never prompts from saving %s', async (pattern) => {
    const { t, calls } = transport([]);
    const hosts = hostsPort(true);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} hosts={hosts} />);
    await screen.findByText(/no profiles yet/i);
    fill(pattern);
    await waitFor(() => expect(calls.some((c) => c.op === 'dev.profiles.save')).toBe(true));
    expect(hosts.request).not.toHaveBeenCalled();
  });

  it('shows Reconnect when access is gone, and asks for that origin and cookies', async () => {
    const { t } = transport([staging]);
    const hosts = hostsPort(false);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} hosts={hosts} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect qa' }));
    expect(hosts.request).toHaveBeenCalledWith({
      origins: ['https://staging.example.com/*'],
      permissions: ['cookies'],
    });
  });

  it('shows no Reconnect while access is held, and gives the host back on delete', async () => {
    const { t } = transport([staging]);
    const hosts = hostsPort(true);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} hosts={hosts} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete qa' }));
    expect(screen.queryByRole('button', { name: 'Reconnect qa' })).toBeNull();
    await waitFor(() =>
      expect(hosts.remove).toHaveBeenCalledWith({ origins: ['https://staging.example.com/*'] })
    );
  });

  it('keeps a host another profile still uses', async () => {
    const { t } = transport([staging, { ...staging, id: 'p2', name: 'other' }]);
    const hosts = hostsPort(true);
    render(<DeveloperCard transport={t} permissions={permissionsPort()} hosts={hosts} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete qa' }));
    await waitFor(() => expect(screen.queryByText('qa')).toBeNull());
    expect(hosts.remove).not.toHaveBeenCalled();
  });
});

describe('https profile grants', () => {
  const HOST = 'https://a.example/*';
  const other: Profile = {
    kind: 'profile',
    id: 'p9',
    name: 'other',
    detail: HOST,
    origin: HOST,
  };
  const mine: Profile = { ...other, id: 'p1', name: 'mine' };

  function setup(rows: Profile[], held = false) {
    const items = [...rows];
    const t: PaletteTransport = {
      async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
        if (op === 'dev.list') return { items: [...items] } as never;
        if (op === 'developer.get') return { settings: undefined } as never;
        if (op === 'dev.profiles.get') {
          return { profile: { id: 'p1', name: 'mine', pattern: HOST, createdAt: 1 } } as never;
        }
        if (op === 'dev.profiles.save') {
          const a = args as MessageMap['dev.profiles.save']['args'];
          if (a.name === 'taken') return { error: 'taken' } as never;
          const row = { ...mine, id: a.id ?? 'new', name: a.name, origin: a.pattern };
          const at = items.findIndex((i) => i.id === row.id);
          if (at >= 0) items[at] = row;
          else items.push(row);
          return {} as never;
        }
        throw new Error(`unexpected ${op}`);
      },
    };
    const port = permissionsPort({ contains: vi.fn().mockResolvedValue(held) });
    render(<DeveloperCard transport={t} permissions={permissionsPort()} hosts={port as never} />);
    return port;
  }
  const fill = (name: string, pattern: string, cookies = '') => {
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    fireEvent.change(screen.getByLabelText('Pattern'), { target: { value: pattern } });
    fireEvent.change(screen.getByLabelText(/^Cookies/), { target: { value: cookies } });
  };
  const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

  it('asks for the cookies permission with a cookie profile', async () => {
    const port = setup([]);
    await screen.findByText(/no profiles yet/i);
    fill('x', HOST, '{"sid":"1"}');
    add();
    expect(port.request).toHaveBeenCalledWith({ origins: [HOST], permissions: ['cookies'] });
  });

  it('gives back what a refused save newly got', async () => {
    const port = setup([]);
    await screen.findByText(/no profiles yet/i);
    fill('taken', HOST, '{"sid":"1"}');
    add();
    await waitFor(() => expect(port.remove).toHaveBeenCalledWith({ origins: [HOST] }));
    expect(port.remove).toHaveBeenCalledWith({ permissions: ['cookies'] });
  });

  it.each([
    ['held before', [], true],
    ['another profile uses it', [other], false],
  ])('keeps the host of a refused save when %s', async (_why, rows, held) => {
    const port = setup(rows, held);
    await screen.findByLabelText('Name');
    fill('taken', HOST);
    add();
    await settle();
    expect(port.remove).not.toHaveBeenCalled();
  });

  it.each([
    ['releases', [mine], 1],
    ['keeps (shared)', [mine, other], 0],
  ])('%s the old host when the pattern changes', async (_why, rows, calls) => {
    const port = setup(rows);
    fireEvent.click(await screen.findByRole('button', { name: /edit mine/i }));
    await waitFor(() =>
      expect((screen.getByLabelText('Pattern') as HTMLInputElement).value).toBe(HOST)
    );
    fill('mine', 'https://b.example/*');
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await settle();
    expect(port.remove).toHaveBeenCalledTimes(calls);
    if (calls) expect(port.remove).toHaveBeenCalledWith({ origins: [HOST] });
  });

  it('never gives back localhost', async () => {
    const port = setup([]);
    await screen.findByText(/no profiles yet/i);
    fill('taken', 'http://localhost/*');
    add();
    await settle();
    expect(port.remove).not.toHaveBeenCalled();
  });
});
