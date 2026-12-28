// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { relink } from './relink';
import { TodayScreen } from './TodayScreen';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const text = 'Read\n- Same\n- Same\n- Other';
const withLinks = 'Read\n- Same (https://a/1)\n- Same (https://a/2)\n- Other (https://b/)';

it('puts links in and out without losing what was typed', () => {
  const typed = 'Standup\n- Same\n- Other, reviewed\n- Same';
  const linked = relink(typed, text, withLinks);
  expect(linked).toBe('Standup\n- Same (https://a/1)\n- Other, reviewed\n- Same (https://a/2)');
  expect(relink(linked, withLinks, text)).toBe(typed);
});

async function show(writeText: (t: string) => Promise<void>) {
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const transport = { send: vi.fn(async () => ({ text, withLinks, pages: 3 })) };
  render(<TodayScreen transport={transport as never} onBack={() => undefined} />);
  return (await screen.findByRole('textbox', { name: 'Your day' })) as HTMLTextAreaElement;
}

it('copies the text as it was changed', async () => {
  const write = vi.fn(async () => undefined);
  const area = await show(write);
  fireEvent.change(area, { target: { value: 'My own words' } });
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  await screen.findByText('Copied your day.');
  expect(write).toHaveBeenCalledWith('My own words');
});

it('when Chrome refuses, says so and selects the text', async () => {
  const area = await show(() => Promise.reject(new Error('no')));
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  await screen.findByText(/did not let Tagged copy/);
  await waitFor(() => expect(area.selectionEnd - area.selectionStart).toBe(text.length));
});
