// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from './runtime-client';
import { SettingsView } from './SettingsView';

afterEach(cleanup);

vi.mock('./DeveloperCard', async () => {
  const { useEffect } = await import('react');
  return {
    DeveloperCard: () => {
      useEffect(() => void mounts(), []);
      return null;
    },
  };
});
const mounts = vi.hoisted(() => vi.fn());
vi.mock('./DataCard', () => ({
  DataCard: ({ onReset }: { onReset?: () => void }) => (
    <button type="button" onClick={onReset}>
      fake reset
    </button>
  ),
}));
vi.mock('./DuplicatesCard', () => ({ DuplicatesCard: () => null }));
vi.mock('./GroupsCard', () => ({ GroupsCard: () => null }));
vi.mock('./PerformanceCard', () => ({ PerformanceCard: () => null }));

describe('Settings after a reset', () => {
  it('remounts the Developer card, so it rereads and drops editors and revealed values', async () => {
    const replies: Record<string, unknown> = {
      'settings.get': { tags: {}, search: {} },
      'retrieval.stats': { thisWeek: 0, streak: 0, enabled: true, recent: [] },
    };
    const t = { send: async (op: string) => replies[op] } as unknown as PaletteTransport;
    render(<SettingsView transport={t} />);
    await waitFor(() => expect(mounts).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'fake reset' }));
    await waitFor(() => expect(mounts).toHaveBeenCalledTimes(2));
  });
});
