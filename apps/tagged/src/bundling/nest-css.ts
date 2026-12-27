/**
 * Writes `.tagged-next .a{…}.tagged-next .b{…}` as `.tagged-next{.a{…}.b{…}}` in the built
 * stylesheets of the new interface. Same rules, same order, same weight: CSS nesting gives `.a` the
 * weight of `.tagged-next .a`. The dialog over websites has a size limit, and the scope was a tenth
 * of its styles. Only neighbours are joined, and what is not a plain rule is left as it is.
 */
const SCOPE = '.tagged-next ';

/** The top-level pieces of a minified stylesheet: each `selector{…}`, or an `@` line. */
function pieces(css: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  let quote = '';
  for (let i = 0; i < css.length; i += 1) {
    const c = css[i] as string;
    if (c === '\\') i += 1;
    else if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(')
      quote = css.startsWith('url(', i - 3) && !/["']/.test(css[i + 1] ?? '') ? ')' : '';
    else if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    if (!quote && depth === 0 && (c === '}' || c === ';')) {
      out.push(css.slice(from, i + 1));
      from = i + 1;
    }
  }
  return css.slice(from).trim() ? [...out, css.slice(from)] : out;
}

/** `.a{…}` for `.tagged-next .a{…}`; nothing for a rule that cannot simply move inside. */
function inside(piece: string): string | undefined {
  const at = piece.indexOf('{');
  const selector = piece.slice(0, at);
  // A comma or brace inside `:is()`, a string or an attribute would need a real parser.
  if (at < 0 || !selector.startsWith(SCOPE) || /[("'&@\\]/.test(selector)) return undefined;
  const each = selector.split(',').map((s) => s.trim());
  if (!each.every((s) => s.startsWith(SCOPE))) return undefined;
  return each.map((s) => s.slice(SCOPE.length)).join(',') + piece.slice(at);
}

export function nestScope(css: string): string {
  let out = '';
  let open = false;
  for (const piece of pieces(css)) {
    const rule = inside(piece);
    if ((rule !== undefined) !== open) {
      out += open ? '}' : '.tagged-next{';
      open = !open;
    }
    out += rule ?? piece;
  }
  return open ? `${out}}` : out;
}
