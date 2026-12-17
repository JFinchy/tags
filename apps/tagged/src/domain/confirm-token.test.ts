import { describe, expect, it } from 'vitest';
import { CONFIRM_TOKEN_TTL_MS, confirmTokenValid, issueConfirmToken } from './confirm-token';

describe('confirm tokens', () => {
  const NOW = 10_000_000;
  it.each([
    ['fresh', 0, true],
    ['59 s old', 59_000, true],
    ['exactly 60 s old', CONFIRM_TOKEN_TTL_MS, true],
    ['61 s old', 61_000, false],
    ['a day old', 86_400_000, false],
  ])('a token %s', (_name, age, valid) => {
    const token = issueConfirmToken('close-right:12:abc', NOW - age);
    expect(confirmTokenValid(token, 'close-right:12:abc', NOW)).toBe(valid);
  });

  it.each([
    ['another set', issueConfirmToken('close-right:13:abc', NOW)],
    ['no timestamp', 'close-right:12:abc'],
    ['a garbage timestamp', 'close-right:12:abc@soon'],
  ])('rejects %s', (_name, token) => {
    expect(confirmTokenValid(token, 'close-right:12:abc', NOW)).toBe(false);
  });

  it('rejects a missing token', () => {
    expect(confirmTokenValid(undefined, 'x', NOW)).toBe(false);
  });
});
