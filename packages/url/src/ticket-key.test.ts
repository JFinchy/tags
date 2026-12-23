import { describe, expect, it } from 'vitest';
import { extractTicketKeys, learnPrefixFromKey, normaliseTicketPrefix } from './ticket-key.js';

/**
 * Ticket-key extraction (§7.17 push-back): only LEARNED or LISTED prefixes count, so words like
 * `UTF-8` and `ISO-9001` never become tickets. Keys are upper-case by convention: matching is
 * case-insensitive and the extracted key is returned with the prefix upper-cased, the number
 * verbatim.
 */

describe('extractTicketKeys: the allowlist', () => {
  const prefixes = ['ENG', 'OPS'];

  it.each([
    ['a plain key', 'ENG-142', ['ENG-142']],
    ['a key in a sentence', 'Fix the stash: ENG-142 is broken', ['ENG-142']],
    ['a key in a URL', 'https://acme.atlassian.net/browse/ENG-142?filter=1', ['ENG-142']],
    ['a key in brackets', '[ENG-142] Stash journal', ['ENG-142']],
    ['two keys, in order', 'OPS-7 then ENG-142', ['OPS-7', 'ENG-142']],
    ['a repeated key once', 'ENG-142 ENG-142', ['ENG-142']],
    ['lower-case prefix, upper-cased output', 'eng-142 fix', ['ENG-142']],
    ['mixed-case prefix', 'Eng-142 fix', ['ENG-142']],
    ['leading zeros kept', 'ENG-007', ['ENG-007']],
    ['a key next to punctuation', '(ENG-142): fix', ['ENG-142']],
    ['a key after a bullet', '- ENG-142 fix', ['ENG-142']],
    ['a multi-digit key', 'ENG-123456', ['ENG-123456']],
  ])('%s', (_name, text, expected) => {
    expect(extractTicketKeys(text, prefixes)).toEqual(expected);
  });

  it('an unlisted prefix never matches, even in a key shape', () => {
    expect(extractTicketKeys('SEC-1 is urgent', prefixes)).toEqual([]);
    expect(extractTicketKeys('ENG-142 and SEC-1', prefixes)).toEqual(['ENG-142']);
  });

  it('an empty prefix list extracts nothing', () => {
    expect(extractTicketKeys('ENG-142', [])).toEqual([]);
    expect(extractTicketKeys('ENG-142', ['  '])).toEqual([]);
  });
});

describe('extractTicketKeys: the false-positive list (§7.17 push-back)', () => {
  const prefixes = ['ENG', 'OPS'];

  it.each([
    ['UTF-8', 'Rewrite the decoder for UTF-8 input'],
    ['ISO-9001', 'The ISO-9001 certificate expired'],
    ['COVID-19', 'A note about COVID-19'],
    ['RFC-2616', 'Quoting RFC-2616 in the header docs'],
    ['all four together', 'UTF-8, ISO-9001, COVID-19 and RFC-2616'],
  ])('%s is not a ticket', (_name, text) => {
    expect(extractTicketKeys(text, prefixes)).toEqual([]);
  });

  it('those words only match when their prefix is explicitly listed (the allowlist is the guard)', () => {
    expect(extractTicketKeys('Quoting RFC-2616', ['RFC'])).toEqual(['RFC-2616']);
    expect(extractTicketKeys('COVID-19 update', ['COVID'])).toEqual(['COVID-19']);
  });
});

describe('extractTicketKeys: boundaries', () => {
  const prefixes = ['ENG'];

  it.each([
    ['embedded in a longer word', 'myENG-142'],
    ['suffix-attached prefix', 'XENG-142'],
    ['prefix glued to the number', 'ENG142'],
    ['number followed by a letter', 'ENG-142abc'],
    ['hyphenated tail', 'ENG-123-4'],
    ['only the prefix', 'ENG-'],
    ['prefix alone', 'ENG'],
  ])('%s does not match', (_name, text) => {
    expect(extractTicketKeys(text, prefixes)).toEqual([]);
  });

  it('matches after a slash (path segments)', () => {
    expect(extractTicketKeys('/browse/ENG-142', prefixes)).toEqual(['ENG-142']);
  });

  it('does not match a longer number run split by the prefix', () => {
    expect(extractTicketKeys('ENG-12 34', prefixes)).toEqual(['ENG-12']);
  });
});

describe('normaliseTicketPrefix', () => {
  it.each([
    ['ENG', 'ENG'],
    ['eng', 'ENG'],
    ['  Ops ', 'OPS'],
    ['A1', 'A1'],
  ])('%s -> %s', (raw, expected) => {
    expect(normaliseTicketPrefix(raw)).toBe(expected);
  });

  it.each([
    ['empty', ''],
    ['whitespace only', '   '],
    ['with a dash', 'EN-G'],
    ['starts with a digit', '1ENG'],
    ['too long', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
    ['symbol', 'EN G'],
  ])('%s is not a valid prefix', (_name, raw) => {
    expect(normaliseTicketPrefix(raw)).toBeUndefined();
  });
});

describe('learnPrefixFromKey', () => {
  it.each([
    ['ENG-142', 'ENG'],
    ['ops-7', 'OPS'],
    ['ABC2-9', 'ABC2'],
  ])('%s -> %s', (key, expected) => {
    expect(learnPrefixFromKey(key)).toBe(expected);
  });

  it.each([
    ['ENG-'],
    ['ENG-abc'],
    ['UTF-8 not a key without its prefix listed... wait it is a key shape'],
    ['no-dash-here'],
    [''],
  ])('%s learns nothing', (key) => {
    expect(learnPrefixFromKey(key)).toBeUndefined();
  });
});
