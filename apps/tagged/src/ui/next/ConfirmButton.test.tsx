// @vitest-environment happy-dom
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmButton } from './ConfirmButton';

afterEach(cleanup);
const open = () => {
  const onConfirm = vi.fn();
  render(<ConfirmButton label="Clear" sure="Clear everything?" onConfirm={onConfirm} />);
  return onConfirm;
};
const button = () => screen.getByRole('button');

it('a double click only asks, and a click after it does it', () => {
  const onConfirm = open();
  fireEvent.click(button(), { detail: 1 });
  fireEvent.click(button(), { detail: 2 });
  fireEvent.click(button(), { detail: 3 });
  expect(button().textContent).toBe('Clear everything?');
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(button(), { detail: 1 });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('holding Enter does not answer the question; pressing it again does', () => {
  const onConfirm = open();
  const press = (repeat: boolean) => {
    const event = createEvent.keyDown(button(), { key: 'Enter', repeat });
    fireEvent(button(), event);
    if (!event.defaultPrevented) fireEvent.click(button(), { detail: 0 });
  };
  press(false);
  press(true);
  press(true);
  expect(onConfirm).not.toHaveBeenCalled();
  press(false);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});
