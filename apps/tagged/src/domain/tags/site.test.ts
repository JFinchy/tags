import { describe, expect, it } from 'vitest';
import { hostOf, isHostOnly, registrableDomain } from './site';

describe('registrableDomain (eTLD+1 approximation)', () => {
  it.each([
    ['example.com', 'example.com'],
    ['www.example.com', 'example.com'],
    ['docs.api.example.com', 'example.com'],
    // Multi-part ICANN suffixes: a.co.uk and b.co.uk are different sites.
    ['a.co.uk', 'a.co.uk'],
    ['b.co.uk', 'b.co.uk'],
    ['www.bbc.co.uk', 'bbc.co.uk'],
    ['news.bbc.co.uk', 'bbc.co.uk'],
    ['shop.example.com.au', 'example.com.au'],
    ['x.ac.jp', 'x.ac.jp'],
    // Shared hosting: every subdomain is its own site.
    ['foo.github.io', 'foo.github.io'],
    ['bar.github.io', 'bar.github.io'],
    ['docs.foo.github.io', 'foo.github.io'],
    ['app.netlify.app', 'app.netlify.app'],
    ['my-bucket.s3.amazonaws.com', 'my-bucket.s3.amazonaws.com'],
    ['a.vercel.app', 'a.vercel.app'],
    ['a.deno.dev', 'a.deno.dev'],
    ['b.deno.dev', 'b.deno.dev'],
    ['a.pages.dev', 'a.pages.dev'],
    ['x.workers.dev', 'x.workers.dev'],
    ['x.fly.dev', 'x.fly.dev'],
    ['x.onrender.com', 'x.onrender.com'],
    ['x.herokuapp.com', 'x.herokuapp.com'],
    // More multi-part ICANN suffixes.
    ['a.com.vn', 'a.com.vn'],
    ['www.b.com.vn', 'b.com.vn'],
    ['a.com.ph', 'a.com.ph'],
    ['a.com.pk', 'a.com.pk'],
    ['a.com.br', 'a.com.br'],
    ['a.com.mx', 'a.com.mx'],
    ['a.com.tr', 'a.com.tr'],
    ['a.co.in', 'a.co.in'],
    ['a.co.za', 'a.co.za'],
    // Regional AWS hosts: each customer label is its own site.
    ['bucket.s3.us-west-2.amazonaws.com', 'bucket.s3.us-west-2.amazonaws.com'],
    ['other.s3.us-west-2.amazonaws.com', 'other.s3.us-west-2.amazonaws.com'],
    ['www.bucket.s3.us-west-2.amazonaws.com', 'bucket.s3.us-west-2.amazonaws.com'],
    ['abc123.execute-api.eu-west-1.amazonaws.com', 'abc123.execute-api.eu-west-1.amazonaws.com'],
    ['x.us-east-1.elb.amazonaws.com', 'x.us-east-1.elb.amazonaws.com'],
    ['ec2-1-2-3-4.compute-1.amazonaws.com', 'ec2-1-2-3-4.compute-1.amazonaws.com'],
    ['s3.us-west-2.amazonaws.com', 's3.us-west-2.amazonaws.com'],
    ['docs.amazonaws.com', 'amazonaws.com'],
    // github.com itself is an ordinary site.
    ['gist.github.com', 'github.com'],
    // The suffix by itself has no owner label.
    ['github.io', undefined],
    ['co.uk', undefined],
    ['s3.amazonaws.com', undefined],
    // No site above the host.
    ['localhost', undefined],
    ['intranet', undefined],
    ['127.0.0.1', undefined],
    ['192.168.1.20', undefined],
    ['[::1]', undefined],
    ['::1', undefined],
    ['', undefined],
    ['a..b.com', undefined],
  ])('%s -> %s', (host, expected) => {
    expect(registrableDomain(host)).toBe(expected);
  });
});

describe('hostOf and isHostOnly', () => {
  it('reads the lower-cased host of http(s) URLs only', () => {
    expect(hostOf('https://Docs.Example.COM:8080/path?q=1#h')).toBe('docs.example.com');
    expect(hostOf('http://example.com./x')).toBe('example.com');
    for (const bad of [
      'chrome://newtab/',
      'file:///tmp/x',
      'about:blank',
      'javascript:alert(1)',
      'nope',
      '',
    ]) {
      expect(hostOf(bad), bad).toBeUndefined();
    }
  });

  it('flags hosts with no site above them', () => {
    expect(isHostOnly('localhost')).toBe(true);
    expect(isHostOnly('10.0.0.1')).toBe(true);
    expect(isHostOnly('[::1]'.slice(1, -1))).toBe(true);
    expect(isHostOnly('example.com')).toBe(false);
  });
});
