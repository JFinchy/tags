// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TagSuggest, type TagSuggestProps } from './TagSuggest';
import { rankTags, slip, type TagOption } from './tag-rank';

afterEach(cleanup);
const tag = (name: string, count = 1, near?: TagOption['near']): TagOption => ({
  name,
  count,
  color: 'blue',
  near,
});
const none = new Set<string>();
const names = (tags: TagOption[], q: string, used = none) =>
  rankTags(tags, q, used).map((t) => t.name);

describe('which tags are offered', () => {
  it('keeps the tags of other workspaces back until their name is typed', () => {
    const away = { ...tag('recipes', 99), outside: 'Client' };
    const tags = [away, tag('records', 1)];
    expect(names(tags, '')).toEqual(['records']);
    expect(names(tags, 'rec')).toEqual(['records', 'recipes']);
    expect(rankTags(tags, 'recipes', none)[0]).toMatchObject({ why: 'not in Client' });
  });

  it('puts the exact name first, then starts, word starts, middles, slips, meanings', () => {
    const tags = [
      tag('article', 99),
      tag('raed', 98),
      tag('thread', 97),
      tag('to-read', 96),
      tag('reading', 95),
      tag('read', 1),
    ];
    expect(names(tags, 'read')).toEqual([
      'read',
      'reading',
      'to-read',
      'thread',
      'raed',
      'article',
    ]);
  });
  it('orders equals by the same site first, then by use', () => {
    const tags = [tag('ab', 50), tag('ac', 2, { count: 3, site: 'x.com' }), tag('ad', 60)];
    expect(names(tags, 'a')).toEqual(['ac', 'ad', 'ab']);
    expect(rankTags(tags, 'a', none)[0]?.why).toBe('also on x.com');
  });
  it('allows one slip, never two, and none in a short word', () => {
    expect(slip('desgin', 'design')).toBe(true);
    expect(slip('desin', 'design')).toBe(true);
    expect(slip('dezine', 'design')).toBe(false);
    expect(names([tag('car')], 'cat')).toEqual([]);
  });
  it('never offers a tag that is there, and at most six', () => {
    const tags = Array.from({ length: 9 }, (_, i) => tag(`t${i}`));
    expect(names(tags, 't', new Set(['t0']))).toHaveLength(6);
    expect(names(tags, 't', new Set(['t0']))).not.toContain('t0');
  });
});

function setup(props: Partial<TagSuggestProps> & { start?: string } = {}) {
  const onTake = vi.fn();
  const outer = vi.fn();
  const { start = '', ...rest } = props;
  function Host({ tags }: { tags: readonly TagOption[] }) {
    const [value, setValue] = useState(start);
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the panel around it
      <div onKeyDown={outer}>
        <TagSuggest
          kind="draft"
          ariaLabel="Tags"
          onTake={onTake}
          {...rest}
          tags={tags}
          value={value}
          onChange={setValue}
        />
      </div>
    );
  }
  const tags = props.tags ?? [tag('design', 9), tag('desk', 3), tag('work', 5)];
  const view = render(<Host tags={tags} />);
  const field = screen.getByRole('combobox') as HTMLInputElement;
  return {
    onTake,
    outer,
    field,
    type: (value: string) =>
      fireEvent.change(field, { target: { value, selectionStart: value.length } }),
    key: (key: string, more = {}) => fireEvent.keyDown(field, { key, ...more }),
    options: () => screen.queryAllByRole('option').map((o) => o.textContent),
    again: (next: TagOption[]) => view.rerender(<Host tags={next} />),
  };
}

describe('the tag field', () => {
  it('says which suggestion the keys are on to a screen reader', () => {
    const f = setup();
    f.type('des');
    expect(f.field.getAttribute('aria-expanded')).toBe('true');
    const on = () => document.getElementById(f.field.getAttribute('aria-activedescendant') ?? '');
    expect(on()?.textContent).toContain('design');
    f.key('ArrowDown');
    expect(on()?.textContent).toContain('desk');
    expect(on()?.getAttribute('aria-selected')).toBe('true');
    f.key('ArrowDown');
    f.key('ArrowDown');
    expect(on()?.textContent).toContain('design');
  });
  it('Enter takes the suggestion; the caller does not see that key', () => {
    const f = setup();
    f.type('des');
    f.key('Enter');
    expect(f.onTake.mock.calls).toEqual([['design']]);
    expect(f.outer).not.toHaveBeenCalled();
    expect(f.field.value).toBe('');
    f.key('Enter');
    expect(f.outer).toHaveBeenCalledTimes(1);
  });
  it('Escape closes only the list, and the next one goes to the panel', () => {
    const f = setup();
    f.type('des');
    f.key('Escape');
    expect(f.options()).toEqual([]);
    expect(f.field.value).toBe('des');
    expect(f.outer).not.toHaveBeenCalled();
    f.key('Escape');
    expect(f.outer).toHaveBeenCalledTimes(1);
  });
  it('leaves Shift+Tab, and keys while composing, alone', () => {
    const f = setup();
    f.type('des');
    f.key('Tab', { shiftKey: true });
    f.key('Enter', { isComposing: true });
    expect(f.onTake).not.toHaveBeenCalled();
  });
  it('a comma keeps what was typed, not what is suggested', () => {
    const f = setup();
    f.type('des,');
    expect(f.onTake.mock.calls).toEqual([['des']]);
  });
  it('a pasted list gives each tag once and keeps the unfinished end', () => {
    const f = setup({ used: ['work'] });
    f.type('#One, two, ONE, work, , thr');
    expect(f.onTake).toHaveBeenCalledTimes(2);
    expect(f.onTake.mock.calls.flat().map((n) => n.toLowerCase())).toEqual(['one', 'two']);
    expect(f.field.value).toBe('thr');
  });
  it('offers a new tag only when none has that name', () => {
    const f = setup();
    f.type('desi');
    expect(f.options().at(-1)).toBe('New tag #desi');
    f.type('DESIGN');
    expect(f.options().some((o) => o?.startsWith('New tag'))).toBe(false);
  });
  it('offers nothing new for a tag the page has', () => {
    const f = setup({ used: ['Design'] });
    f.type('design');
    expect(f.options()).toEqual([]);
  });
  it('refuses a name nested too deep', () => {
    const f = setup({ tags: [] });
    f.type('a/b/c/d/e/f/g/h/i/j');
    expect(f.options()).toEqual([]);
  });
  it('shows a name with markup in it as text', () => {
    const f = setup({ tags: [tag('<b>bold</b>')] });
    f.type('bold');
    expect(document.querySelector('.sug bdi b')).toBeNull();
    expect(f.options()[0]).toContain('<b>bold</b>');
  });
  it('fills in once the tags arrive after typing', () => {
    const f = setup({ tags: [] });
    f.type('des');
    f.again([tag('design')]);
    expect(f.options()[0]).toContain('design');
  });
  it('in a list changes only the word at the cursor', () => {
    const f = setup({ kind: 'list', start: 'work, , news' });
    fireEvent.change(f.field, { target: { value: 'work, des, news' } });
    f.field.setSelectionRange(9, 9);
    fireEvent.select(f.field);
    f.key('Enter');
    expect(f.field.value).toBe('work, design, news');
  });
  it('in a list never offers a tag that is in it, also while typing it again', () => {
    const f = setup({ kind: 'list', start: 'design, ' });
    f.type('design, des');
    expect(f.options().some((o) => o?.includes('desk'))).toBe(true);
    expect(f.options().some((o) => o?.includes('design'))).toBe(false);
    f.type('design, design');
    expect(f.options()).toEqual([]);
  });
  it('a click takes one without the field losing the keyboard', () => {
    const f = setup();
    f.type('des');
    const second = screen.getAllByRole('option')[1] as HTMLElement;
    expect(fireEvent.mouseDown(second)).toBe(false);
    fireEvent.click(second);
    expect(f.onTake.mock.calls).toEqual([['desk']]);
  });
});
