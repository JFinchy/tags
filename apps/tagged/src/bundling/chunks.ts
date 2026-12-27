/**
 * Which output chunk a module of the HTML pages goes to (used by wxt.config.ts). The old interface
 * and everything both interfaces need is `shared`. The new interface, and whatever only it needs,
 * is left to Rollup: the pages import it when the `ui.next` switch is on, and what it in turn loads
 * lazily (a theme, a screen) stays a file of its own.
 */

export interface ModuleLinks {
  importers: readonly string[];
  dynamicImporters: readonly string[];
}
type GetLinks = (id: string) => ModuleLinks | undefined;

const NEXT_DIR = '/src/ui/next/';
/**
 * What the new interface's screens share gets one file of its own. Left to Rollup it is several,
 * named after whichever module comes first, which differs between the production and e2e builds.
 */
const NEXT_PARTS =
  /\/src\/ui\/next\/(parts\/|settings\/kit|site\/rule|history\/latest|(Screen|ConfirmButton|FullPageGate|icons|live|perms|same-page|tag-source|use-rpc)\.tsx?$)/;

/** True when every way of reaching the module goes through the new interface's folder. */
function onlyForNext(id: string, links: GetLinks): boolean {
  const seen = new Set([id]);
  const queue = [id];
  let throughNext = false;
  while (queue.length > 0) {
    const info = links(queue.pop() as string);
    const importers = [...(info?.importers ?? []), ...(info?.dynamicImporters ?? [])];
    // An entry of its own: something other than the new interface starts it.
    if (importers.length === 0) return false;
    for (const importer of importers) {
      if (importer.includes(NEXT_DIR)) throughNext = true;
      else if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
    }
  }
  return throughNext;
}

export function chunkFor(id: string, links: GetLinks): 'shared' | 'parts' | undefined {
  // The model runtime is loaded only by the offscreen page's dynamic import: it must not ride along
  // in the shared chunk every page loads.
  if (/@huggingface|onnxruntime/.test(id)) return undefined;
  // Vite's helper for `import()`: in a new chunk, every page would import that chunk to get it.
  if (id.includes('vite/preload-helper')) return 'shared';
  if (NEXT_PARTS.test(id)) return 'parts';
  if (id.includes(NEXT_DIR)) return undefined;
  const shared =
    id.includes('node_modules') ||
    id.includes('/src/ui/') ||
    id.includes('/src/domain/') ||
    id.includes('.css');
  if (!shared) return undefined;
  return onlyForNext(id, links) ? undefined : 'shared';
}
