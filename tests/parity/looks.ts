/**
 * The same look, whatever the sample data. `compare` wants the same screen twice; the finished
 * screens show the prototype's made-up tabs on one side and the test page's on the other. Here only
 * what both sides show is held against each other, word by word: its style, its size, its place on
 * its line, the space to the line above, and every box, icon and control around or beside it. The
 * measuring, the tolerances and the way a difference is written are the engine's own.
 */
import {
  apart,
  BOX_TOLERANCE,
  type Box,
  type Difference,
  type Part,
  type Snapshot,
  sameStyle,
} from './compare';

interface Line {
  words: Part[];
  top: number;
  bottom: number;
}
interface Pair {
  text: string;
  a: Part;
  b: Part;
  /** Which line it is on, on each side, and its place in all the words. */
  la: number;
  lb: number;
  i: number;
  j: number;
}

const middle = (b: Box) => b.y + b.h / 2;
const right = (b: Box) => b.x + b.w;
const near = (a: number, b: number) => Math.abs(a - b) <= BOX_TOLERANCE;
/** Shadows and lines without any color, as the old interface's buttons leave behind: nothing is painted. */
const LAYER = 'rgba\\(\\d+,\\d+,\\d+,0\\)(?: -?[\\d.]+(?:px)?)+(?: inset)?';
const NO_LINE = /^[\d.]+px \w+ rgba\(\d+,\d+,\d+,0\)(?: \/ none)*$/;
const TRANSPARENT = new RegExp(`^${LAYER}(?:, ${LAYER})*$`);
/** One drawing can be written into a `url()` in several ways: escaped or not, either quote. */
const drawn = (value: string) =>
  value
    .replace(TRANSPARENT, 'none')
    .replace(NO_LINE, 'none')
    .replace(/url\("(.*?)"\)/g, (_, url: string) => {
      let plain = url;
      try {
        plain = decodeURIComponent(url);
      } catch {
        // Not escaped.
      }
      return `url(${plain.replace(/\\?["']/g, "'").replace(/\s+/g, ' ')})`;
    });
const textOf = (p: Part) => p.name.replace(/^word “|”$/g, '');

/** The words as the eye reads them: a line is what stands at one height, whatever its letter size. */
function linesOf(paint: Part[]): Line[] {
  const lines: Line[] = [];
  const words = paint
    .filter((p) => p.name.startsWith('word “'))
    .sort((a, b) => middle(a.box) - middle(b.box));
  for (const w of words) {
    const last = lines.at(-1);
    const m = middle(w.box);
    if (last && m < last.bottom && m > last.top && w.box.y < (last.top + last.bottom) / 2) {
      last.words.push(w);
    } else lines.push({ words: [w], top: w.box.y, bottom: w.box.y + w.box.h });
  }
  for (const l of lines) l.words.sort((a, b) => a.box.x - b.box.x);
  return lines;
}

/** Longest common run of words, in reading order. */
function pairUp(left: Line[], right: Line[]): Pair[] {
  const flat = (lines: Line[]) => lines.flatMap((l, n) => l.words.map((w) => ({ w, n })));
  const a = flat(left);
  const b = flat(right);
  const t = (x: { w: Part }) => textOf(x.w);
  const cols = b.length + 1;
  const len = new Uint16Array((a.length + 1) * cols);
  // Words that follow each other on both sides count a little more: a lone “the” finds its own.
  const score = (i: number, j: number) =>
    2 +
    (i > 0 && j > 0 && t(a[i - 1] as never) === t(b[j - 1] as never) ? 1 : 0) +
    (a[i + 1] && b[j + 1] && t(a[i + 1] as never) === t(b[j + 1] as never) ? 1 : 0);
  const at = (i: number, j: number) => len[i * cols + j] ?? 0;
  const same = (i: number, j: number) => t(a[i] as never) === t(b[j] as never);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      len[i * cols + j] = Math.max(
        at(i + 1, j),
        at(i, j + 1),
        same(i, j) ? at(i + 1, j + 1) + score(i, j) : 0
      );
  const out: Pair[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const [x, y] = [a[i] as (typeof a)[0], b[j] as (typeof b)[0]];
    if (same(i, j) && at(i, j) === at(i + 1, j + 1) + score(i, j)) {
      out.push({ text: textOf(x.w), a: x.w, b: y.w, la: x.n, lb: y.n, i, j });
      i++;
      j++;
    } else if (at(i, j) === at(i + 1, j)) i++;
    else j++;
  }
  return out;
}

const holds = (box: Box, inner: Box) => {
  const x = inner.x + inner.w / 2;
  const y = middle(inner);
  return x >= box.x && x <= right(box) && y >= box.y && y <= box.y + box.h;
};

/** The nearest word to the left (-1) or right (1) on the same line, whatever it says. */
const beyond = (line: Line, w: Part, by: 1 | -1) => line.words[line.words.indexOf(w) + by];

/**
 * Leaves out words that only happen to be on both sides: “to” in two unrelated sentences. Kept are
 * runs of three words or more, and shorter ones that stand by themselves on both sides: a label.
 */
function settled(pairs: Pair[], lines: readonly [Line[], Line[]]): Pair[] {
  const apart = (line: Line, w: Part, by: 1 | -1) => {
    const other = beyond(line, w, by);
    if (!other) return true;
    const gap = by > 0 ? other.box.x - right(w.box) : w.box.x - right(other.box);
    return gap > 6;
  };
  const runs: Pair[][] = [];
  for (const p of pairs) {
    const last = runs.at(-1)?.at(-1);
    if (last && last.i === p.i - 1 && last.j === p.j - 1) runs.at(-1)?.push(p);
    else runs.push([p]);
  }
  return runs
    .filter((run) => {
      if (run.length > 2) return true;
      const [first, last] = [run[0] as Pair, run.at(-1) as Pair];
      return (
        apart(lines[0][first.la] as Line, first.a, -1) &&
        apart(lines[1][first.lb] as Line, first.b, -1) &&
        apart(lines[0][last.la] as Line, last.a, 1) &&
        apart(lines[1][last.lb] as Line, last.b, 1)
      );
    })
    .flat();
}

export interface Looks {
  found: Difference[];
  /** The words both sides show, in order: what was compared. */
  shared: string[];
}

export function compareLooks(expected: Snapshot, actual: Snapshot): Looks {
  // In the prototype a screen can lie over a page. What it covers is not part of the screen.
  const under = (expected.paint ?? []).filter((p) => p.style.covered === 'yes');
  const seenThere = (expected.paint ?? []).filter(
    (p) => !under.some((u) => u === p || (p.name === 'tab stop' && apart(u.box, p.box) < 2))
  );
  const paint = [seenThere, actual.paint ?? []] as const;
  const lines = [linesOf(paint[0]), linesOf(paint[1])] as const;
  const pairs = settled(pairUp(lines[0], lines[1]), lines);
  const frames = [expected, actual].map((s) => s.parts.find((p) => p.name === s.root)?.box);
  const [fa, fb] = frames as [Box, Box];
  const out: Difference[] = [];
  const seen = new Set<string>();
  const add = (d: Difference) => {
    const key = JSON.stringify([d.kind, d.part, d.property, d.expected, d.actual]);
    // The same thing said by each word of a sentence is one difference.
    if (!seen.has(key)) out.push(d);
    seen.add(key);
  };
  const num = (n: number) => `${Math.round(n * 10) / 10}`;
  const place = (part: string, property: string, a: number, b: number, at: Box) => {
    if (!near(a, b)) add({ kind: 'box', part, property, expected: num(a), actual: num(b), at });
  };
  const styles = (part: string, a: Part, b: Part) => {
    for (const property of new Set([...Object.keys(a.style), ...Object.keys(b.style)])) {
      const [x, y] = [drawn(a.style[property] ?? ''), drawn(b.style[property] ?? '')];
      if (!sameStyle(x, y))
        add({ kind: 'style', part, property, expected: x, actual: y, at: b.box });
    }
  };
  /** Where a thing stands: from the left, or from the right for what is pushed there. */
  const across = (part: string, a: Box, b: Box, gapA?: number, gapB?: number) => {
    if (near(a.x, b.x) || near(fa.w - right(a), fb.w - right(b))) return;
    if (gapA !== undefined && gapB !== undefined && near(gapA, gapB)) return;
    place(part, 'x', a.x, b.x, b);
  };
  /** The run of shared words a word is in: names a difference by more than “the”. */
  const phrase = (p: Pair) => {
    const run = pairs.filter((q) => q.la === p.la && q.lb === p.lb);
    return `“${run
      .slice(0, 5)
      .map((q) => q.text)
      .join(' ')}”`;
  };

  if (['dialog', 'page'].includes(expected.root ?? '')) {
    place('frame', 'width', fa.w, fb.w, fb);
    place('frame', 'height', fa.h, fb.h, fb);
  }

  /** Cut off where the frame ends: how high it is depends on what is above it. */
  const cut = (b: Box, f: Box) => b.y + b.h > f.y + f.h - 30;
  /** From the left of the smallest thing around a word, where there is one: a button, a row. */
  const inset = (side: 0 | 1, w: Part) => {
    const around = paint[side]
      .filter(
        (p) => (p.name === 'box' || p.name === 'tab stop') && p.box.h < 60 && holds(p.box, w.box)
      )
      .sort((a, b) => a.box.w - b.box.w)[0];
    return around && w.box.x - around.box.x;
  };

  pairs.forEach((p, n) => {
    const before = pairs[n - 1];
    const name = phrase(p);
    styles(name, p.a, p.b);
    const word = `word ${name}`;
    place(word, 'width', p.a.box.w, p.b.box.w, p.b.box);
    // Other data to the left moves a word; the space between the two stays.
    const prior = [
      beyond(lines[0][p.la] as Line, p.a, -1),
      beyond(lines[1][p.lb] as Line, p.b, -1),
    ] as const;
    const follows = before?.i === p.i - 1 && before.j === p.j - 1;
    // Words before it that only one side has can break a sentence at another word.
    const [ia, ib] = [inset(0, p.a), inset(1, p.b)];
    const inPlace = ia !== undefined && ib !== undefined && near(ia, ib);
    // In a button that is wider for its other words, it still starts where it should.
    if (inPlace && !near(p.a.box.x, p.b.box.x) && ia < 40) {
      // Its box is held against the other side's below, if it has the same words.
    } else if (!!prior[0] === !!prior[1] || (follows && before?.la === p.la && before.lb === p.lb))
      across(
        word,
        p.a.box,
        p.b.box,
        prior[0] && p.a.box.x - right(prior[0].box),
        prior[1] && p.b.box.x - right(prior[1].box)
      );
    // The space above, where the same line is above it on both sides.
    if (cut(p.a.box, fa) || cut(p.b.box, fb)) return;
    if (!before) place(word, 'from the top', middle(p.a.box), middle(p.b.box), p.b.box);
    else if (before.la === p.la - 1 && before.lb === p.lb - 1)
      place(
        name,
        `below ${phrase(before)}`,
        middle(p.a.box) - middle(before.a.box),
        middle(p.b.box) - middle(before.b.box),
        p.b.box
      );
  });

  // What scrolls fades out at its bottom edge: one such area on each side, down to the same place.
  const isFade = (p: Part) =>
    p.name === 'box' && /^linear-gradient/.test(p.style.mask ?? '') && p.box.h > 100;
  const fades = paint.map((side) => side.filter(isFade));
  if (!!fades[0]?.length !== !!fades[1]?.length)
    add({
      kind: 'count',
      part: 'fade at the bottom',
      expected: `${fades[0]?.length}`,
      actual: `${fades[1]?.length}`,
      at: fb,
    });
  else if (fades[0]?.[0] && fades[1]?.[0]) {
    const [a, b] = [fades[0][0], fades[1][0]];
    styles('fade at the bottom', a, b);
    place(
      'fade at the bottom',
      'from the bottom',
      fa.h - a.box.y - a.box.h,
      fb.h - b.box.y - b.box.h,
      b.box
    );
  }

  // A plain area in the frame's own color cannot be seen.
  const ground = [expected, actual].map(
    (_, side) =>
      paint[side as 0 | 1].find((p) => p.name === 'box' && p.box.w === frames[side]?.w)?.style
        .background
  );
  const hidden = (side: 0 | 1, p: Part) =>
    p.name === 'box' &&
    p.style.background === ground[side] &&
    ['backgroundImage', 'border', 'shadow', 'mask'].every((k) => p.style[k] === 'none');
  const size = (part: string, a: Box, b: Box) => {
    place(part, 'width', a.w, b.w, b);
    if (!cut(a, fa) && !cut(b, fb)) place(part, 'height', a.h, b.h, b);
  };

  const shownWords = pairs.map((p) => p.text).join(' ');
  const kinds = /^(icon|control|image|::before|::after)$/;
  const wordless: [Part[], Part[]] = [[], []];
  const holders = ([0, 1] as const).map((side) => {
    const words = lines[side].flatMap((l) => l.words);
    const by = new Map<string, Part[]>();
    for (const p of paint[side]) {
      if (kinds.test(p.name)) wordless[side].push(p);
      if ((p.name !== 'box' && p.name !== 'tab stop') || isFade(p) || hidden(side, p)) continue;
      const held = words.filter((w) => holds(p.box, w.box)).map(textOf);
      if (!held.length) wordless[side].push(p);
      else {
        const key = `${p.name}|${held.join(' ')}`;
        by.set(key, [...(by.get(key) ?? []), p]);
      }
    }
    return by;
  }) as [Map<string, Part[]>, Map<string, Part[]>];
  const label = (w: Part) => `${w.name}|${w.label}`;
  const nameOf = (what: string, where: string) => {
    const [kind, shape] = what.split('|') as [string, string];
    return `${kind}${shape ? ` ${shape.slice(0, 40)}` : ''} ${where}`;
  };
  /** The same number of each kind, in the same order, each like its other. */
  const things = (a: Part[], b: Part[], where: string, from: readonly [number, number]) => {
    const order = (x: Part, y: Part) => x.box.x - y.box.x || y.box.w - x.box.w;
    const checked = ([a, b] as const).map((side) =>
      side.filter((p) => p.name === 'control').map((p) => p.style.checked)
    );
    // On in one and off in the other is other data.
    const other = checked[0]?.length === checked[1]?.length && `${checked[0]}` !== `${checked[1]}`;
    for (const what of new Set([...a, ...b].map(label))) {
      const x = a.filter((w) => label(w) === what).sort(order);
      const y = b.filter((w) => label(w) === what).sort(order);
      const part = nameOf(what, where);
      if (x.length !== y.length && other) continue;
      if (x.length !== y.length) {
        const there = (x.length > y.length ? x : y)[0] as Part;
        add({ kind: 'count', part, expected: `${x.length}`, actual: `${y.length}`, at: there.box });
        continue;
      }
      x.forEach((v, n) => {
        const w = y[n] as Part;
        if (!other) styles(part, v, w);
        size(part, v.box, w.box);
        across(part, v.box, w.box);
        place(part, 'from its line', middle(v.box) - from[0], middle(w.box) - from[1], w.box);
      });
    }
  };

  // Every painted box or place to press that holds exactly the same words on both sides.
  const times = (side: 0 | 1, words: string) =>
    ` ${lines[side].flatMap((l) => l.words.map(textOf)).join('  ')} `.split(
      ` ${words.replaceAll(' ', '  ')} `
    ).length - 1;
  for (const key of new Set([...holders[0].keys(), ...holders[1].keys()])) {
    const [kind, words] = key.split(/\|(.*)/s) as [string, string];
    // Words only one side has are other data, or another text: not a matter of looks.
    if (!` ${shownWords} `.includes(` ${words} `)) continue;
    const a = holders[0].get(key) ?? [];
    const b = holders[1].get(key) ?? [];
    const part = `${kind} “${words.split(' ').slice(0, 6).join(' ')}”`;
    // A list with more rows on one side has more of them.
    if (a.length !== b.length && times(0, words) === times(1, words)) {
      const there = (a.length > b.length ? a : b)[0] as Part;
      // The frame itself is always there. It holds all the words, so other data changes its name.
      const frame = a.length > b.length ? fa : fb;
      if (there.box.w === frame.w && there.box.h === frame.h) continue;
      add({ kind: 'count', part, expected: `${a.length}`, actual: `${b.length}`, at: there.box });
      continue;
    }
    a.slice(0, b.length).forEach((p, n) => {
      const q = b[n] as Part;
      styles(part, p, q);
      size(part, p.box, q.box);
      const first = ([0, 1] as const).map((side) =>
        lines[side].flatMap((l) => l.words).find((w) => holds((side ? q : p).box, w.box))
      );
      // The words in it have been held against each other already.
      across(
        part,
        p.box,
        q.box,
        first[0] && first[0].box.x - p.box.x,
        first[1] && first[1].box.x - q.box.x
      );
      if (kind !== 'box' || p.box.h > 200) return;
      const within = (side: 0 | 1, box: Box) =>
        wordless[side].filter(
          (w) =>
            holds(box, w.box) &&
            !lines[side].some((l) => middle(w.box) > l.top - 1 && middle(w.box) < l.bottom + 1)
        );
      things(within(0, p.box), within(1, q.box), `in “${words}”`, [middle(p.box), middle(q.box)]);
    });
  }

  // Icons, switches, fields and boxes without words, beside a line whose words are all shared.
  const met = new Set<string>();
  const kept = new Set(pairs.map((p) => p.a));
  for (const p of pairs) {
    const key = `${p.la} ${p.lb}`;
    if (met.has(key)) continue;
    met.add(key);
    const [la, lb] = [lines[0][p.la] as Line, lines[1][p.lb] as Line];
    if (!la.words.every((w) => kept.has(w))) continue;
    const at = [middle(p.a.box), middle(p.b.box)] as const;
    // Its neighbors on the same line of other data are not this line's.
    if (lb.words.length > la.words.length + 1) continue;
    const beside = (side: 0 | 1) =>
      wordless[side].filter(
        (w) => at[side] >= w.box.y - 1 && at[side] <= w.box.y + w.box.h + 1 && w.box.h < 60
      );
    things(beside(0), beside(1), `beside ${phrase(p)}`, at);
  }
  return { found: out, shared: pairs.map((p) => p.text) };
}
