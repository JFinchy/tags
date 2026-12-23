// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { GitHubCard, NEW_TOKEN_URL } from './GitHubCard';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);

const TOKEN = 'github_pat_secretsecretsecretsecret';
const settings = { offerShelve: true, reviewQueue: true };

function setup(status: Partial<MessageMap['github.status']['result']> = {}) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const transport: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'github.status') {
        return { connected: false, off: false, settings, ...status } as never;
      }
      return { connected: true, message: 'Connected as octo.' } as never;
    },
  };
  return { calls, transport };
}

const paste = async () => {
  const input = await screen.findByLabelText<HTMLInputElement>('Token');
  fireEvent.change(input, { target: { value: TOKEN } });
  return input;
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

describe('Connect GitHub', () => {
  it('shows Reconnect as soon as the access is taken away elsewhere', async () => {
    let problem: 'permission' | undefined;
    const listeners: Array<() => void> = [];
    const transport = {
      send: async () => ({ connected: true, off: false, settings, problem }),
    } as unknown as PaletteTransport;
    render(
      <GitHubCard
        transport={transport}
        onPermissions={(listener) => {
          listeners.push(listener);
          return () => undefined;
        }}
      />
    );
    await screen.findByRole('button', { name: 'Disconnect' });
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    problem = 'permission';
    for (const l of listeners) l();
    await screen.findByRole('button', { name: 'Reconnect' });
  });

  it('asks for the host inside the click, then sends the token and forgets it', async () => {
    const { calls, transport } = setup();
    const order: string[] = [];
    const requestHost = vi.fn(async () => {
      order.push('request');
      return true;
    });
    render(<GitHubCard transport={transport} requestHost={requestHost} />);
    const input = await paste();
    expect(input.type).toBe('password');
    submit();
    expect(order).toEqual(['request']);
    expect(input.value).toBe('');
    await screen.findByText('Connected as octo.');
    expect(calls.find((c) => c.op === 'github.connect')?.args).toEqual({ token: TOKEN });
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it('sends no token when access is refused', async () => {
    const { calls, transport } = setup();
    render(<GitHubCard transport={transport} requestHost={async () => false} />);
    await paste();
    submit();
    await screen.findByText('Access to api.github.com was not allowed.');
    expect(calls.map((c) => c.op)).not.toContain('github.connect');
  });

  it('names read-only permissions and disconnects when connected', async () => {
    const { calls, transport } = setup({ connected: true, login: 'octo' });
    render(<GitHubCard transport={transport} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(calls.map((c) => c.op)).toContain('github.disconnect'));
    expect([...new URL(NEW_TOKEN_URL).searchParams.values()]).not.toContain('write');
    expect(screen.queryByLabelText('Token')).toBeNull();
  });

  it('offers to connect again after GitHub rejects the token', async () => {
    const { transport } = setup({ connected: true, problem: 'auth' });
    render(<GitHubCard transport={transport} />);
    await screen.findByLabelText('Token');
    expect(screen.getByText(/expired or was revoked/)).toBeTruthy();
  });

  it('offers Reconnect, not a new token, when access to the host was lost', async () => {
    const { calls, transport } = setup({ connected: true, problem: 'permission' });
    const order: string[] = [];
    render(
      <GitHubCard
        transport={transport}
        requestHost={async () => {
          order.push('request');
          return true;
        }}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
    expect(order).toEqual(['request']);
    await waitFor(() => expect(calls.map((c) => c.op)).toContain('github.reconnect'));
    expect(screen.queryByLabelText('Token')).toBeNull();
  });

  it('reads nothing when Reconnect is refused', async () => {
    const { calls, transport } = setup({ connected: true, problem: 'permission' });
    render(<GitHubCard transport={transport} requestHost={async () => false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
    await screen.findByText('Access to api.github.com was not allowed.');
    expect(calls.map((c) => c.op)).not.toContain('github.reconnect');
  });

  it('promises no check results, and says why', async () => {
    const { transport } = setup();
    render(<GitHubCard transport={transport} />);
    await screen.findByLabelText('Token');
    expect(document.body.textContent).toContain('cannot reliably read checks');
    expect(document.body.textContent).not.toMatch(/state, checks/);
  });
});
