// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { applyLocalStorage } from './profiles';

/**
 * The injected function is FIXED (§3.8 "fixed injected function"; §7.2 "no message-driven code
 * injection"; §7.8 M3 acceptance: "The injected function is fixed: there's no `new Function`").
 * It must be a plain declared function so `scripting.executeScript` can serialise it, and it
 * must write only what it is given.
 */
describe('applyLocalStorage', () => {
  it('writes every pair into the page localStorage', () => {
    window.localStorage.clear();
    expect(
      applyLocalStorage(window.location.origin, { theme: 'dark', 'auth-token': 't1' })
    ).toEqual({ pageChanged: false, failed: [] });
    expect(window.localStorage.getItem('theme')).toBe('dark');
    expect(window.localStorage.getItem('auth-token')).toBe('t1');
  });

  it('is a real function declaration, not dynamic code', () => {
    expect(typeof applyLocalStorage).toBe('function');
    expect(applyLocalStorage.name).toBe('applyLocalStorage');
    // The body may reference only its parameter and window: no eval, no Function constructor.
    const src = applyLocalStorage.toString();
    expect(src).not.toMatch(/\beval\b/);
    expect(src).not.toMatch(/new\s+Function/);
  });

  it('does not touch keys it was not given', () => {
    window.localStorage.clear();
    window.localStorage.setItem('keep', 'yes');
    applyLocalStorage(window.location.origin, { theme: 'dark' });
    expect(window.localStorage.getItem('keep')).toBe('yes');
  });

  it('writes nothing when the page is on another origin than expected', () => {
    window.localStorage.clear();
    expect(applyLocalStorage('http://localhost:9999', { token: 't' })).toEqual({
      pageChanged: true,
      failed: [],
    });
    expect(window.localStorage.getItem('token')).toBeNull();
  });
});
