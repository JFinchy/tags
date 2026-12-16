import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Belt and braces for the Biome rule on src/domain/** (noRestrictedImports / noRestrictedGlobals):
 * Biome sees `chrome` and `browser` as bare globals but not `globalThis.chrome` and friends.
 */
const FORBIDDEN = ['globalThis.chrome', 'window.chrome', 'globalThis.browser', 'self.chrome'];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(e.name) && e.name !== 'boundary.test.ts' ? [full] : [];
  });
}

describe('src/domain stays behind the ChromeApi port', () => {
  const files = sources(import.meta.dirname);

  it('finds the domain sources', () => {
    expect(files.length).toBeGreaterThan(3);
  });

  it.each(FORBIDDEN)('never uses %s', (needle) => {
    const offenders = files.filter((f) => readFileSync(f, 'utf8').includes(needle));
    expect(offenders).toEqual([]);
  });

  it('never imports the real adapter or WXT', () => {
    const offenders = files.filter((f) =>
      /from\s+['"][^'"]*(chrome-api\.real|wxt\/browser|wxt\/testing|webextension-polyfill|#imports)/.test(
        readFileSync(f, 'utf8')
      )
    );
    expect(offenders).toEqual([]);
  });
});
