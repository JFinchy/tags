import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEST_HOOKS_SENTINEL } from '../src/testing/protocol';

/**
 * Test hooks must exist only in the e2e build (reset proposal §7.8 rule 4). This compares the
 * production output with the `--mode e2e` output. Both are built by turbo before `test:manifest`.
 */

const OUTPUTS = join(import.meta.dirname, '..', '.output');
const PROD = join(OUTPUTS, 'chrome-mv3');
const E2E = join(OUTPUTS, 'chrome-mv3-e2e');

for (const dir of [PROD, E2E]) {
  if (!existsSync(join(dir, 'manifest.json'))) {
    throw new Error(
      `No build at ${dir}. Run \`pnpm turbo run test:manifest --filter=@tag-manager/tagged\` ` +
        '(it builds both) or `pnpm build && pnpm build:e2e` in apps/tagged.'
    );
  }
}

function filesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full));
    }
  };
  walk(dir);
  return out.sort();
}

/** `chunks/harness-AbC123.js` -> `chunks/harness-[hash].js`, so builds can be compared by name. */
const unhash = (f: string) => f.replace(/-[A-Za-z0-9_-]{8}(\.[a-z]+)$/, '-[hash]$1');

describe('production build has no test hooks', () => {
  it('contains no harness page', () => {
    expect(existsSync(join(PROD, 'harness.html'))).toBe(false);
    expect(filesIn(PROD).filter((f) => /harness/i.test(f))).toEqual([]);
  });

  it('contains the hooks sentinel in no file, and no import.meta', () => {
    for (const file of filesIn(PROD)) {
      const text = readFileSync(join(PROD, file), 'utf8');
      expect(text, file).not.toContain(TEST_HOOKS_SENTINEL);
      // A leftover `import.meta.env.MODE` check would mean the mode was not replaced at build time.
      // (ONNX Runtime has a plain `import.meta` feature probe, which is fine.)
      expect(text, file).not.toContain('import.meta.env');
    }
  });

  it('has no file that mentions __taggedTest, harness or the test message type', () => {
    for (const file of filesIn(PROD)) {
      const text = readFileSync(join(PROD, file), 'utf8');
      expect(text, file).not.toContain('__taggedTest');
      expect(text.toLowerCase(), file).not.toContain('harness');
      expect(text, file).not.toContain('tagged-test');
    }
  });
});

describe('production build has none of the shared tests (tests/parity)', () => {
  it('mentions neither the runner nor the prototype', () => {
    for (const file of filesIn(PROD)) {
      const text = readFileSync(join(PROD, file), 'utf8');
      expect(file).not.toMatch(/parity|prototype|2026-12-ui/i);
      expect(text, file).not.toMatch(
        /tests\/parity|2026-12-ui-v2|PART_NAMES|prototypeDriver|__TAGGED_PARITY_HOST_ONLY__|parity-test-extension/
      );
    }
  });
});

describe('e2e build', () => {
  it('has the harness page and the hooks (so the guard above is looking for something real)', () => {
    expect(existsSync(join(E2E, 'harness.html'))).toBe(true);
    const all = filesIn(E2E)
      .map((f) => readFileSync(join(E2E, f), 'utf8'))
      .join('\n');
    // The sentinel is referenced at runtime by both the worker hooks and the harness page.
    expect(all).toContain(TEST_HOOKS_SENTINEL);
    expect(all).toContain('__TAGGED_PARITY_HOST_ONLY__');
    expect(all).toContain('__taggedTest');
    expect(all).toContain('tagged-test');
  });

  it('has a manifest identical to production (the harness is not web-accessible)', () => {
    const read = (dir: string) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect(read(E2E)).toEqual(read(PROD));
  });

  it('differs from production only by the harness page and its chunk', () => {
    const prod = new Set(filesIn(PROD).map(unhash));
    const e2e = new Set(filesIn(E2E).map(unhash));
    expect([...prod].filter((f) => !e2e.has(f))).toEqual([]);
    expect([...e2e].filter((f) => !prod.has(f)).sort()).toEqual([
      'chunks/harness-[hash].js',
      'chunks/parity-[hash].js',
      'harness.html',
      'parity.html',
      // The full page's address table, a file of its own because the parity page reads it too.
      'popover/places-[hash].js',
    ]);
  });
});

describe('meaning search ships everything it runs (no remote code, one model host)', () => {
  const scripts = () =>
    filesIn(PROD)
      .filter((f) => /\.(m?js|html)$/.test(f))
      .map((f) => [f, readFileSync(join(PROD, f), 'utf8')] as const);

  it('ships the WASM runtime, one build of it, inside the package', () => {
    expect(filesIn(PROD).filter((f) => f.endsWith('.wasm'))).toEqual([
      join('ort', 'ort-wasm-simd-threaded.wasm'),
    ]);
    expect(existsSync(join(PROD, 'ort', 'ort-wasm-simd-threaded.mjs'))).toBe(true);
  });

  it('references no remote script or WASM URL', () => {
    for (const [file, text] of scripts()) {
      const remote = text.match(/https?:\/\/[^"'`\s)]+\.(m?js|wasm)\b/g) ?? [];
      // Documentation links in error messages, named "transformers.js": nothing loads them.
      expect(
        remote.filter((u) => !/(github\.com\/huggingface|huggingface\.co\/docs)\//.test(u)),
        file
      ).toEqual([]);
      expect(text, file).not.toMatch(/cdn\.jsdelivr|unpkg\.com|cdnjs/);
      expect(text, file).not.toMatch(/<script[^>]+src="https?:/);
    }
  });

  it('points the runtime at the package and keeps the blob-URL factory cache off', () => {
    const host = scripts().find(([f]) => /chunks.host-/.test(f))?.[1] ?? '';
    expect(host).toContain('ort/ort-wasm-simd-threaded.wasm');
    expect(host).toContain('ort/ort-wasm-simd-threaded.mjs');
    expect(host).toMatch(/useWasmCache=(!1|false)/);
  });

  it('keeps the model runtime out of the shared chunk and the web-accessible folder', () => {
    for (const [file, text] of scripts()) {
      if (file.startsWith('popover')) expect(text, file).not.toContain('InferenceSession');
    }
  });

  it('has no fake model', () => {
    for (const [file, text] of scripts()) expect(text, file).not.toContain('airfare');
  });
});
