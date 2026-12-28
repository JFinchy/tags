// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeptFocus } from './use-kept-focus';

/** A list like the ones in Site and Settings, and a form that covers it. */
function List({ onDelete = () => undefined }: { onDelete?: (row: string) => void }) {
  const box = useRef<HTMLElement>(null);
  useKeptFocus(box);
  const [rows, setRows] = useState(['a', 'b', 'c']);
  const [form, setForm] = useState(false);
  return (
    <main ref={box}>
      <button type="button">Tabs</button>
      {form ? (
        <section key="form" className="panel">
          <button type="button">Name</button>
          <button type="button" onClick={() => setForm(false)}>
            Save
          </button>
        </section>
      ) : (
        <section key="list" className="panel">
          <button type="button" onClick={() => setForm(true)}>
            Edit
          </button>
          {rows.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                onDelete(r);
                setRows(rows.filter((x) => x !== r));
              }}
            >
              Delete {r}
            </button>
          ))}
        </section>
      )}
    </main>
  );
}
const button = (name: string) => screen.getByRole('button', { name });
const focused = () => document.activeElement?.textContent;
/**
 * What a browser does by itself with focus on something deleted. For a button that is off while
 * something is saved, see `tests/parity/accessibility.spec.ts`: this pretend browser keeps focus.
 */
const press = async (name: string) => {
  button(name).focus();
  fireEvent.click(button(name));
  const now = document.activeElement as HTMLElement | null;
  if (!now?.isConnected) now?.blur();
};
// Real time: the pretend browser tells what changed by its own clock.
const lands = (name: string) => waitFor(() => expect(focused()).toBe(name), { timeout: 4000 });
const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));

afterEach(cleanup);

describe('the keyboard is never left on nothing (tags-9oao)', () => {
  it('goes to the same button of the next row, and at the end to the row before', async () => {
    render(<List />);
    await press('Delete b');
    await lands('Delete c');
    await press('Delete c');
    await lands('Delete a');
  });

  it('goes to the start of the screen that was under a closed form', async () => {
    render(<List />);
    await press('Edit');
    await lands('Name');
    await press('Save');
    await lands('Edit');
  });

  it('holding Enter on Delete deletes one row, not the list', async () => {
    const onDelete = vi.fn();
    render(<List onDelete={onDelete} />);
    await press('Delete a');
    await lands('Delete b');
    expect(fireEvent.keyDown(button('Delete b'), { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button('Delete b'), { key: 'Enter' })).toBe(true);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('leaves the keyboard alone after a click beside everything, or where a screen put it', async () => {
    render(<List />);
    button('Delete a').focus();
    fireEvent.pointerDown(document.body);
    button('Delete a').blur();
    fireEvent.click(button('Delete b'));
    await wait(400);
    expect(document.activeElement).toBe(document.body);

    await press('Delete a');
    button('Tabs').focus();
    await wait(400);
    expect(focused()).toBe('Tabs');
  });
});
