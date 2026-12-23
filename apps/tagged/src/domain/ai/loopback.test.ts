import { describe, expect, it } from 'vitest';
import { parseLocalUrl } from './loopback';

describe('parseLocalUrl', () => {
  it('takes localhost and 127.0.0.1, with the permission each needs', () => {
    expect(parseLocalUrl('http://localhost:11434/v1/')).toEqual({
      base: 'http://localhost:11434/v1',
      origin: 'http://localhost/*',
    });
    expect(parseLocalUrl('http://127.0.0.1:1234')).toEqual({
      base: 'http://127.0.0.1:1234/v1',
      origin: 'http://127.0.0.1/*',
    });
  });

  it.each([
    'https://localhost/v1',
    'http://[::1]:11434/v1',
    'http://0.0.0.0:11434',
    'http://192.168.1.10:11434',
    'http://127.0.0.2/',
    'http://localhost.example.com/',
    'http://127.0.0.1.nip.io/',
    'http://localhost@evil.example/',
    'http://user:pass@localhost/',
    'http://localhost./',
    'http://localhost/v1?to=evil',
    'http://localhost/v1#x',
    'http://example.com/localhost',
    'ws://localhost/',
    'localhost:11434',
    '',
  ])('refuses %s', (url) => {
    expect(parseLocalUrl(url)).toBeUndefined();
  });
});
