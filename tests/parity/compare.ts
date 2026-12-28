/** Pure comparison of two measured screens. No browser here. */
import type { Size, Theme } from './scenario';

export const BOX_TOLERANCE = 1;
/** Rounding between two ways of writing one color. */
const COLOR_TOLERANCE = 2;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Part {
  name: string;
  text: string;
  label: string;
  box: Box;
  style: Record<string, string>;
}

export interface Snapshot {
  words: string;
  rows: string[];
  focus: { part: string; name: string };
  highlight: string;
  selected: string[];
  parts: Part[];
  /** The part that was measured. */
  root?: string;
  /** The accessibility tree of the root: roles, names and states. */
  aria?: string;
  /** Everything visible, named by what it is: `word “x”`, `icon`, `box`, `::after`. */
  paint?: Part[];
}

export type Kind =
  | 'words'
  | 'rows'
  | 'focus'
  | 'highlight'
  | 'selected'
  | 'count'
  | 'text'
  | 'label'
  | 'box'
  | 'style'
  | 'expect'
  | 'aria'
  | 'fingerprint'
  | 'stale';

export interface Difference {
  kind: Kind;
  /** `name[n]`. */
  part?: string;
  property?: string;
  expected: string;
  actual: string;
  /** Where to frame something that has no part name. */
  at?: Box;
}

export interface Allowed {
  scenario: string;
  kind: Kind;
  part?: string;
  property?: string;
  /** Left out, the entry is for every size, or both themes, and must match in each. */
  size?: Size;
  theme?: Theme;
  /** The exact values approved, as the report prints them. */
  expected: string;
  actual: string;
  reason: string;
  /** The ticket that leaves the difference in. */
  ticket: string;
  /** Written only when the user said yes: the date, or true. */
  approved: string | boolean;
}

const rgba = /^rgba\((\d+),(\d+),(\d+),(\d+)\)$/;
const colorsIn = /rgba\(\d+,\d+,\d+,\d+\)/g;

/** Equal, allowing each color channel inside the value to be off by rounding. */
export function sameStyle(a: string, b: string): boolean {
  if (a === b) return true;
  const ca = a.match(colorsIn);
  const cb = b.match(colorsIn);
  if (!ca || !cb || ca.length !== cb.length) return false;
  if (a.replace(colorsIn, '#') !== b.replace(colorsIn, '#')) return false;
  return ca.every((color, i) => {
    const x = rgba.exec(color)?.slice(1).map(Number) ?? [];
    const y =
      rgba
        .exec(cb[i] ?? '')
        ?.slice(1)
        .map(Number) ?? [];
    return x.length === 4 && x.every((n, j) => Math.abs(n - (y[j] ?? -99)) <= COLOR_TOLERANCE);
  });
}

/** The items only one side has, keeping order (longest common subsequence). */
function diff(a: string[], b: string[]): [string[], string[]] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const len = new Uint16Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      len[i * cols + j] =
        a[i] === b[j]
          ? (len[(i + 1) * cols + j + 1] ?? 0) + 1
          : Math.max(len[(i + 1) * cols + j] ?? 0, len[i * cols + j + 1] ?? 0);
  const gone: string[] = [];
  const came: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (
      j >= b.length ||
      (i < a.length && (len[(i + 1) * cols + j] ?? 0) >= (len[i * cols + j + 1] ?? 0))
    )
      gone.push(a[i++] as string);
    else came.push(b[j++] as string);
  }
  return [gone, came];
}

/**
 * Where elements end is not where words end: a flex row reads as spaced words whatever
 * the gap. A space a person can see moves a painted word, which is compared on its own.
 */
const unspaced = (s: string) => s.replace(/\s+/g, '');

const byName = (parts: Part[]) => {
  const out = new Map<string, Part[]>();
  for (const p of parts) out.set(p.name, [...(out.get(p.name) ?? []), p]);
  return out;
};

const show = (b: Box) => `x ${b.x} y ${b.y} w ${b.w} h ${b.h}`;

export function compare(expected: Snapshot, actual: Snapshot): Difference[] {
  const out: Difference[] = [];
  const whole = (kind: Kind, a: string, b: string) => {
    if (a !== b) out.push({ kind, expected: a, actual: b });
  };
  /** Every change, not only the first: an allowance must not hide the next one. */
  const each = (kind: Kind, a: string, b: string, split: RegExp, join: string) => {
    if (a === b || (kind === 'words' && unspaced(a) === unspaced(b))) return;
    const [gone, came] = diff(a.split(split), b.split(split));
    out.push({ kind, expected: gone.join(join), actual: came.join(join) });
  };
  each('words', expected.words, actual.words, / /, ' ');
  each('aria', expected.aria ?? '', actual.aria ?? '', /\n/, '\n');
  whole('rows', expected.rows.join(' | '), actual.rows.join(' | '));
  whole(
    'focus',
    `${expected.focus.part} “${expected.focus.name}”`,
    `${actual.focus.part} “${actual.focus.name}”`
  );
  whole('highlight', expected.highlight, actual.highlight);
  whole('selected', expected.selected.join(' | '), actual.selected.join(' | '));

  const left = byName(expected.parts);
  const right = byName(actual.parts);
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(name) ?? [];
    const b = right.get(name) ?? [];
    if (a.length !== b.length) {
      out.push({ kind: 'count', part: name, expected: `${a.length}`, actual: `${b.length}` });
    }
    a.slice(0, b.length).forEach((p, i) => {
      const q = b[i] as Part;
      const part = `${name}[${i}]`;
      if (unspaced(p.text) !== unspaced(q.text))
        out.push({ kind: 'text', part, expected: p.text, actual: q.text });
      if (p.label !== q.label)
        out.push({ kind: 'label', part, expected: p.label, actual: q.label });
      if (
        (['x', 'y', 'w', 'h'] as const).some((k) => Math.abs(p.box[k] - q.box[k]) > BOX_TOLERANCE)
      )
        out.push({ kind: 'box', part, expected: show(p.box), actual: show(q.box) });
      for (const property of new Set([...Object.keys(p.style), ...Object.keys(q.style)])) {
        const x = p.style[property] ?? '';
        const y = q.style[property] ?? '';
        if (!sameStyle(x, y)) out.push({ kind: 'style', part, property, expected: x, actual: y });
      }
    });
  }
  comparePaint(expected.paint ?? [], actual.paint ?? [], out);
  return out;
}

export const apart = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h);

/** Unnamed things have no order to trust, so each is paired with the nearest of its kind. */
function comparePaint(expected: Part[], actual: Part[], out: Difference[]) {
  const left = byName(expected);
  const right = byName(actual);
  const off = (p: Part, q: Part) =>
    apart(p.box, q.box) +
    (p.label === q.label ? 0 : 10_000) +
    Object.keys(p.style).filter((k) => !sameStyle(p.style[k] ?? '', q.style[k] ?? '')).length / 100;
  for (const name of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(name) ?? [];
    const rest = [...(right.get(name) ?? [])];
    const done = new Set<Part>();
    const taken = new Set<Part>();
    // Most are the same on both sides; only the others are worth weighing against each other.
    const same = new Map<string, Part[]>();
    for (const q of rest) {
      const key = JSON.stringify(q);
      same.set(key, [...(same.get(key) ?? []), q]);
    }
    for (const p of a) {
      const q = same.get(JSON.stringify(p))?.pop();
      if (!q) continue;
      done.add(p);
      taken.add(q);
    }
    const pairs = a
      .flatMap((p, i) =>
        done.has(p)
          ? []
          : rest.filter((q) => !taken.has(q)).map((q) => ({ p, q, i, far: off(p, q) }))
      )
      .sort((x, y) => x.far - y.far);
    for (const { p, q, i } of pairs) {
      // Another drawing is another icon, not this one changed.
      if (done.has(p) || taken.has(q) || p.label !== q.label) continue;
      done.add(p);
      taken.add(q);
      const part = `${name}[${i}]`;
      if (
        (['x', 'y', 'w', 'h'] as const).some((k) => Math.abs(p.box[k] - q.box[k]) > BOX_TOLERANCE)
      )
        out.push({ kind: 'box', part, expected: show(p.box), actual: show(q.box), at: q.box });
      for (const property of new Set([...Object.keys(p.style), ...Object.keys(q.style)])) {
        const x = p.style[property] ?? '';
        const y = q.style[property] ?? '';
        if (!sameStyle(x, y))
          out.push({ kind: 'style', part, property, expected: x, actual: y, at: q.box });
      }
    }
    const lonely = (from: Part[], used: Set<Part>, missing: boolean) =>
      from.forEach((p, i) => {
        if (used.has(p)) return;
        const what = `${p.label} at ${show(p.box)}`.trim();
        out.push({
          kind: 'count',
          part: `${name}[${missing ? i : a.length + i}]`,
          expected: missing ? what : '',
          actual: missing ? '' : what,
          at: p.box,
        });
      });
    lonely(a, done, true);
    lonely(rest, taken, false);
  }
}

export function checkAllowed(list: Partial<Allowed>[]): asserts list is Allowed[] {
  for (const d of list) {
    const what = `${d.scenario ?? '?'} ${d.kind ?? '?'} ${d.part ?? ''}`.trim();
    if (!d.scenario || !d.kind) throw new Error(`Difference needs a scenario and a kind: ${what}`);
    if (['fingerprint', 'expect', 'stale'].includes(d.kind))
      throw new Error(`A difference of kind “${d.kind}” is never allowed: ${what}`);
    if (typeof d.expected !== 'string' || typeof d.actual !== 'string')
      throw new Error(`Difference needs the exact “expected” and “actual”: ${what}`);
    if (!d.reason?.trim()) throw new Error(`Difference without a reason: ${what}`);
    if (!/^tags-[a-z0-9]+$/.test(d.ticket ?? ''))
      throw new Error(`Difference without a ticket: ${what}`);
    if (d.approved !== true && !(typeof d.approved === 'string' && d.approved.trim()))
      throw new Error(`Difference without the user's OK: ${what}`);
  }
}

/** Take the allowed ones out. `unused` entries apply here and match nothing. */
export function applyAllowed(
  scenario: string,
  found: Difference[],
  list: Partial<Allowed>[],
  env?: { size: Size; theme: Theme }
) {
  checkAllowed(list);
  const mine = list.filter(
    (d) =>
      d.scenario === scenario &&
      (!d.size || d.size === env?.size) &&
      (!d.theme || d.theme === env?.theme)
  );
  const used = new Set<Allowed>();
  const left = found.filter((f) => {
    const hit = mine.find(
      (d) =>
        d.kind === f.kind &&
        d.part === f.part &&
        d.property === f.property &&
        d.expected === f.expected &&
        d.actual === f.actual
    );
    if (hit) used.add(hit);
    return !hit;
  });
  return { left, unused: mine.filter((d) => !used.has(d)) };
}

export const report = (found: Difference[]) =>
  found
    .map(
      (d) =>
        `${d.kind}${d.part ? ` ${d.part}` : ''}${d.property ? ` ${d.property}` : ''}: expected ${d.expected || '(nothing)'}, got ${d.actual || '(nothing)'}`
    )
    .join('\n');
