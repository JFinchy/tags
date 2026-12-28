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
  minimum_chrome_version?: string;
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
    // The new interface's own stylesheet (next-*.css) is separate; tests/dialog.test.ts covers it.
    const cssFiles = readdirSync(dir).filter((f) => f.startsWith('shared-') && f.endsWith('.css'));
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

  it('needs Chrome 135: `clip-path: shape()` and the styleable select of the new interface', () => {
    expect(manifest.minimum_chrome_version).toBe('135');
  });

  it('requests exactly the M2b-3 permissions: plus unlimitedStorage (M4) and system.display (M4b) and favicon, none adds a warning', () => {
    expect([...(manifest.permissions ?? [])].sort()).toEqual([
      'activeTab',
      'alarms',
      'bookmarks',
      // Site icons in Reading, from Chrome's cache. No new warning beside `tabs`.
      'favicon',
      'offscreen',
      'scripting',
      'storage',
      'system.cpu',
      // M4b: work areas for window tiling. No install warning.
      'system.display',
      'system.memory',
      'tabGroups',
      'tabs',
      'unlimitedStorage',
    ]);
  });

  it('has optional cookies and localhost hosts only, all optional (M3 profiles), plus notifications', () => {
    // Optional: nothing is asked at install, and the install-time list above is unchanged. Each
    // is requested only from a user gesture — the settings toggles' click handlers (§7.2).
    // The hosts are exactly the default scoped hosts of a profile pattern (§7.2): no wildcard,
    // no user-added hosts here; those arrive through `permissions.request` at runtime.
    // M4-3b: `sessions` (tabs from other devices), requested from the Settings click.
    expect([...(manifest.optional_permissions ?? [])].sort()).toEqual([
      'browsingData',
      'cookies',
      'management',
      'notifications',
      'sessions',
    ]);
    expect(manifest.permissions ?? []).not.toContain('browsingData');
    expect(manifest.permissions ?? []).not.toContain('management');
    expect(manifest.permissions ?? []).not.toContain('sessions');
    expect(manifest.permissions ?? []).not.toContain('cookies');
    expect(manifest.permissions ?? []).not.toContain('notifications');
    expect(manifest.optional_host_permissions).toEqual([
      'http://localhost/*',
      'http://127.0.0.1/*',
      // M4: "index the text of every stashed page", asked from that checkbox's click.
      '<all_urls>',
    ]);
  });

  it('has no install-time host permissions and no content scripts', () => {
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

  it('never lets a web page load `_favicon`: it would tell which sites were visited', () => {
    const exposed = manifest.web_accessible_resources?.flatMap((e) => e.resources) ?? [];
    for (const resource of exposed) {
      const pattern = resource.replace(/^\//, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      const matches = new RegExp(`^${pattern.replaceAll('*', '.*')}$`);
      expect(matches.test('_favicon/'), resource).toBe(false);
    }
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

  it('has no externally_connectable, key, incognito override or CSP beyond bundled WASM', () => {
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.key).toBeUndefined();
    expect(manifest.incognito).toBeUndefined();
    // Exactly this, approved for the on-device search model: WebAssembly may compile; no remote
    // script and no JavaScript eval. Any looser string must fail here.
    expect(manifest.content_security_policy).toEqual({
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    });
  });

  it('suggests Alt+T to open Tagged, and no other key', () => {
    expect(Object.keys(manifest.commands ?? {}).sort()).toEqual([
      'open-palette',
      'previous-tab',
      'stash-tab',
      'swap-panes',
      'tag-tab',
      'tile-halves',
      'tile-left',
      'tile-right',
    ]);
    for (const [name, command] of Object.entries(manifest.commands ?? {})) {
      expect(command.suggested_key, name).toEqual(
        name === 'open-palette' ? { default: 'Alt+T' } : undefined
      );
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
