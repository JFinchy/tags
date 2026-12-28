import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * Everything the in-page dialog can load is `popover.html` and `popover/*` (only those are
 * reachable by websites). Two limits, so that neither interface can grow into the other's room:
 * what the dialog loads with the `ui.next` switch off, and everything else in popover/, which the
 * new interface adds. Raise one only on purpose.
 */
export const OLD_BYTES_LIMIT = 780_000;
/**
 * Raised from 100,000 to 140,000 and 200,000 on 2026-12-26, to 250,000 on 2026-12-27 (user approved)
 * so UI-3 Tags & Workspaces load inside the dialog alongside Tabs, Settings, and History, and to
 * 300,000 the same day (user approved) for Presenting and the other release 2 screens. Raised to
 * 320,000 on 2026-12-28 (user approved). Each screen is loaded when it is first opened, so this
 * does not slow down opening the dialog. Ticket `tags-rojn` is about bringing it back down.
 */
export const NEW_BYTES_LIMIT = 320_000;

/** `page`, and everything it loads before any code runs: tags, static imports, CSS files. */
export function loadedAtStart(output: string, page: string): string[] {
  const read = (file: string) => readFileSync(join(output, file), 'utf8');
  const seen = new Set<string>();
  const queue = [...read(page).matchAll(/(?:src|href)="\/([^"]+)"/g)].map((m) => m[1] as string);
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith('.js')) {
      for (const m of read(file).matchAll(/(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+)["']/g)) {
        queue.push(posix.join(posix.dirname(file), m[1] as string));
      }
    } else if (file.endsWith('.css')) {
      for (const m of read(file).matchAll(/url\(\s*["']?\/(popover\/[^"')]+)/g)) {
        queue.push(m[1] as string);
      }
    }
  }
  return [...seen];
}

export function dialogBytes(output: string): { old: number; new: number } {
  const size = (file: string) => statSync(join(output, file)).size;
  const sum = (files: string[]) => files.reduce((total, file) => total + size(file), 0);
  const start = new Set(['popover.html', ...loadedAtStart(output, 'popover.html')]);
  const rest = readdirSync(join(output, 'popover'), { recursive: true, encoding: 'utf8' })
    .map((name) => `popover/${name}`)
    .filter((file) => !start.has(file) && statSync(join(output, file)).isFile());
  return { old: sum([...start]), new: sum(rest) };
}
