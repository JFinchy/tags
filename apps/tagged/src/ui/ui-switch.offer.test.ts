import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The switch must not be offered to users until the new dialog has the old one's guards against the
 * website under it: `useFocusGuard` and `useClickGuard` (tags-wj8e).
 */

const APP = join(import.meta.dirname, '..', '..');
const sources = ['src', 'entrypoints'].flatMap((dir) =>
  readdirSync(join(APP, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(tsx?|html)$/.test(file) && !/\.test\./.test(file))
    .map((file) => join(APP, dir, file))
);
const read = (file: string) => readFileSync(file, 'utf8');

describe('offering the `ui.next` switch', () => {
  it('waits for the new interface to guard focus and clicks', () => {
    const next = sources.filter((file) => file.includes('/ui/next/')).map(read);
    const guarded = ['useFocusGuard(', 'useClickGuard('].every((call) =>
      next.some((code) => code.includes(call))
    );
    if (guarded) return;
    // Who names the switch today: its definition, the pages' start, and Reset (which turns it off).
    const naming = sources
      .filter((file) => /UI_NEXT_KEY|['"]ui\.next['"]/.test(read(file)))
      .map((file) => relative(APP, file))
      .sort();
    expect(naming).toEqual([
      'src/domain/data/reset.ts',
      'src/domain/settings/ui-next.ts',
      // Test-only parity host (excluded from production builds).
      'src/testing/parity-host.ts',
      'src/ui/ui-switch.tsx',
    ]);
  });
});
