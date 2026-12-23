import { describe, expect, it } from 'vitest';
import { publicPage } from './privacy';

const of = (title: string, url: string) => publicPage(title, url);

describe('publicPage', () => {
  it('keeps an ordinary title, and sends only host and path', () => {
    for (const title of [
      'Banana bread',
      'What is this?',
      'C# 12 in a Nutshell',
      'Issue #4',
      'x = y',
    ]) {
      expect(of(title, 'https://a.example/x?q=1#f')?.title, title).toBe(title);
    }
    expect(of('t', 'https://u:p@a.example/a/b;jsessionid=AB12?q=1#f')?.url).toBe(
      'https://a.example/a/b'
    );
  });

  const url = 'http://127.0.0.1:5000/reset?q=a%20b&email=j%C3%A9&token=SECRET123';
  it.each([
    '',
    '   ',
    '127.0.0.1:5000/reset?q=a b&email=jé&token=SECRET123',
    'http://127.0.0.1:5000/reset?q=a%20b&email=j%C3%A9&token=SECRET123',
    'www.127.0.0.1:5000/reset',
    'Untitled 127.0.0.1:5000/reset',
    'https://other.example/x',
    'other.example/x/y?z=1',
    'www.other.example',
    '/reset?q=a b&token=SECRET123',
  ])('sends the site name instead of the title %j', (title) => {
    expect(of(title, url)?.title).toBe('127.0.0.1');
  });

  it('uses the registrable site name for a subdomain', () => {
    expect(of('', 'https://www.docs.example.co.uk/a')?.title).toBe('example.co.uk');
  });

  it.each([
    ['Reset token=SECRET123 now', 'Reset now'],
    ['Reset ?token=SECRET123', 'Reset'],
    ['Go to /cb?code=SECRET123 first', 'Go to first'],
    ['Page app.html#access_token=SECRET123', 'Page'],
    ['Search: q=j%C3%A9 results', 'Search: results'],
    ['Results for ?q=a%20b&token=SECRET123', 'Results for'],
  ])('strips URL-like parts from %j', (title, want) => {
    expect(of(title, url)?.title).toBe(want);
  });

  it.each([
    ['/reset/9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c', '/reset/…'],
    ['/invite/AbCdEfGhIjKlMnOpQrSt', '/invite/…'],
    ['/s/550e8400-e29b-41d4-a716-446655440000/edit', '/s/…/edit'],
    ['/t/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.dozjgNryP4J3jVmNHl0w5N', '/t/…'],
    ['/d/12345678901234567890', '/d/…'],
  ])('hides the long random part of %s', (path, want) => {
    const page = of('Join us', `https://a.example${path}`);
    expect(page?.url).toBe(`https://a.example${want}`);
  });

  it.each([
    '/blog/how-to-tune-postgres-vacuum-in-2024',
    '/docs/getting_started.html',
    '/wiki/Caf%C3%A9_au_lait',
    '/repos/tags/pull/1234',
  ])('keeps the readable path %s', (path) => {
    expect(of('t', `https://a.example${path}`)?.url).toBe(`https://a.example${path}`);
  });

  it('takes a hidden path part out of the title too', () => {
    const secret = '9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c';
    expect(of(`Order ${secret} shipped`, `https://a.example/o/${secret}`)?.title).toBe(
      'Order … shipped'
    );
  });

  it('is nothing for a page that is not on the web', () => {
    expect(of('x', 'chrome://settings')).toBeUndefined();
    expect(of('x', 'file:///etc/passwd')).toBeUndefined();
  });
});
