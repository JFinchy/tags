import { describe, expect, it } from 'vitest';
import { whereFrom, whereText } from './where';

describe('where a test user works', () => {
  it.each([
    ['localhost:3000/admin', 'http://localhost/admin*', 3000],
    ['localhost', 'http://localhost/*', undefined],
    ['localhost:80', 'http://localhost/*', 80],
    ['127.0.0.1:8080/', 'http://127.0.0.1/*', 8080],
    ['Staging.Example.com/app/', 'https://staging.example.com/app/*', undefined],
    ['https://staging.example.com:8443/a?x=1#y', 'https://staging.example.com/a*', 8443],
  ])('%s', (typed, pattern, port) => {
    const where = whereFrom(typed);
    expect(where).toEqual({ pattern, ...(port ? { port } : {}) });
    // Its own text gives the same again.
    expect(whereFrom(whereText(where as never))).toEqual(where);
  });

  it.each([
    '',
    'two words.com',
    'http://staging.example.com',
    'ftp://a.com',
    'https://me:pw@a.com',
    '*.example.com',
    'localhost.evil.com:x',
  ])('refuses %j', (typed) => {
    expect(whereFrom(typed)).toBeUndefined();
  });

  it('a host that only starts like localhost is a website', () => {
    expect(whereFrom('localhost.evil.com')?.pattern).toBe('https://localhost.evil.com/*');
  });

  it('shows patterns made before', () => {
    expect(whereText({ pattern: 'http://localhost/*' })).toBe('localhost');
    expect(whereText({ pattern: 'https://a.com/x/*', port: 8443 })).toBe('a.com:8443/x/');
  });
});
