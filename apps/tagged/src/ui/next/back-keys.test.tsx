// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeTransport } from './fake-transport';
import { Menu } from './parts';
import { Screen } from './Screen';
import { TagPickerScreen } from './tabs/TagPickerScreen';
import { TagEditorScreen } from './tags/TagEditorScreen';

afterEach(cleanup);

/** A screen, and what reached the frame, which closes the whole dialog on Escape. */
function open(children: React.ReactNode, more: { unsaved?: boolean } = {}) {
  const back = vi.fn();
  const frame = vi.fn();
  window.addEventListener('keydown', frame);
  render(
    <Screen title="Any" onBack={back} {...more}>
      {children}
    </Screen>
  );
  const press = (target: Element, key: string, init = {}) => {
    frame.mockClear();
    fireEvent.keyDown(target, { key, ...init });
    window.removeEventListener('keydown', frame);
    window.addEventListener('keydown', frame);
    return frame.mock.calls.length;
  };
  return { back, press };
}
const title = () => screen.getByRole('heading', { level: 2 });

describe('keys that go back', () => {
  it.each([
    'Escape',
    'ArrowLeft',
  ])('%s goes back from the title and from a button, and not out of the dialog', (key) => {
    const { back, press } = open(<button type="button">Go</button>);
    expect(document.activeElement).toBe(title());
    expect(press(title(), key)).toBe(0);
    expect(press(screen.getByText('Go'), key)).toBe(0);
    expect(press(document.body, key)).toBe(0);
    expect(back).toHaveBeenCalledTimes(3);
  });

  it('left is for the caret in a field with text, and goes back from an empty one', () => {
    const { back, press } = open(
      <>
        <input aria-label="Full" defaultValue="abc" />
        <input aria-label="Empty" />
        <textarea aria-label="Note" defaultValue="abc" />
      </>
    );
    press(screen.getByLabelText('Full'), 'ArrowLeft');
    press(screen.getByLabelText('Note'), 'ArrowLeft');
    expect(back).not.toHaveBeenCalled();
    press(screen.getByLabelText('Empty'), 'ArrowLeft');
    expect(back).toHaveBeenCalledTimes(1);
    press(screen.getByLabelText('Full'), 'Escape');
    expect(back).toHaveBeenCalledTimes(2);
  });

  it('left never leaves what is being filled in, or something that uses arrows', () => {
    const { back, press } = open(
      <>
        <form>
          <input aria-label="Name" />
          <input aria-label="About" defaultValue="mine" />
          <button type="submit">Save</button>
        </form>
        <select aria-label="Pick" />
        <input type="number" aria-label="Days" />
        <input type="radio" aria-label="One" />
      </>
    );
    for (const name of ['Name', 'Pick', 'Days', 'One'])
      press(screen.getByLabelText(name), 'ArrowLeft');
    press(screen.getByText('Save'), 'ArrowLeft');
    expect(back).not.toHaveBeenCalled();
  });

  it('left goes back from a form nothing was typed in', () => {
    const { back, press } = open(
      <form>
        <input aria-label="Name" />
        <input type="checkbox" aria-label="Same color" />
      </form>
    );
    press(screen.getByLabelText('Name'), 'ArrowLeft');
    press(screen.getByLabelText('Same color'), 'ArrowLeft');
    expect(back).toHaveBeenCalledTimes(2);
  });

  it('left with another key, held down, or while a word is composed does nothing', () => {
    const { back, press } = open(null);
    for (const init of [
      { altKey: true },
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      press(title(), 'ArrowLeft', init);
    }
    press(title(), 'Escape', { isComposing: true });
    expect(back).not.toHaveBeenCalled();
  });

  it('a menu over the screen is closed first', () => {
    const close = vi.fn();
    const { back, press } = open(
      <Menu open onClose={close} items={[{ id: 'a', label: 'Copy', onSelect: vi.fn() }]} />
    );
    press(screen.getByRole('menuitem'), 'ArrowLeft');
    press(screen.getByRole('menuitem'), 'Escape');
    expect(close).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
  });

  it('left keeps tags chosen but not added yet; Escape leaves', () => {
    const { back, press } = open(<input aria-label="Tags" />, { unsaved: true });
    press(screen.getByLabelText('Tags'), 'ArrowLeft');
    press(title(), 'ArrowLeft');
    expect(back).not.toHaveBeenCalled();
    press(title(), 'Escape');
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('screens that had their own', () => {
  it('Escape on the title of the tag editor goes back once', () => {
    const back = vi.fn();
    const t = fakeTransport({ 'tags.list': { tags: [] } });
    render(<TagEditorScreen transport={t.transport} allTags={[]} onBack={back} onDone={vi.fn()} />);
    fireEvent.keyDown(title(), { key: 'Escape' });
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
    expect(back).toHaveBeenCalledTimes(2);
  });

  it('left goes back from Add tags until a tag is chosen', () => {
    const back = vi.fn();
    const t = fakeTransport({ 'tags.list': { tags: [] }, 'tags.suggestForPage': [] });
    const target = { url: 'https://a.test/', title: 'A', tags: [] };
    render(
      <TagPickerScreen
        transport={t.transport}
        targets={[target] as never}
        onBack={back}
        onDone={vi.fn()}
      />
    );
    const field = screen.getByLabelText('Tags');
    fireEvent.keyDown(field, { key: 'ArrowLeft' });
    expect(back).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: 'work,' } });
    fireEvent.keyDown(field, { key: 'ArrowLeft' });
    expect(back).toHaveBeenCalledTimes(1);
  });
});
