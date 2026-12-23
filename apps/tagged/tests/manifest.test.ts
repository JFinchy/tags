import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * L0 manifest permission snapshot (reset proposal §7.2 / §7.8): a Web Store rejection guard.
 * Fails if `<all_urls>` host access, a content script or a permission no code uses sneaks in.
 * Each later permission is added here in the same change as the feature that needs it.
 */

const OUTPUT = join(import.meta.dirname, '..', '.output', 'chrome-mv3');
const manifestPath = join(OUTPUT, 'manifest.json');

if (!existsSync(manifestPath)) {
  throw new Error(
    `No build at ${manifestPath}. Run \`pnpm turbo run test:manifest --filter=@tag-manager/tagged\` ` +
      '(builds first) or `pnpm build` in apps/tagged.'
  );
}

interface Manifest {
  name: string;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: unknown[];
  commands?: Record<string, { description?: string; suggested_key?: unknown }>;
  web_accessible_resources?: Array<{
    resources: string[];
    matches?: string[];
    use_dynamic_url?: boolean;
  }>;
  background?: { service_worker?: string };
  externally_connectable?: unknown;
  key?: unknown;
  incognito?: unknown;
  content_security_policy?: unknown;
  action?: { default_popup?: string };
  omnibox?: { keyword?: string };
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;

function htmlFiles(): string[] {
  return readdirSync(OUTPUT).filter((f) => f.endsWith('.html'));
}
const refsOf = (html: string) =>
  [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1] as string);
const importsOf = (code: string) =>
  [...code.matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1] as string);

describe('build output guard (a WXT upgrade must not silently undo the chunk layout)', () => {
  it('every src/href in every html page resolves to a file on disk', () => {
    expect(htmlFiles().sort()).toEqual([
      'offscreen.html',
      'popover.html',
      'popup.html',
      'tagged.html',
    ]);
    for (const page of htmlFiles()) {
      const refs = refsOf(readFileSync(join(OUTPUT, page), 'utf8'));
      expect(refs.length, page).toBeGreaterThan(0);
      for (const ref of refs) expect(existsSync(join(OUTPUT, ref)), `${page} -> ${ref}`).toBe(true);
    }
  });

  it('tagged.html and popup.html load their own entry chunk and the shared code, all present', () => {
    for (const page of ['tagged.html', 'popup.html']) {
      const refs = refsOf(readFileSync(join(OUTPUT, page), 'utf8'));
      expect(
        refs.some((r) => r.startsWith('/chunks/')),
        `${page} entry`
      ).toBe(true);
      expect(
        refs.some((r) => r.startsWith('/popover/shared-')),
        `${page} shared`
      ).toBe(true);
      for (const ref of refs.filter((r) => r.endsWith('.js'))) {
        for (const imp of importsOf(readFileSync(join(OUTPUT, ref), 'utf8'))) {
          const target = join(OUTPUT, ref, '..', imp);
          expect(existsSync(target), `${ref} imports ${imp}`).toBe(true);
        }
      }
    }
  });

  it('every relative import inside popover/*.js stays under popover/ and exists', () => {
    const dir = join(OUTPUT, 'popover');
    const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      for (const imp of importsOf(readFileSync(join(dir, file), 'utf8'))) {
        expect(imp, `${file} imports ${imp}`).toMatch(/^\.\/[^/]+$/);
        expect(existsSync(join(dir, imp)), `${file} imports ${imp}`).toBe(true);
      }
    }
  });

  it('compiles Tailwind/DaisyUI once without leaking popup 400px overflow rules across surfaces', () => {
    const dir = join(OUTPUT, 'popover');
    const cssFiles = readdirSync(dir).filter((f) => f.endsWith('.css'));
    expect(cssFiles).toHaveLength(1);
    const css = readFileSync(join(dir, cssFiles[0] as string), 'utf8');
    expect(Buffer.byteLength(css, 'utf8')).toBeLessThan(100_000);
    expect(css.match(/@layer\s+theme\b/g) ?? []).toHaveLength(1);
    expect(css.match(/\.tg-blue\b/g) ?? []).toHaveLength(1);
    expect(css).not.toMatch(/(?:^|[},;])html,body,#root\{[^}]*(?:400px|overflow:\s*hidden)/);
    expect(css).toMatch(/html\[data-surface=["']?popup["']?\]/);
    expect(css).toMatch(/html\[data-surface=["']?popover["']?\]/);
    expect(css).toMatch(/html\[data-surface=["']?full-tab["']?\]/);

    expect(readFileSync(join(OUTPUT, 'tagged.html'), 'utf8')).toContain('data-surface="full-tab"');
    expect(readFileSync(join(OUTPUT, 'popup.html'), 'utf8')).toContain('data-surface="popup"');
    expect(readFileSync(join(OUTPUT, 'popover.html'), 'utf8')).toContain('data-surface="popover"');
  });
});

describe('built manifest (production, chrome-mv3)', () => {
  it('is named Tagged', () => {
    expect(manifest.name).toBe('Tagged');
  });

  it('requests exactly the M2b-3 permissions: M2 plus system.memory, system.cpu and offscreen (none warns)', () => {
    expect([...(manifest.permissions ?? [])].sort()).toEqual([
      'activeTab',
      'alarms',
      'bookmarks',
      'offscreen',
      'scripting',
      'storage',
      'system.cpu',
      'system.memory',
      'tabGroups',
      'tabs',
    ]);
  });

  it('has exactly one optional permission, notifications (snooze wake-up), and no optional hosts', () => {
    // Optional: nothing is asked at install, and the install-time list above is unchanged. The
    // permission is requested only from the settings toggle's click handler (§7.2, M2b-2).
    expect(manifest.optional_permissions).toEqual(['notifications']);
    expect(manifest.permissions ?? []).not.toContain('notifications');
    expect(manifest.optional_host_permissions).toBeUndefined();
  });

  it('has no host permissions and no content scripts', () => {
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
  });

  it('exposes only the popover page and its assets, with a dynamic URL', () => {
    expect(manifest.web_accessible_resources).toEqual([
      {
        resources: ['popover.html', 'popover/*'],
        matches: ['<all_urls>'],
        use_dynamic_url: true,
      },
    ]);
    // tagged.html and popup.html must not be web-accessible.
    const exposed = manifest.web_accessible_resources?.flatMap((e) => e.resources) ?? [];
    expect(exposed).not.toContain('tagged.html');
    expect(exposed).not.toContain('popup.html');
    expect(exposed).not.toContain('offscreen.html');
  });

  it('everything popover.html loads lives under popover/ (so nothing else needs exposing)', () => {
    const html = readFileSync(join(OUTPUT, 'popover.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1] as string);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(ref, ref).toMatch(/^\/popover\//);
    // And the scripts those files import stay inside the same folder.
    for (const ref of refs.filter((r) => r.endsWith('.js'))) {
      const code = readFileSync(join(OUTPUT, ref), 'utf8');
      for (const m of code.matchAll(/(?:from|import)\s*["'](\.{0,2}\/[^"']+)["']/g)) {
        expect(m[1], `${ref} imports ${m[1]}`).toMatch(/^\.\/[^/]+$/);
      }
    }
  });

  it('has no externally_connectable, key, incognito override or CSP override', () => {
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.key).toBeUndefined();
    expect(manifest.incognito).toBeUndefined();
    // Absent means MV3's default (script-src 'self'), with no 'unsafe-eval' or remote scripts.
    expect(manifest.content_security_policy).toBeUndefined();
  });

  it('declares the four commands with no suggested key (defaults are an open question, §8 Q2)', () => {
    expect(Object.keys(manifest.commands ?? {}).sort()).toEqual([
      'open-palette',
      'previous-tab',
      'stash-tab',
      'tag-tab',
    ]);
    for (const [name, command] of Object.entries(manifest.commands ?? {})) {
      expect(command.suggested_key, name).toBeUndefined();
      expect(command.description, name).toBeTruthy();
    }
  });

  it('declares the omnibox keyword `t`, which needs no permission (M2-2)', () => {
    expect(manifest.omnibox).toEqual({ keyword: 't' });
    expect(manifest.permissions ?? []).not.toContain('omnibox');
  });

  it('ships the four pages and the worker', () => {
    for (const file of ['tagged.html', 'popup.html', 'popover.html', 'background.js']) {
      expect(existsSync(join(OUTPUT, file)), file).toBe(true);
    }
    expect(manifest.background?.service_worker).toBe('background.js');
    expect(manifest.action?.default_popup).toBe('popup.html');
  });
});
