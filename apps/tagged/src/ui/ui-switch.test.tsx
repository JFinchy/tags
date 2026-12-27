// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startUi } from './ui-switch';

afterEach(cleanup);

function setup(stored: Record<string, unknown>) {
  const data = { ...stored };
  const area = {
    get: vi.fn(async () => ({ ...data })),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items);
    }),
  };
  let view: ReturnType<typeof render> | undefined;
  const root = {
    render: vi.fn((node: ReactNode) => {
      if (view) view.rerender(node);
      else view = render(node);
    }),
  };
  const transport = { send: vi.fn(async () => ({})) };
  return { data, area, root, transport };
}

const Old = () => <p>the old interface</p>;
const start = (s: ReturnType<typeof setup>, extra: object = {}) =>
  act(() =>
    startUi({
      surface: 'popover',
      root: s.root,
      old: <Old />,
      area: s.area,
      transport: s.transport as never,
      ...extra,
    })
  );
const searchInput = () => screen.queryByRole('textbox', { name: 'Search tabs' });

describe('which interface a page starts', () => {
  it('switch off: renders the old one and never asks for the new code', async () => {
    const s = setup({});
    const load = vi.fn();
    await start(s, { load });
    expect(screen.getByText('the old interface')).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    expect(s.area.set).not.toHaveBeenCalled();
    expect(s.root.render).toHaveBeenCalledTimes(1);
  });

  it('switch on: shows the new one and not the old', async () => {
    const s = setup({ 'ui.next': true });
    await start(s);
    expect(await screen.findByRole('textbox', { name: 'Search tabs' })).toBeTruthy();
    expect(screen.queryByText('the old interface')).toBeNull();
  });

  it('falls back to the old one when the new code cannot be loaded, and keeps the switch', async () => {
    const s = setup({ 'ui.next': true });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await start(s, { load: () => Promise.reject(new Error('chunk is gone')) });
    expect(screen.getByText('the old interface')).toBeTruthy();
    expect(s.data['ui.next']).toBe(true);
    error.mockRestore();
  });

  it.each([
    'while drawing',
    'in an effect',
  ])('falls back to the old one when the new one fails %s, rather than a blank page', async (when) => {
    const s = setup({ 'ui.next': true });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = () => {
      throw new Error('boom');
    };
    const NextApp = () => {
      useEffect(when === 'in an effect' ? boom : () => undefined);
      if (when === 'while drawing') boom();
      return null;
    };
    await start(s, { load: async () => ({ NextApp }) });
    expect(screen.getByText('the old interface')).toBeTruthy();
    expect(s.data['ui.next']).toBe(true);
    error.mockRestore();
  });

  it('has a way back: turns the switch off and shows the old one', async () => {
    const s = setup({ 'ui.next': true });
    await start(s);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    });
    const oldBtn = await screen.findByRole('button', { name: 'Use the old interface' });
    await act(async () => {
      fireEvent.click(oldBtn);
    });
    expect(s.data['ui.next']).toBe(false);
    expect(screen.getByText('the old interface')).toBeTruthy();
    expect(searchInput()).toBeNull();
  });

  it('stays and says so when the switch cannot be saved', async () => {
    const s = setup({ 'ui.next': true });
    s.area.set.mockRejectedValue(new Error('quota'));
    await start(s);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    });
    const oldBtn = await screen.findByRole('button', { name: 'Use the old interface' });
    await act(async () => {
      fireEvent.click(oldBtn);
    });
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/could not/i);
  });

  it('in the dialog, the search input has the keyboard and Escape closes the dialog', async () => {
    const s = setup({ 'ui.next': true });
    await start(s);
    const input = await screen.findByRole('textbox', { name: 'Search tabs' });
    expect(document.activeElement).toBe(input);
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Escape' });
    });
    expect(s.transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('in the dialog, Escape still closes after a click has taken focus off the input', async () => {
    const s = setup({ 'ui.next': true });
    await start(s);
    (await screen.findByRole<HTMLInputElement>('textbox', { name: 'Search tabs' })).blur();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect(s.transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('in the dialog, a click outside the box closes it, as the old one does', async () => {
    const s = setup({ 'ui.next': true });
    await start(s);
    await act(async () => {
      fireEvent.click(screen.getByRole('textbox', { name: 'Search tabs' }));
    });
    expect(s.transport.send).not.toHaveBeenCalledWith('popover.close', expect.anything());
    await act(async () => {
      fireEvent.click(document.body);
    });
    expect(s.transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('in the popup, the search input has the keyboard', async () => {
    const s = setup({ 'ui.next': true });
    await start(s, { surface: 'popup' });
    expect(document.activeElement).toBe(
      await screen.findByRole('textbox', { name: 'Search tabs' })
    );
  });

  it('on the full page Escape closes nothing', async () => {
    const s = setup({ 'ui.next': true });
    await start(s, { surface: 'full-tab' });
    await act(async () => {
      fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Search tabs' }), {
        key: 'Escape',
      });
    });
    expect(s.transport.send).not.toHaveBeenCalledWith('popover.close', expect.anything());
  });
});
