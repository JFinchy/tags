import type { Box, Part, Snapshot } from './compare';

/**
 * Runs inside the page, so it may use nothing from this file's scope.
 * The same code measures both sides: it only relies on `data-part`, `data-on`
 * (the highlighted row), `aria-selected` and `aria-activedescendant`.
 *
 * `parts` are the named elements. `paint` is everything a person can see, named
 * by what it is and not by how the page is built: each word, icon, filled or
 * bordered box, control and pseudo-element, so an unnamed one cannot slip by.
 */
export function measure(options: { root?: string; parts?: string[] }): Snapshot {
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const visible = (e: Element) =>
    e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    e.getBoundingClientRect().width > 0;
  const shown = (name: string) =>
    [...document.querySelectorAll<HTMLElement>(`[data-part="${name}"]`)].filter(visible);
  const root = options.root ? shown(options.root)[0] : (shown('dialog')[0] ?? shown('page')[0]);
  if (!root) throw new Error(`Nothing on screen to compare: ${options.root ?? 'dialog or page'}`);
  // What floats is read on its own, so where it hangs in the page does not matter: a menu
  // inside its row and one a framework put on the body read the same. So does any other
  // named part outside the frame.
  const floats =
    '[data-part="menu"], [data-part="suggestions"], [data-part="tooltip"], [data-part="message"]';
  const named = [...document.querySelectorAll<HTMLElement>('[data-part]')].filter(visible);
  const loose = named.filter(
    (e) => e !== root && (e.matches(floats) || (!root.contains(e) && !e.contains(root)))
  );
  const place = (e: Element) => e.getBoundingClientRect();
  const layers = [
    root,
    ...loose
      .filter((e) => !loose.some((other) => other !== e && other.contains(e)))
      .sort(
        (a, b) =>
          (a.dataset.part ?? '').localeCompare(b.dataset.part ?? '') ||
          place(a).y - place(b).y ||
          place(a).x - place(b).x
      ),
  ];
  for (const e of document.querySelectorAll('[data-parity-layer]'))
    e.removeAttribute('data-parity-layer');
  layers.forEach((e, i) => {
    if (i) e.setAttribute('data-parity-layer', `${i}`);
  });
  const origin = root.getBoundingClientRect();
  const round = (n: number) => Math.round(n * 100) / 100;

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const paint = canvas.getContext('2d', { willReadFrequently: true });
  if (!paint) throw new Error('No canvas to read colors with');
  const painted = new Map<string, string>();
  /** Any way of writing a color, as the four numbers it paints. Reading one back is slow. */
  const rgba = (color: string) => {
    const known = painted.get(color);
    if (known) return known;
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = '#010203';
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const read = `rgba(${paint.getImageData(0, 0, 1, 1).data.join(',')})`;
    painted.set(color, read);
    return read;
  };
  const colors = (value: string) =>
    value.replace(/(?:rgba?|oklab|oklch|lab|lch|hsla?|color)\([^()]*\)/g, rgba);

  const styleOf = (s: CSSStyleDeclaration) => {
    const border = (['Top', 'Right', 'Bottom', 'Left'] as const).map((side) =>
      s[`border${side}Style`] === 'none' || s[`border${side}Width`] === '0px'
        ? 'none'
        : `${s[`border${side}Width`]} ${s[`border${side}Style`]} ${rgba(s[`border${side}Color`])}`
    );
    const outline = rgba(s.outlineColor);
    return {
      color: rgba(s.color),
      background: rgba(s.backgroundColor),
      backgroundImage: colors(s.backgroundImage),
      fontFamily: s.fontFamily.split(',')[0]?.replace(/["']/g, '').trim() ?? '',
      fontSize: s.fontSize,
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      letterSpacing: s.letterSpacing,
      textDecoration: s.textDecorationLine,
      borderRadius: `${s.borderTopLeftRadius} ${s.borderTopRightRadius} ${s.borderBottomRightRadius} ${s.borderBottomLeftRadius}`,
      border: [...new Set(border)].length === 1 ? (border[0] ?? '') : border.join(' / '),
      outline:
        s.outlineStyle === 'none' || s.outlineWidth === '0px' || outline.endsWith(',0)')
          ? 'none'
          : `${s.outlineWidth} ${s.outlineStyle} ${outline} ${s.outlineOffset}`,
      shadow: colors(s.boxShadow),
      opacity: s.opacity,
      clipPath: s.clipPath,
      mask: s.maskImage === 'none' ? 'none' : colors(s.maskImage),
    };
  };

  const elements = [
    ...new Set(
      layers.flatMap((layer) => [
        ...(layer.matches('[data-part]') ? [layer] : []),
        // What floats inside comes with its own layer, so the order does not depend on where it hangs.
        ...[...layer.querySelectorAll<HTMLElement>('[data-part]')].filter(
          (e) =>
            visible(e) && !layers.some((l) => l !== layer && layer.contains(l) && l.contains(e))
        ),
      ])
    ),
  ];
  const wanted = elements.filter(
    (e) => !options.parts || e === root || options.parts.includes(e.dataset.part ?? '')
  );
  /** An element's words, without what floats inside it: that is read on its own. */
  const textOf = (e: HTMLElement) => {
    const floating = layers.filter((l) => l !== e && e.contains(l));
    const before = floating.map((l) => l.style.visibility);
    for (const l of floating) l.style.visibility = 'hidden';
    const text = e.innerText;
    floating.forEach((l, i) => {
      l.style.visibility = before[i] ?? '';
    });
    return text;
  };
  const labelOf = (e: Element) => {
    const input = e as HTMLInputElement;
    const by = (e.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    return clean(
      [
        clean(by) || e.getAttribute('aria-label'),
        e.getAttribute('data-tip'),
        input.placeholder,
        input.value,
      ]
        // A checkbox's value is always "on", which says nothing.
        .filter((x) => x && !(x === 'on' && input.type === 'checkbox'))
        .join(' · ')
    );
  };
  const title = (row: Element) =>
    clean(
      (row.querySelector<HTMLElement>('[data-part="row-title"]') ?? (row as HTMLElement)).innerText
    );
  const rows = elements
    .filter((e) => e.dataset.part === 'row')
    .map((e) => ({ e, box: e.getBoundingClientRect() }))
    // The order the eye reads, which CSS can make differ from the order in the page.
    .sort((a, b) => Math.round(a.box.y - b.box.y) || a.box.x - b.box.x)
    .map((r) => r.e);

  const active = document.activeElement as HTMLElement | null;
  const focused = active && active !== document.body ? active : null;
  const focusPart = focused?.closest<HTMLElement>('[data-part]')?.dataset.part;
  const pointed = focused?.getAttribute('aria-activedescendant');
  const lit =
    (pointed ? document.getElementById(pointed) : null) ??
    rows.find((r) => r.hasAttribute('data-on'));

  const computed = new Map<Element, CSSStyleDeclaration>();
  const css = (e: Element) => {
    let s = computed.get(e);
    if (!s) {
      s = getComputedStyle(e);
      computed.set(e, s);
    }
    return s;
  };
  const up = (e: Element | null) => {
    const out: Element[] = [];
    for (; e; e = e.parentElement) out.push(e);
    return out;
  };
  const taken = new Map<Element, ReturnType<typeof takenOn>>();
  const inherited = (e: Element) => {
    let all = taken.get(e);
    if (!all) {
      all = takenOn(e);
      taken.set(e, all);
    }
    return all;
  };
  /** What an element takes on from everything around it. */
  const takenOn = (e: Element) => {
    let opacity = 1;
    const filter: string[] = [];
    const turned: string[] = [];
    const lines = new Set<string>();
    for (const a of up(e)) {
      const s = css(a);
      opacity *= Number(s.opacity);
      for (const f of [s.filter, s.backdropFilter]) if (f && f !== 'none') filter.push(f);
      for (const t of [s.rotate, s.transform]) if (t && t !== 'none') turned.push(t);
      if (s.textDecorationLine !== 'none') lines.add(s.textDecorationLine);
    }
    return {
      opacity: `${round(opacity)}`,
      filter: colors(filter.join(' ')) || 'none',
      turned: turned.join(' ') || 'none',
      textDecoration: [...lines].sort().join(' ') || 'none',
    };
  };
  interface Area {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }
  /** What is left of an area after every scrolling or clipping box from `from` up. */
  const clipped = (area: Area, from: Element | null): Area | undefined => {
    let { left, top, right, bottom } = area;
    for (const a of up(from)) {
      if (a === document.body || a === document.documentElement) break;
      const s = css(a);
      if (s.display !== 'contents' && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) {
        const b = a.getBoundingClientRect();
        left = Math.max(left, b.left);
        top = Math.max(top, b.top);
        right = Math.min(right, b.right);
        bottom = Math.min(bottom, b.bottom);
      }
      // These are placed over the page, so nothing above them cuts them.
      if (s.position === 'fixed' || a.matches(':popover-open')) break;
    }
    return right > left && bottom > top ? { left, top, right, bottom } : undefined;
  };
  const boxOf = (a: Area): Box => ({
    x: round(a.left - origin.x),
    y: round(a.top - origin.y),
    w: round(a.right - a.left),
    h: round(a.bottom - a.top),
  });
  /**
   * What the eye meets in the middle of an area: nothing that cannot be seen. A menu or a
   * message lying over something else is where it belongs, and is compared by its place.
   */
  const onTop = (owner: Element, a: Area) => {
    const at = [(a.left + a.right) / 2, (a.top + a.bottom) / 2] as const;
    const meets = (e: Element) =>
      e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !layers.slice(1).some((l) => l.contains(e) && !l.contains(owner));
    // The first hit almost always counts, and asking for the whole stack is slow.
    const first = document.elementFromPoint(...at);
    return first && meets(first) ? first : document.elementsFromPoint(...at).find(meets);
  };
  const covered = (owner: Element, a: Area) => {
    const hit = onTop(owner, a);
    return !hit || owner.contains(hit) || hit.contains(owner) ? 'no' : 'yes';
  };
  const seen: Part[] = [];
  const add = (name: string, area: Area, style: Record<string, string>, label = '') =>
    seen.push({ name, text: '', label, box: boxOf(area), style });

  /** How text that does not fit is ended, where it does not fit. */
  const cutOff = (e: Element) => {
    const box = up(e).find((a) => css(a).overflowX !== 'visible');
    return box && box.scrollWidth > box.clientWidth ? css(box).textOverflow : 'fits';
  };

  const textStyle = (e: Element) => {
    const s = css(e);
    const all = inherited(e);
    return {
      color: rgba(s.webkitTextFillColor || s.color),
      fontFamily: s.fontFamily.split(',')[0]?.replace(/["']/g, '').trim() ?? '',
      fontSize: s.fontSize,
      fontWeight: s.fontWeight,
      fontStyle: s.fontStyle,
      fontVariant: `${s.fontVariantNumeric} ${s.fontVariantCaps}`,
      letterSpacing: s.letterSpacing,
      textTransform: s.textTransform,
      textShadow: colors(s.textShadow),
      textDecoration: all.textDecoration,
      cursor: s.cursor,
      textOverflow: cutOff(e),
      opacity: all.opacity,
      filter: all.filter,
    };
  };

  interface Word {
    text: string;
    area: Area;
    style: Record<string, string>;
    from: Element;
  }
  const words: Word[] = [];
  const readWords = (e: Element) => {
    const nodes = [...e.childNodes];
    for (let i = 0; i < nodes.length; i++) {
      // Text nodes side by side are one run: frameworks split a sentence into many.
      const run: Text[] = [];
      while (nodes[i]?.nodeType === Node.TEXT_NODE) run.push(nodes[i++] as Text);
      if (!run.length) continue;
      const all = run.map((n) => n.data).join('');
      const at = (offset: number): [Text, number] => {
        for (const n of run) {
          if (offset <= n.data.length) return [n, offset];
          offset -= n.data.length;
        }
        throw new Error('Past the end of a text');
      };
      for (const m of all.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(...at(m.index));
        range.setEnd(...at(m.index + m[0].length));
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (!rects.length) continue;
        const area = clipped(
          {
            left: Math.min(...rects.map((r) => r.left)),
            top: Math.min(...rects.map((r) => r.top)),
            right: Math.max(...rects.map((r) => r.right)),
            bottom: Math.max(...rects.map((r) => r.bottom)),
          },
          e
        );
        if (area) words.push({ text: m[0], area, style: textStyle(e), from: e });
      }
    }
  };

  /** Path data and numbers, however they are spaced and written: `11.0,-4` is `11 -4`. */
  const tidy = (value: string | null) =>
    (value ?? '')
      .match(/[a-df-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi)
      ?.map((t) => (Number.isNaN(Number(t)) ? t : `${Number(t)}`))
      .join(' ') ?? '';

  /** The shapes an icon draws, however its markup is written. */
  const shapes = (e: Element): string => {
    // Drawn only where something uses them.
    if (['defs', 'symbol', 'title', 'desc', 'metadata', 'style'].includes(e.tagName)) return '';
    const at = e.getAttribute('transform') ? `@${e.getAttribute('transform')}` : '';
    if (e.tagName === 'use') {
      const id = (e.getAttribute('href') ?? e.getAttribute('xlink:href') ?? '').replace('#', '');
      const target = document.getElementById(id);
      const moved = tidy(`${e.getAttribute('x') ?? 0} ${e.getAttribute('y') ?? 0}`);
      const inside =
        target?.tagName === 'symbol'
          ? [...target.children].map(shapes).join('')
          : target
            ? shapes(target)
            : `use ${id}`;
      return `${moved === '0 0' ? '' : `@${moved}`}${at}${inside}`;
    }
    if (e.tagName === 'g') return `${at}${[...e.children].map(shapes).join('')}`;
    const drawn = ['d', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry']
      .concat('width', 'height')
      .map((a) => [a, tidy(e.getAttribute(a))])
      .filter(([a, v]) => v && !(v === '0' && ['x', 'y', 'cx', 'cy'].includes(a as string)))
      .map(([a, v]) => `${a}=${v}`);
    return `${at}${e.tagName}(${drawn.join(' ')})${[...e.children].map(shapes).join('')}`;
  };

  const boxStyle = (e: Element) => {
    const all = inherited(e);
    const { background, backgroundImage, border, borderRadius, outline, shadow, clipPath, mask } =
      styleOf(css(e));
    return {
      background,
      backgroundImage,
      border,
      borderRadius,
      outline,
      shadow,
      clipPath,
      mask,
      opacity: all.opacity,
      filter: all.filter,
    };
  };

  const paints = (look: Record<string, string>) =>
    !look.background?.endsWith(',0)') ||
    look.backgroundImage !== 'none' ||
    look.border !== 'none' ||
    look.outline !== 'none' ||
    look.shadow !== 'none' ||
    look.mask !== 'none';

  /** Where a placed pseudo-element is; one in the flow is taken to be where its host is. */
  const placed = (e: Element, s: CSSStyleDeclaration, host: Area): Area => {
    if (s.position !== 'absolute' && s.position !== 'fixed') return host;
    const holder = up(e).find((a) => css(a).position !== 'static' || css(a).transform !== 'none');
    const within = s.position === 'absolute' && holder;
    const from = within ? holder.getBoundingClientRect() : { left: 0, top: 0 };
    const px = (value: string) => Number.parseFloat(value) || 0;
    const left =
      from.left + (within ? px(css(holder).borderLeftWidth) : 0) + px(s.left) + px(s.marginLeft);
    const top =
      from.top + (within ? px(css(holder).borderTopWidth) : 0) + px(s.top) + px(s.marginTop);
    const size = (length: string, edges: string[]) =>
      px(length) + (s.boxSizing === 'border-box' ? 0 : edges.reduce((n, v) => n + px(v), 0));
    const w = size(s.width, [s.paddingLeft, s.paddingRight, s.borderLeftWidth, s.borderRightWidth]);
    const h = size(s.height, [
      s.paddingTop,
      s.paddingBottom,
      s.borderTopWidth,
      s.borderBottomWidth,
    ]);
    return { left, top, right: left + w, bottom: top + h };
  };

  const pseudo = (e: Element, which: '::before' | '::after', host: Area) => {
    const s = getComputedStyle(e, which);
    if (s.content === 'none' || s.content === 'normal' || s.display === 'none') return;
    if (s.visibility === 'hidden' || s.opacity === '0') return;
    // Clipped away to nothing, as a tick that is not ticked.
    if (/^inset\(\S+ 100% /.test(s.clipPath)) return;
    const opacity = `${round(Number(s.opacity) * Number(inherited(e).opacity))}`;
    // An empty one that paints is a box like any other: a framework may draw an element.
    if (s.content === '""') {
      const area = clipped(placed(e, s, host), s.position === 'fixed' ? null : e);
      const { background, backgroundImage, border, borderRadius, outline, shadow, clipPath, mask } =
        styleOf(s);
      const look = {
        background,
        backgroundImage,
        border,
        borderRadius,
        outline,
        shadow,
        clipPath,
        mask,
      };
      if (area && paints(look))
        add('box', area, {
          ...look,
          opacity,
          filter: inherited(e).filter,
          covered: covered(e, area),
        });
      return;
    }
    add(
      which,
      host,
      {
        width: s.width,
        height: s.height,
        inset: `${s.top} ${s.right} ${s.bottom} ${s.left}`,
        color: rgba(s.color),
        background: rgba(s.backgroundColor),
        opacity,
        transform: s.transform,
      },
      s.content
    );
  };

  const wantedPaint = (e: Element) =>
    !options.parts ||
    up(e).some((a) => options.parts?.includes((a as HTMLElement).dataset.part ?? ''));
  /** For a part scrolled or clipped out of sight, where there is no paint to compare. */
  const unseenStyle = (e: Element): Record<string, string> => {
    const text = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    let first: Node | null = text.nextNode();
    while (first && !clean(first.textContent)) first = text.nextNode();
    return { ...textStyle(first?.parentElement ?? e), ...boxStyle(e) };
  };
  const parts = wanted.map((e) => {
    const box = e.getBoundingClientRect();
    return {
      name: e.dataset.part ?? '',
      // The frame's words are all the words, which are compared as `words`.
      text: e === root ? '' : clean(textOf(e)),
      label: labelOf(e),
      // The frame is placed by whoever hosts it, so only its size counts.
      box: {
        x: e === root ? 0 : round(box.x - origin.x),
        y: e === root ? 0 : round(box.y - origin.y),
        w: round(box.width),
        h: round(box.height),
      },
      // What shows is compared as paint, however it is built; this is for the rest.
      style: clipped(box, e) ? {} : unseenStyle(e),
    };
  });

  // The whole page, so that nothing drawn outside the frame goes unseen.
  for (const e of [document.body, ...document.body.querySelectorAll('*')]) {
    if (!wantedPaint(e)) continue;
    const icon = (e as SVGElement).ownerSVGElement;
    if (icon) continue;
    const s = css(e);
    // Such an element has no box, but its words are on screen.
    const host = s.display === 'contents' ? up(e).find((a) => css(a).display !== 'contents') : e;
    if (!host?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (e.tagName.toLowerCase() !== 'svg') readWords(e);
    // What holds the frame is the host's, not the screen's.
    const holds = e !== root && e.contains(root);
    if (holds || s.display === 'contents') continue;
    const area = clipped(e.getBoundingClientRect(), e === root ? null : e);
    if (!area) continue;
    // The frame is placed by whoever hosts it, so it has no place of its own here.
    const look = boxStyle(e);
    if (paints(look)) add('box', area, { ...look, covered: covered(e, area) });
    const tag = e.tagName.toLowerCase();
    if (tag === 'svg') {
      add(
        'icon',
        area,
        {
          color: rgba(s.color),
          fill: colors(s.fill),
          stroke: colors(s.stroke),
          strokeWidth: s.strokeWidth,
          opacity: look.opacity,
          filter: look.filter,
          turned: inherited(e).turned,
          covered: covered(e, area),
        },
        `${tidy(e.getAttribute('viewBox'))} ${[...e.children].map(shapes).join('')}`
      );
    }
    if (tag === 'img')
      add('image', area, { opacity: look.opacity }, (e as HTMLImageElement).src.slice(-120));
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const input = e as HTMLInputElement;
      add(
        'control',
        area,
        {
          ...textStyle(e),
          placeholderColor: rgba(getComputedStyle(e, '::placeholder').color),
          caretColor: rgba(css(e).caretColor),
          disabled: `${input.matches(':disabled')}`,
          checked: `${input.checked ?? false}`,
          covered: covered(e, area),
        },
        `${tag} ${input.type}`
      );
    }
    // What the keyboard can reach, and the browser's own tooltip.
    if (
      (e as HTMLElement).tabIndex >= 0 &&
      e.matches('button, a, input, select, textarea, [tabindex]')
    )
      // Over a control `auto` and `default` are the same arrow.
      add('tab stop', area, { cursor: s.cursor === 'auto' ? 'default' : s.cursor });
    if (e.getAttribute('title')) add('native tooltip', area, {}, e.getAttribute('title') ?? '');
    pseudo(e, '::before', area);
    pseudo(e, '::after', area);
  }

  // Pieces of one word in one style (`<b>#</b>auth` written two ways) are one word.
  const line = (w: Word) => Math.round(w.area.top);
  words.sort((a, b) => line(a) - line(b) || a.area.left - b.area.left);
  const joined: Word[] = [];
  for (const w of words) {
    const last = joined.at(-1);
    if (
      last &&
      line(last) === line(w) &&
      Math.abs(w.area.left - last.area.right) < 0.5 &&
      JSON.stringify(last.style) === JSON.stringify(w.style)
    ) {
      last.text += w.text;
      last.area = { ...last.area, right: w.area.right };
    } else joined.push({ ...w });
  }
  for (const w of joined) {
    const owner = onTop(w.from, w.area);
    add(`word “${w.text}”`, w.area, {
      ...w.style,
      // Some element holding this very word must be what the eye meets there.
      covered:
        !owner ||
        !clean((owner as HTMLElement).innerText ?? '')
          .toLowerCase()
          .includes(w.text.toLowerCase())
          ? 'yes'
          : 'no',
    });
  }
  // A wrapper painted like the thing inside it looks the same as one element.
  const once = new Map(seen.map((p) => [JSON.stringify(p), p]));

  return {
    root: root.dataset.part ?? '',
    aria: '',
    paint: [...once.values()],
    words: clean(layers.map(textOf).join(' ')),
    rows: rows.map(title),
    focus: {
      part: focused ? (focusPart ?? focused.tagName.toLowerCase()) : 'nothing',
      name: focused ? labelOf(focused) || clean(focused.innerText).slice(0, 80) : '',
    },
    highlight: lit ? title(lit) : '',
    selected: rows.filter((r) => r.getAttribute('aria-selected') === 'true').map(title),
    parts,
  };
}
