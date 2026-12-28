import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import postcss from 'postcss';
import { afterAll, describe, expect, it } from 'vitest';
import {
  dialogBytes,
  loadedAtStart,
  NEW_BYTES_LIMIT,
  OLD_BYTES_LIMIT,
} from './support/dialog-size';

/** The in-page dialog's size, and that the new interface is separate files loaded on demand. */

const OUTPUT = join(import.meta.dirname, '..', '.output', 'chrome-mv3');
if (!existsSync(join(OUTPUT, 'manifest.json'))) throw new Error(`No build at ${OUTPUT}`);

const read = (file: string) => readFileSync(join(OUTPUT, file), 'utf8');
const popoverFiles = readdirSync(join(OUTPUT, 'popover')).map((f) => `popover/${f}`);
/** A string only the new interface has (its class names). */
const MARK = 'tagged-next';
const PAGES = ['popover.html', 'popup.html', 'tagged.html'];
/** What a page loads before the switch is read: the old interface. */
const atStart = new Set(PAGES.flatMap((page) => loadedAtStart(OUTPUT, page)));

describe('the new interface is separate files', () => {
  const next = popoverFiles.filter((f) => /^popover\/next-/.test(f));

  it('has its own script and stylesheet under popover/, so the dialog can load them', () => {
    expect(next.filter((f) => f.endsWith('.js'))).toHaveLength(1);
    expect(next.filter((f) => f.endsWith('.css'))).toHaveLength(1);
  });

  it.each(PAGES)('%s loads none of it until asked', (page) => {
    const files = loadedAtStart(OUTPUT, page);
    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      expect(file).not.toMatch(/popover\/next-/);
      expect(read(file), file).not.toContain(MARK);
    }
  });

  it('is nowhere but in files loaded on demand, under popover/', () => {
    const everywhere = [
      ...popoverFiles,
      ...readdirSync(join(OUTPUT, 'chunks')).map((f) => `chunks/${f}`),
    ];
    const marked = everywhere.filter((f) => /\.(js|css)$/.test(f) && read(f).includes(MARK));
    expect(marked.length).toBeGreaterThan(0);
    for (const file of marked) {
      expect(file).toMatch(/^popover\//);
      expect(atStart).not.toContain(file);
    }
  });

  it('has nothing in the dialog that asks for or shows what a site has stored', () => {
    const chunks = readdirSync(join(OUTPUT, 'chunks')).map((f) => `chunks/${f}`);
    // The table of who may ask what (`access.ts`) is in every place, and names each message.
    const later = popoverFiles.filter((f) => !atStart.has(f));
    for (const [mark, files] of [
      ['stored.list', later],
      ['stored.clear', later],
      ['Find a key or value', popoverFiles],
      ['Clear stored data?', popoverFiles],
    ] as const) {
      const holds = (f: string) => /\.js$/.test(f) && read(f).includes(mark);
      // Looked for where it must be too, or a renamed one would pass for a missing one.
      expect(chunks.filter(holds), mark).not.toEqual([]);
      expect(files.filter(holds), mark).toEqual([]);
    }
  });

  it('styles nothing outside itself: its stylesheets stay loaded after the way back', () => {
    const later = popoverFiles.filter((f) => f.endsWith('.css') && !atStart.has(f));
    expect(later.length).toBeGreaterThan(0);
    for (const file of later) {
      postcss.parse(read(file)).walkRules((rule) => {
        // A nested rule is inside its parent's scope; a keyframe step selects no element.
        const parent = rule.parent as { type: string; name?: string };
        if (parent.type === 'rule' || parent.name?.endsWith('keyframes')) return;
        for (const selector of rule.selectors) {
          expect(selector, `${file}: ${selector}`).toMatch(/^\.tagged-next(?![a-z])/);
        }
      });
    }
  });

  it('adds no class to the old stylesheet', () => {
    // next.tsx holds a class name in a comment, which Tailwind would pick up if it read the folder.
    const canary = ['ui', 'next', 'canary'].join('-');
    const source = join(import.meta.dirname, '..', 'src', 'ui', 'next', 'next.tsx');
    expect(readFileSync(source, 'utf8')).toContain(`[--${canary}:1]`);
    const old = [...atStart].filter((f) => f.endsWith('.css'));
    expect(old.length).toBeGreaterThan(0);
    for (const file of old) expect(read(file), file).not.toContain(canary);
  });

  it('every script the dialog can import or preload, then or later, is under popover/', () => {
    for (const file of popoverFiles.filter((f) => f.endsWith('.js'))) {
      const code = read(file);
      for (const m of code.matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]/g)) {
        expect(popoverFiles, `${file} imports ${m[1]}`).toContain(
          posix.join('popover', m[1] as string)
        );
      }
      // Vite names what to preload for a dynamic import as plain strings.
      for (const m of code.matchAll(/["'`]\/?((?:assets|chunks|popover)\/[\w.-]+)["'`]/g)) {
        expect(popoverFiles, `${file} names ${m[1]}`).toContain(m[1] as string);
      }
    }
  });

  it('emits no file outside popover/: a font or image there is unreachable and uncounted', () => {
    expect(existsSync(join(OUTPUT, 'assets'))).toBe(false);
  });

  it('every file its stylesheets load is under popover/', () => {
    for (const file of popoverFiles.filter((f) => f.endsWith('.css'))) {
      // `%23a` and `#a` are references within an SVG written into the CSS, not files.
      for (const m of read(file).matchAll(/url\(\s*["']?(?!data:|#|%23)([^"')]+)/g)) {
        expect(m[1], `${file} loads ${m[1]}`).toMatch(/^(\/popover\/|\.\/)/);
      }
    }
  });
});

describe('dialog size limit', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'tagged-dialog-size-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  const plant = (name: string) => {
    const copy = join(scratch, name);
    cpSync(join(OUTPUT, 'popover.html'), join(copy, 'popover.html'));
    cpSync(join(OUTPUT, 'popover'), join(copy, 'popover'), { recursive: true });
    expect(dialogBytes(copy)).toEqual(dialogBytes(OUTPUT));
    return copy;
  };

  it('is within both limits', () => {
    expect(dialogBytes(OUTPUT).old).toBeLessThanOrEqual(OLD_BYTES_LIMIT);
    expect(dialogBytes(OUTPUT).new).toBeLessThanOrEqual(NEW_BYTES_LIMIT);
  });

  it('is exceeded when what every opening loads grows', () => {
    const copy = plant('old');
    const shared = loadedAtStart(copy, 'popover.html').find((f) => /\/shared-.*\.js$/.test(f));
    appendFileSync(join(copy, shared as string), Buffer.alloc(100_000));
    expect(dialogBytes(copy).old).toBeGreaterThan(OLD_BYTES_LIMIT);
  });

  it('is exceeded when a large file is added for the new interface', () => {
    const copy = plant('new');
    writeFileSync(join(copy, 'popover', 'font-big.woff2'), Buffer.alloc(100_000));
    expect(dialogBytes(copy).new).toBeGreaterThan(NEW_BYTES_LIMIT);
  });
});
