import { describe, expect, it } from 'vitest';
import { chunkFor } from './chunks';

const SRC = '/repo/apps/tagged';
const id = (p: string) => `${SRC}/${p}`;

/** A module graph given as `module: [its importers]`. */
function graph(importers: Record<string, string[]>) {
  return (m: string) => ({ importers: importers[m] ?? [], dynamicImporters: [] });
}

const gate = id('src/ui/ui-switch.tsx');
const main = id('entrypoints/popover/main.tsx');
const next = id('src/ui/next/next.tsx');
const oldApp = id('src/ui/TaggedApp.tsx');
const icons = '/repo/node_modules/icons/index.js';
const react = '/repo/node_modules/react/index.js';
const onlyNew = id('src/domain/history/log.ts');

const info = graph({
  [gate]: [main],
  [next]: [gate],
  [oldApp]: [main],
  [icons]: [next],
  [react]: [next, oldApp],
  [onlyNew]: [next],
});

describe('which chunk a module goes to', () => {
  it('leaves the new interface to Rollup, so what it loads lazily stays lazy', () => {
    expect(chunkFor(next, info)).toBeUndefined();
    expect(chunkFor(id('src/ui/next/next.css'), info)).toBeUndefined();
    expect(chunkFor(id('src/ui/next/site/SiteScreen.tsx'), info)).toBeUndefined();
    expect(chunkFor(id('src/ui/next/settings/page/index.tsx'), info)).toBeUndefined();
  });

  it('puts what the new screens share in one file with a fixed name', () => {
    for (const file of ['parts/TagSuggest.tsx', 'use-rpc.ts', 'Screen.tsx', 'site/rule.ts'])
      expect(chunkFor(id(`src/ui/next/${file}`), info)).toBe('parts');
    expect(chunkFor(id('src/ui/next/themes/dark.css'), info)).toBeUndefined();
  });

  it('keeps the old interface and the switch in the shared chunk', () => {
    expect(chunkFor(oldApp, info)).toBe('shared');
    expect(chunkFor(gate, info)).toBe('shared');
  });

  it('keeps what only the new interface needs out of the old one', () => {
    expect(chunkFor(icons, info)).toBeUndefined();
    expect(chunkFor(onlyNew, info)).toBeUndefined();
  });

  it('shares what both need', () => {
    expect(chunkFor(react, info)).toBe('shared');
  });

  it('follows a chain of importers, and survives a cycle', () => {
    const a = '/repo/node_modules/a.js';
    const b = '/repo/node_modules/b.js';
    expect(chunkFor(b, graph({ [a]: [next, b], [b]: [a], [next]: [gate] }))).toBeUndefined();
    expect(chunkFor(b, graph({ [a]: [b], [b]: [a] }))).toBe('shared');
  });

  it('keeps the preload helper shared: in a new chunk it would load that chunk always', () => {
    const helper = '\0vite/preload-helper.js';
    expect(chunkFor(helper, graph({ [helper]: [gate, next] }))).toBe('shared');
  });

  it('leaves the model runtime and the entry files to Rollup', () => {
    expect(chunkFor('/repo/node_modules/onnxruntime-web/x.mjs', info)).toBeUndefined();
    expect(chunkFor(main, info)).toBeUndefined();
  });
});
