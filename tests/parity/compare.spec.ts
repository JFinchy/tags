import { expect, test } from '@playwright/test';
import { applyAllowed, checkAllowed, compare, type Part, type Snapshot } from './compare';

const part = (over: Partial<Part> = {}): Part => ({
  name: 'row',
  text: 'Inbox',
  label: '',
  box: { x: 8, y: 80, w: 700, h: 36 },
  style: { color: 'rgba(10,10,10,255)', borderRadius: '9px 9px 9px 9px' },
  ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  words: 'Inbox Docs',
  rows: ['Inbox', 'Docs'],
  focus: { part: 'search-input', name: 'Search' },
  highlight: 'Inbox',
  selected: [],
  parts: [part()],
  ...over,
});
const kinds = (a: Snapshot, b: Snapshot) => compare(a, b).map((d) => d.kind);

test('a box may be off by 1 px in any direction, not by 2', () => {
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    const moved = (by: number) =>
      snap({ parts: [part({ box: { ...part().box, [key]: part().box[key] + by } })] });
    expect(kinds(snap(), moved(1)), key).toEqual([]);
    expect(kinds(snap(), moved(-1)), key).toEqual([]);
    expect(kinds(snap(), moved(1.5)), key).toEqual(['box']);
    expect(kinds(snap(), moved(-2)), key).toEqual(['box']);
  }
});

test('color rounding passes; another color, corner or a missing property fails', () => {
  const styled = (style: Record<string, string>) => snap({ parts: [part({ style })] });
  const base = part().style;
  expect(kinds(snap(), styled({ ...base, color: 'rgba(11,10,12,255)' }))).toEqual([]);
  expect(kinds(snap(), styled({ ...base, color: 'rgba(20,10,10,255)' }))).toEqual(['style']);
  expect(kinds(snap(), styled({ ...base, borderRadius: '8px 9px 9px 9px' }))).toEqual(['style']);
  expect(kinds(snap(), styled({ color: 'rgba(10,10,10,255)' }))).toEqual(['style']);
  // A color inside a longer value is compared the same way.
  const shadow = (n: number) => styled({ ...base, shadow: `rgba(${n},0,0,255) 0px 1px` });
  expect(kinds(shadow(10), shadow(12))).toEqual([]);
  expect(kinds(shadow(10), shadow(30))).toEqual(['style']);
});

test('words, order, focus, highlight, selection and count are each caught', () => {
  expect(kinds(snap(), snap({ words: 'Inbox Doc' }))).toEqual(['words']);
  expect(kinds(snap(), snap({ rows: ['Docs', 'Inbox'] }))).toEqual(['rows']);
  expect(kinds(snap(), snap({ focus: { part: 'row', name: 'Search' } }))).toEqual(['focus']);
  expect(kinds(snap(), snap({ focus: { part: 'search-input', name: 'Find' } }))).toEqual(['focus']);
  expect(kinds(snap(), snap({ highlight: 'Docs' }))).toEqual(['highlight']);
  expect(kinds(snap(), snap({ selected: ['Docs'] }))).toEqual(['selected']);
  expect(kinds(snap(), snap({ parts: [] }))).toEqual(['count']);
  expect(kinds(snap(), snap({ parts: [part(), part()] }))).toEqual(['count']);
  expect(kinds(snap(), snap({ parts: [part(), part({ name: 'badge' })] }))).toEqual(['count']);
});

const entry = {
  scenario: 's',
  kind: 'box' as const,
  part: 'row[0]',
  expected: 'a',
  actual: 'b',
  reason: 'why',
  ticket: 'tags-ab12',
  approved: '2026-12-24',
};

test('a difference needs both values, a reason, a ticket and the user’s OK', () => {
  expect(() => checkAllowed([entry])).not.toThrow();
  expect(() => checkAllowed([{ ...entry, approved: true }])).not.toThrow();
  // Something only one side has: the other value is empty, and still written.
  expect(() => checkAllowed([{ ...entry, expected: '' }])).not.toThrow();
  for (const bad of [
    { expected: undefined },
    { actual: undefined },
    { reason: '' },
    { reason: '  ' },
    { ticket: undefined },
    { ticket: 'later' },
    { approved: false },
    { approved: '' },
    { approved: undefined },
    { scenario: '' },
    { kind: 'fingerprint' as const },
    { kind: 'expect' as const },
    { kind: 'stale' as const },
  ])
    expect(() => checkAllowed([{ ...entry, ...bad }]), JSON.stringify(bad)).toThrow();
});

test('an allowed difference covers one scenario, kind, part, property and pair of values', () => {
  const box = { kind: 'box' as const, part: 'row[0]', expected: 'a', actual: 'b' };
  expect(applyAllowed('s', [box], [entry]).left).toEqual([]);
  expect(applyAllowed('other', [box], [entry]).left).toEqual([box]);
  for (const over of [{ part: 'row[1]' }, { expected: 'x' }, { actual: 'x' }]) {
    const other = { ...box, ...over };
    expect(applyAllowed('s', [other], [entry]).left).toEqual([other]);
  }
  const style = { ...box, kind: 'style' as const, property: 'color' };
  expect(applyAllowed('s', [style], [{ ...entry, kind: 'style' }]).left).toEqual([style]);
  // Leaving the part out is not a wildcard.
  expect(applyAllowed('s', [box], [{ ...entry, part: undefined }]).left).toEqual([box]);
});

test('an entry that matches nothing where it applies is reported as unused', () => {
  const dark = { size: 'dialog' as const, theme: 'dark' as const };
  const only = { ...entry, theme: 'light' as const };
  expect(applyAllowed('s', [], [entry], dark).unused).toEqual([entry]);
  expect(applyAllowed('s', [], [only], dark).unused).toEqual([]);
  expect(applyAllowed('s', [], [{ ...entry, size: 'page' }], dark).unused).toEqual([]);
  const box = { kind: 'box' as const, part: 'row[0]', expected: 'a', actual: 'b' };
  expect(applyAllowed('s', [box], [only], dark).left).toEqual([box]);
});

test('every changed word is reported, not only the first', () => {
  const found = compare(snap({ words: 'a b c d e' }), snap({ words: 'a x c d y' }));
  expect(found).toEqual([{ kind: 'words', expected: 'b e', actual: 'x y' }]);
});
