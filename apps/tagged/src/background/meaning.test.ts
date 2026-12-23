import { describe, expect, it } from 'vitest';
import { createDescriber } from './meaning';

describe('site descriptions for indexing', () => {
  it('reads a rule note once for many pages, and again later', async () => {
    let reads = 0;
    let clock = 0;
    const describeUrl = createDescriber(
      {
        resolve: (url) => ({ matched: url.includes('a.') ? [{ id: 'r', name: 'Docs' }] : [] }),
        getNote: async () => {
          reads += 1;
          return 'manuals';
        },
      },
      () => clock
    );
    expect(await describeUrl('https://a.example/1')).toBe('Docs manuals');
    await describeUrl('https://a.example/2');
    expect(await describeUrl('https://b.example/')).toBe('');
    expect(reads).toBe(1);
    clock = 60_000;
    await describeUrl('https://a.example/3');
    expect(reads).toBe(2);
  });
});
