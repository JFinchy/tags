import { describe, expect, it } from 'vitest';
import { paramsOf, togglePreset } from './presets';

/**
 * Query-param presets (§3.8 "Query-param presets", §7.10 "adds or removes only its own
 * parameters; everything else in the query stays").
 */

describe('togglePreset', () => {
  it('adds the preset params when they are absent', () => {
    const r = togglePreset('http://localhost:3000/invoices/482?tab=lines', { debug: '1' });
    expect(r.applied).toBe(true);
    expect(r.url).toBe('http://localhost:3000/invoices/482?tab=lines&debug=1');
  });

  it('removes them when every one is present with the preset value', () => {
    const r = togglePreset('http://localhost:3000/x?a=1&debug=1&b=2', { debug: '1' });
    expect(r.applied).toBe(false);
    expect(paramsOf(r.url)).toEqual({ a: '1', b: '2' });
    expect(r.url).toBe('http://localhost:3000/x?a=1&b=2');
  });

  it('touches only its own params: path and hash survive both ways', () => {
    const start = 'http://localhost:3000/a/b?keep=yes&debug=1#frag';
    const off = togglePreset(start, { debug: '1' });
    expect(off.applied).toBe(false);
    expect(off.url).toBe('http://localhost:3000/a/b?keep=yes#frag');
    const on = togglePreset(off.url, { debug: '1' });
    expect(on.applied).toBe(true);
    expect(paramsOf(on.url)).toEqual({ keep: 'yes', debug: '1' });
    expect(on.url).toContain('#frag');
  });

  it('a preset whose params are only partly present sets them all (never half-removes)', () => {
    const r = togglePreset('http://localhost:3000/x?debug=1', { debug: '1', preview: 'on' });
    expect(r.applied).toBe(true);
    expect(paramsOf(r.url)).toEqual({ debug: '1', preview: 'on' });
  });

  it('overwrites a differing value instead of keeping the old one', () => {
    const r = togglePreset('http://localhost:3000/x?debug=0', { debug: '1' });
    expect(r.applied).toBe(true);
    expect(paramsOf(r.url)).toEqual({ debug: '1' });
  });

  it('round-trips: add then remove leaves the same param set as the start', () => {
    const start = 'http://localhost:3000/x?a=1&b=2#h';
    const added = togglePreset(start, { debug: '1', preview: 'on' });
    const removed = togglePreset(added.url, { debug: '1', preview: 'on' });
    expect(added.applied).toBe(true);
    expect(removed.applied).toBe(false);
    expect(paramsOf(removed.url)).toEqual(paramsOf(start));
    expect(removed.url.endsWith('#h')).toBe(true);
  });

  it('an empty preset changes nothing and reports applied: false', () => {
    const r = togglePreset('http://localhost:3000/x?a=1', {});
    expect(r).toEqual({ url: 'http://localhost:3000/x?a=1', applied: false });
  });

  it('refuses a non-http URL', () => {
    expect(() => togglePreset('chrome://extensions', { debug: '1' })).toThrow();
  });
});

describe('paramsOf', () => {
  it("reads the query as a plain map (the assertions' own source of truth)", () => {
    expect(paramsOf('http://x.test/p?a=1&a=2&b=')).toEqual({ a: '2', b: '' });
    expect(paramsOf('http://x.test/p')).toEqual({});
  });
});

describe('togglePreset leaves the rest of the query byte for byte', () => {
  const signed = 'http://localhost:3000/x?q=a%20b&flag&r=%2F~&s=a+b&&t=';

  it('on and off', () => {
    const on = togglePreset(`${signed}#h`, { debug: '1' });
    expect(on.url).toBe(`${signed}&debug=1#h`);
    expect(togglePreset(on.url, { debug: '1' }).url).toBe(`${signed}#h`);
  });

  it('off removes only the matching value, keeping the other repeats', () => {
    const r = togglePreset('http://localhost/x?debug=1&debug=2', { debug: '1' });
    expect(r).toMatchObject({ applied: false, url: 'http://localhost/x?debug=2' });
    const twice = togglePreset('http://localhost/x?debug=1&a=1&debug=1', { debug: '1' });
    expect(twice.url).toBe('http://localhost/x?debug=1&a=1');
  });

  it('off with what was there before restores it, repeats and order included', () => {
    const start = 'http://localhost/x?debug=0&a=%2F&debug=2';
    const on = togglePreset(start, { debug: '1' });
    expect(on.url).toBe('http://localhost/x?debug=1&a=%2F');
    expect(on.before).toBe('debug=0&a=%2F&debug=2');
    const off = togglePreset(on.url, { debug: '1' }, on.before);
    expect(off.url).toBe(start);
  });

  it('removing the last param drops the question mark', () => {
    expect(togglePreset('http://localhost/x?debug=1#h', { debug: '1' }).url).toBe(
      'http://localhost/x#h'
    );
  });

  it('matches an encoded key or value as the same param', () => {
    expect(togglePreset('http://localhost/x?q=a%20b', { q: 'a b' }).url).toBe('http://localhost/x');
  });
});
