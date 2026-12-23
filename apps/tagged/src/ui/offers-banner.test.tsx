// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextCard } from './ContextCard';
import { OffersBanner } from './OffersBanner';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);

const transport = (answers: Record<string, unknown>) => {
  const send = vi.fn(async (op: string) => answers[op] ?? { summary: 'ok' });
  return { send, t: { send } as unknown as PaletteTransport };
};

describe('OffersBanner', () => {
  it('shows the crash question and restores only on a click', async () => {
    const { send, t } = transport({
      'offers.get': {
        crash: { snapshotId: 's', takenAt: 1, tabs: 4, total: 6 },
        tags: [],
        rules: [],
      },
    });
    render(<OffersBanner transport={t} />);
    await screen.findByTestId('crash-banner');
    expect(send).not.toHaveBeenCalledWith('crash.answer', expect.anything());
    fireEvent.click(screen.getByText('Restore tabs'));
    await waitFor(() => expect(send).toHaveBeenCalledWith('crash.answer', { restore: true }));
  });
});

describe('ContextCard', () => {
  const permissions = (granted: boolean) => ({
    contains: vi.fn(async () => granted),
    request: vi.fn(async () => true),
    remove: vi.fn(async () => true),
  });

  it('asks for each permission from its own click, and checks no link before the grant', async () => {
    const p = permissions(false);
    const { send, t } = transport({ 'health.duplicates': { groups: [] } });
    render(<ContextCard transport={t} permissions={p} />);
    expect(p.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(p.request).toHaveBeenCalledWith({ permissions: ['sessions'] });
    fireEvent.click(screen.getByText('Allow access to all sites'));
    expect(p.request).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    expect(send).not.toHaveBeenCalledWith('health.checkLinks', expect.anything());
    await screen.findByText('Check links');
  });
});
