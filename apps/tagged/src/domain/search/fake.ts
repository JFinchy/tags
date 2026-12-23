/**
 * A deterministic stand-in for the model, for unit and e2e tests: words in one synonym group are
 * one dimension, so "bloated database" is close to "postgres vacuum" without sharing a word.
 */
const GROUPS = [
  ['postgres', 'postgresql', 'database', 'databases', 'sql'],
  ['vacuum', 'bloat', 'bloated', 'cleanup', 'clean', 'maintenance', 'tidy'],
  ['bread', 'loaf', 'baking', 'bake', 'recipe', 'dessert', 'cake'],
  ['rust', 'borrow', 'lifetimes', 'ownership', 'compiler'],
  ['flights', 'flight', 'airfare', 'travel', 'holiday', 'vacation', 'trip'],
  ['mortgage', 'loan', 'interest', 'finance', 'borrowing'],
];
const DIMS = 384;

function slot(word: string): number {
  const group = GROUPS.findIndex((g) => g.includes(word));
  if (group >= 0) return group;
  let h = 0;
  for (const c of word) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return GROUPS.length + (h % (DIMS - GROUPS.length));
}

export function fakeEmbed(text: string): Float32Array {
  const v = new Float32Array(DIMS);
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 3) continue;
    const i = slot(word);
    // Grouped words weigh more, so filler words do not drown the meaning.
    v[i] = (v[i] as number) + (i < GROUPS.length ? 4 : 1);
  }
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length);
}
