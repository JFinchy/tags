import { describe, expect, it } from 'vitest';
import { extractSingleEmoji, searchEmojiCatalog, suggestEmojiForName } from './emoji';

describe('emoji helpers', () => {
  it('suggests emoji from tag and workspace names including nested paths', () => {
    expect(suggestEmojiForName('podcast')).toContain('🎙️');
    expect(suggestEmojiForName('work/launch')).toContain('💼');
    expect(suggestEmojiForName('work/launch')).toContain('🚀');
    expect(suggestEmojiForName('recipes')).toContain('🍳');
    expect(suggestEmojiForName('')).toEqual([]);
  });

  it('searches catalog keywords', () => {
    const hits = searchEmojiCatalog('food');
    expect(hits.some(([e]) => e === '🍳')).toBe(true);
    expect(searchEmojiCatalog('').length).toBeGreaterThan(30);
  });

  it('extracts single multi-codepoint emoji (ZWJ and flags) and rejects non-emoji text', () => {
    expect(extractSingleEmoji('👨‍💻')).toBe('👨‍💻');
    expect(extractSingleEmoji('🇵🇹 extra')).toBe('🇵🇹');
    expect(extractSingleEmoji('🇺🇸')).toBe('🇺🇸');
    expect(extractSingleEmoji('   ')).toBeUndefined();
    expect(extractSingleEmoji('<script>')).toBeUndefined();
    expect(extractSingleEmoji('!')).toBeUndefined();
    expect(extractSingleEmoji('#')).toBeUndefined();
    expect(extractSingleEmoji('é')).toBeUndefined();
    expect(extractSingleEmoji('日')).toBeUndefined();
  });
});
