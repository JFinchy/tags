// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanQuote, MAX_QUOTE, MAX_QUOTES, mergeQuotes, quoteUrl, readQuotes } from './quotes';
import { readSelection } from './selection';

describe('the text of a quote (tags-6hbg)', () => {
  it('is kept as it is read: one space, one line a paragraph, nothing that does not show', () => {
    expect(cleanQuote('  One\u00a0 two\t three \n\n  \n four\u200b\u202e\u0007 ')).toEqual({
      text: 'One two three\nfour',
      cut: false,
    });
    expect(cleanQuote(' \n\u200b ').text).toBe('');
  });

  it('is cut at the end of a word, never inside a letter', () => {
    const long = cleanQuote('word '.repeat(1000));
    expect(long.cut).toBe(true);
    expect(long.text.length).toBeLessThanOrEqual(MAX_QUOTE);
    expect(long.text).toMatch(/ word$/);
    const emoji = cleanQuote(`a${'😀'.repeat(MAX_QUOTE)}`).text;
    expect(emoji).toMatch(/^a(😀)+$/u);
  });

  it('links to the sentence: whole when short, by its start and end when long', () => {
    expect(quoteUrl('https://a.example/x', 'must-match, & more')).toBe(
      'https://a.example/x#:~:text=must%2Dmatch%2C%20%26%20more'
    );
    expect(quoteUrl('https://a.example/x#part', 'one')).toBe('https://a.example/x#part:~:text=one');
    expect(quoteUrl('https://a.example/', 'First one here.\nThe last line.')).toBe(
      'https://a.example/#:~:text=First%20one%20here.,The%20last%20line.'
    );
    const words = Array.from({ length: 80 }, (_, i) => `w${i}`).join(' ');
    expect(quoteUrl('https://a.example/', words)).toBe(
      'https://a.example/#:~:text=w0%20w1%20w2%20w3%20w4%20w5,w74%20w75%20w76%20w77%20w78%20w79'
    );
  });

  it('keeps both sides’ quotes, each text and each time once', () => {
    const merged = mergeQuotes(
      [{ text: 'a', at: 1 }],
      [
        { text: 'a', at: 5 },
        { text: 'b', at: 1 },
      ]
    );
    expect(merged).toEqual([
      { text: 'a', at: 1 },
      { text: 'b', at: 2 },
    ]);
    expect(mergeQuotes(merged, merged)).toEqual(merged);
    expect(mergeQuotes(undefined, [])).toBeUndefined();
  });

  it('takes only what is a quote from a file', () => {
    expect(
      readQuotes([null, 'x', { text: 1, at: 1 }, { text: ' ', at: 1 }, { text: 'ok', at: 3 }])
    ).toEqual([{ text: 'ok', at: 3 }]);
    expect(readQuotes({})).toBeUndefined();
    const many = Array.from({ length: 80 }, (_, i) => ({ text: `q${i}`, at: i }));
    expect(readQuotes(many)).toHaveLength(MAX_QUOTES);
  });
});

describe('reading the selection', () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    document.body.innerHTML = '';
  });
  const select = (html: string, from: string, to = from) => {
    document.body.innerHTML = html;
    const range = document.createRange();
    range.setStart(document.querySelector(from)?.firstChild as Node, 0);
    const end = document.querySelector(to)?.firstChild as Text;
    range.setEnd(end, end.data.length);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  };

  it('takes text of the page', () => {
    select('<p id="a">A sentence.</p>', '#a');
    expect(readSelection(100)).toEqual({ href: location.href, text: 'A sentence.' });
    expect(readSelection(4)?.text).toBe('A se');
  });

  it('takes nothing without a selection, or from where the person writes', () => {
    expect(readSelection(100)).toBeNull();
    select('<div contenteditable="true"><p id="a">My draft</p></div>', '#a');
    expect(readSelection(100)).toBeNull();
    select('<p id="a">Page</p><div contenteditable=""><p id="b">My draft</p></div>', '#a', '#b');
    expect(readSelection(100)).toBeNull();
    select('<p id="a">One</p><p contenteditable="true">Mine</p><p id="b">Two</p>', '#a', '#b');
    expect(readSelection(100)).toBeNull();
    select('<textarea id="a">typed</textarea>', '#a');
    expect(readSelection(100)).toBeNull();
  });
});
