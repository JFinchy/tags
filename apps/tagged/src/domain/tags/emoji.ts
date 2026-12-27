import { emojiOf } from '../text-fields';

/**
 * Curated emoji catalog with search keywords, stored compactly to save dialog bundle bytes.
 */
const RAW_CATALOG = [
  '💼 work job office client project business',
  '🔐 auth login security password oauth key lock',
  '📚 research study read reading docs book learn reference',
  '🚀 launch release ship deploy prod production rocket',
  '✈️ travel trip flight vacation lisbon holiday fly',
  '🎙️ podcast audio mic talk interview voice',
  '💻 dev code coding programming laptop tech software',
  '🐛 bug issue debug fix error crash',
  '🎨 design ui ux art color theme creative',
  '📝 notes note write writing draft doc memo',
  '📊 data analytics metrics chart report stats dashboard',
  '🧪 test testing qa experiment lab beta',
  '⚡ fast perf performance speed power quick energy',
  '🏠 home house personal life family',
  '💰 finance money budget tax billing invoice pay',
  '🛒 shop shopping buy store cart order',
  '🍳 food recipe recipes cook cooking kitchen meal',
  '🎬 video movie film youtube watch stream',
  '🎵 music song playlist spotify sound band',
  '🎮 game gaming play fun steam',
  '📰 news article press media daily headline',
  '📅 calendar schedule meeting event plan date',
  '✅ todo task tasks done checklist check',
  '📌 pin pinned important bookmark keep save',
  '🔥 urgent hot priority fire focus now',
  '💡 idea ideas brainstorm tip insight spark',
  '🌐 web site internet browser network global',
  '🛠️ tools tool ops infra build config settings',
  '🗄️ archive backup storage db database files',
  '💬 chat slack message messages team social discuss',
  '📧 email mail inbox newsletter contact',
  '👥 people users user team hiring community',
  '📈 growth sales marketing revenue trend kpi',
  '🧩 plugin extension addon module integration api',
  '🏥 health medical doctor fitness wellness care',
  '🏋️ gym workout exercise sport sports run fitness',
  '🌱 plant garden eco green habit grow calm',
  '☕ coffee break morning cafe tea',
  '🌍 world map geo maps earth city',
  '📸 photo photos image camera pic media',
  '🔬 science bio chem paper academic',
  '⚖️ legal law contract policy terms privacy',
  '🎁 gift gifts birthday present wishlist',
  '⭐ star favorite fav best top featured',
  '🧭 guide explore roadmap direction nav',
  '🕒 later snooze time wait history recent',
  '📦 package shipping delivery box bundle release',
  '🎯 goal goals target okr sprint aim',
  '🏗️ arch architecture backend system infra',
  '🛡️ shield safety protect guard compliance',
  '🧠 ai ml llm model smart brain think',
  '🔍 search find query seo lookup',
  '📖 book manual wiki handbook spec',
  '🏷️ tag tags label labels category',
  '📂 folder files directory collection',
  '🔗 link links url share sync',
  '📣 announce announcement blog post pr',
  '🧾 receipt receipts expense expenses bill',
  '🎓 school course class edu education degree',
  '🌴 vacation beach chill summer island client',
] as const;

export const EMOJI_CATALOG: ReadonlyArray<readonly [emoji: string, words: readonly string[]]> =
  RAW_CATALOG.map((line) => {
    const [emoji, ...words] = line.split(' ');
    return [emoji as string, words] as const;
  });

function wordsOf(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[\s/\-_:,.;!?]+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/** Suggests up to `limit` emoji matching words in a tag or workspace name. */
export function suggestEmojiForName(name: string, limit = 4): string[] {
  const tokens = wordsOf(name);
  if (tokens.length === 0 || limit <= 0) return [];
  const scored: Array<{ emoji: string; score: number; order: number }> = [];
  EMOJI_CATALOG.forEach(([emoji, keywords], order) => {
    let score = 0;
    for (const token of tokens) {
      if (keywords.includes(token)) score += 3;
      else if (keywords.some((k) => k.startsWith(token) && token.length >= 2)) score += 2;
      else if (keywords.some((k) => token.startsWith(k) && k.length >= 3)) score += 1;
    }
    if (score > 0) scored.push({ emoji, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.emoji);
}

/** Searches the curated emoji catalog by keyword (empty query returns all). */
export function searchEmojiCatalog(query: string): Array<readonly [string, readonly string[]]> {
  const tokens = wordsOf(query);
  if (tokens.length === 0) return [...EMOJI_CATALOG];
  return EMOJI_CATALOG.filter(([, keywords]) =>
    tokens.every((t) => keywords.some((k) => k.includes(t)))
  );
}

/**
 * Extracts a single grapheme cluster suitable for storing as a tag/workspace emoji.
 * Supports ZWJ sequences and flags (multi-codepoint emoji). Returns `undefined` for empty,
 * non-emoji text (punctuation, ASCII/Unicode letters), or invalid values.
 */
const EMOJI_CHAR_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

export function extractSingleEmoji(input: string): string | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  let first = trimmed;
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const iter = seg.segment(trimmed)[Symbol.iterator]();
    const head = iter.next();
    if (!head.done) first = head.value.segment;
  } else {
    first = Array.from(trimmed)[0] ?? '';
  }
  if (!EMOJI_CHAR_RE.test(first)) return undefined;
  return emojiOf(first);
}
