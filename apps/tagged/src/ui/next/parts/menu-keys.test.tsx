// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Menu } from './Controls';

afterEach(cleanup);

function open() {
  const did: string[] = [];
  const below = vi.fn();
  const onClose = vi.fn();
  const item = (id: string, shortcut?: string) => ({
    id,
    label: id,
    ...(shortcut === undefined ? {} : { shortcut }),
    onSelect: () => did.push(id),
  });
  document.addEventListener('keydown', below);
  render(
    <Menu
      open
      items={[
        item('open', '↵'),
        item('peek', 'space'),
        item('small', '⇧space'),
        item('tags', 'L'),
        item('close', 'X'),
        item('move'),
        item('archive', ''),
      ]}
      onClose={onClose}
    />
  );
  below.mockClear();
  const press = (init: object) => fireEvent.keyDown(document.activeElement as Element, init);
  return { did, below, onClose, press };
}

it('does what is printed: the letter alone, or with Option as in the list', () => {
  const m = open();
  m.press({ key: 'l', code: 'KeyL' });
  m.press({ key: '≈', code: 'KeyX', altKey: true });
  m.press({ key: ' ', code: 'Space' });
  m.press({ key: ' ', code: 'Space', shiftKey: true });
  expect(m.did).toEqual(['tags', 'close', 'peek', 'small']);
  expect(m.onClose).toHaveBeenCalledTimes(4);
  // The list behind it does not act on the same key.
  expect(m.below).not.toHaveBeenCalled();
});

it('goes by the letter on the keyboard, not by where it sits', () => {
  const m = open();
  // Dvorak: the key at X writes Q, the key at B writes X.
  m.press({ key: 'q', code: 'KeyX' });
  expect(m.did).toEqual([]);
  m.press({ key: 'x', code: 'KeyB' });
  expect(m.did).toEqual(['close']);
});

it('leaves other keys alone, and a key that is held does it once', () => {
  const m = open();
  m.press({ key: 'x', code: 'KeyX', metaKey: true });
  m.press({ key: 'x', code: 'KeyX', ctrlKey: true });
  m.press({ key: 'x', code: 'KeyX', repeat: true });
  m.press({ key: 'w', code: 'KeyW' });
  expect(m.did).toEqual([]);
  expect(screen.getAllByRole('menuitem')).toHaveLength(7);
});
