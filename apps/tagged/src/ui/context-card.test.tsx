// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContextCard, type ContextPermissions } from './ContextCard';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const transport = { send: async () => ({ groups: [], rules: [] }) } as unknown as PaletteTransport;

function setup(start: boolean) {
  let held = start;
  const listeners = new Set<() => void>();
  const permissions: ContextPermissions = {
    contains: async (p) => (p.origins ? held : false),
    request: async () => true,
    remove: async () => true,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const view = render(<ContextCard transport={transport} permissions={permissions} />);
  const revoke = () => {
    held = false;
    for (const l of listeners) l();
  };
  return { ...view, revoke };
}

describe('the dead-link card and all-sites access', () => {
  it('does not say "again" when access was never there', async () => {
    setup(false);
    await screen.findByRole('button', { name: 'Allow access to all sites' });
    expect(screen.queryByText(/Needs access again/)).toBeNull();
  });

  it('says it needs access again when another switch took it, at once and after a reload', async () => {
    const e = setup(true);
    await screen.findByRole('button', { name: 'Check links' });
    e.revoke();
    await screen.findByText(/Needs access again/);
    e.unmount();
    setup(false);
    await screen.findByText(/Needs access again/);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Check links' })).toBeNull());
  });
});
