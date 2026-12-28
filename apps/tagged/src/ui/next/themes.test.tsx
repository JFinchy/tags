// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, renderHook } from '@testing-library/react';
import postcss from 'postcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICON_NAMES, Icon, TaggedLogo } from './icons';
import { loadTheme, resolveThemeId, THEME_IDS, THEMES } from './themes/catalog';
import { useNextTheme } from './themes/use-theme';

const PROTOTYPE_PATH = join(
  import.meta.dirname,
  '../../../../../docs/reset/mockups/2026-12-ui-v2.html'
);
const NEXT_DIR = import.meta.dirname;
const THEMES_DIR = join(NEXT_DIR, 'themes');

const prototypeHtml = readFileSync(PROTOTYPE_PATH, 'utf8');

function toOklab(str: string): [number, number, number] {
  const s = str.trim();
  if (s === '#fff') return [1, 0, 0];
  if (s === '#000') return [0, 0, 0];
  const m = s.match(/^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!m) throw new Error(`Unsupported color format in contrast test: ${str}`);
  const L = Number.parseFloat(m[1] as string) / 100;
  const C = Number.parseFloat(m[2] as string);
  const H = (Number.parseFloat(m[3] as string) * Math.PI) / 180;
  return [L, C * Math.cos(H), C * Math.sin(H)];
}

function oklabToLinearRgb([L, a, b]: [number, number, number]): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function mixOklab(c1: string, weight1: number, c2: string): [number, number, number] {
  const [L1, a1, b1] = toOklab(c1);
  const [L2, a2, b2] = toOklab(c2);
  const w2 = 1 - weight1;
  return [L1 * weight1 + L2 * w2, a1 * weight1 + a2 * w2, b1 * weight1 + b2 * w2];
}

function luminance(rgb: [number, number, number]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(c1: [number, number, number], c2: [number, number, number]): number {
  const l1 = luminance(oklabToLinearRgb(c1));
  const l2 = luminance(oklabToLinearRgb(c2));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('themes, tokens, font, and icons (tags-d0t7)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('matches all 14 prototype theme definitions and CSS files verbatim', () => {
    const match = prototypeHtml.match(/const THEMES = (\{[\s\S]*?\});/);
    expect(match).not.toBeNull();
    const protoThemes = JSON.parse(match?.[1] as string) as Record<
      string,
      [string, 'dark' | 'light', string, string, string, string, string, string]
    >;

    expect(THEME_IDS).toEqual(Object.keys(protoThemes));
    for (const [id, [label, scheme, b1, b2, b3, ink, go, goInk]] of Object.entries(protoThemes)) {
      const meta = THEMES[id as keyof typeof THEMES];
      expect(meta).toEqual({ id, label, scheme, b1, b2, b3, ink, go, goInk });
      const css = readFileSync(join(THEMES_DIR, `${id}.css`), 'utf8');
      expect(css).toContain(`.tagged-next[data-theme-id="${id}"]`);
      expect(css).toContain(`--b1: ${b1};`);
      expect(css).toContain(`--b2: ${b2};`);
      expect(css).toContain(`--b3: ${b3};`);
      expect(css).toContain(`--ink: ${ink};`);
      expect(css).toContain(`--go: ${go};`);
      expect(css).toContain(`--go-ink: ${goInk};`);
    }
  });

  it('scopes every CSS rule in src/ui/next/ under .tagged-next (never :root)', () => {
    const cssFiles = [
      join(NEXT_DIR, 'tokens.css'),
      join(NEXT_DIR, 'next.css'),
      ...readdirSync(THEMES_DIR)
        .filter((f) => f.endsWith('.css'))
        .map((f) => join(THEMES_DIR, f)),
    ];
    for (const file of cssFiles) {
      const css = readFileSync(file, 'utf8');
      postcss.parse(css).walkRules((rule) => {
        const parent = rule.parent as { type: string; name?: string };
        if (parent.type === 'rule' || parent.name?.endsWith('keyframes')) return;
        for (const selector of rule.selectors) {
          expect(selector, `${file}: ${selector}`).not.toContain(':root');
          expect(selector, `${file}: ${selector}`).toMatch(/^\.tagged-next(?![a-z])/);
        }
      });
    }
  });

  it('maintains WCAG contrast >= 4.5:1 across all 14 themes and states', () => {
    for (const id of THEME_IDS) {
      const t = THEMES[id];
      const ink = toOklab(t.ink);
      const b1 = toOklab(t.b1);
      const b2 = toOklab(t.b2);
      const b3 = toOklab(t.b3);
      const floatBg = t.scheme === 'light' ? b1 : mixOklab(t.ink, 0.06, t.b1);
      const wellBg = mixOklab(t.ink, 0.05, t.b1);
      const soft = mixOklab(t.ink, 0.8, t.b1);
      const soft2 = mixOklab(t.ink, 0.84, t.b1);
      const go = toOklab(t.go);
      const goInk = toOklab(t.goInk);
      const bad = toOklab(t.scheme === 'dark' ? 'oklch(76% .14 24)' : 'oklch(50% .19 25)');
      const warn = toOklab(t.scheme === 'dark' ? 'oklch(82% .12 80)' : 'oklch(50% .11 70)');

      const checks: Array<[string, number]> = [
        ['ink/b1', contrastRatio(ink, b1)],
        ['ink/b2', contrastRatio(ink, b2)],
        ['ink/b3', contrastRatio(ink, b3)],
        ['ink/float', contrastRatio(ink, floatBg)],
        ['ink/well', contrastRatio(ink, wellBg)],
        ['soft/b1', contrastRatio(soft, b1)],
        ['soft/b2', contrastRatio(soft, b2)],
        ['soft2/b1', contrastRatio(soft2, b1)],
        ['goInk/go', contrastRatio(goInk, go)],
        ['bad/b1', contrastRatio(bad, b1)],
        ['warn/b1', contrastRatio(warn, b1)],
      ];
      for (const [pair, ratio] of checks) {
        expect(ratio, `${id} ${pair} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('handles missing/unknown stored theme and follows live OS light/dark switches', async () => {
    expect(resolveThemeId(undefined, false)).toBe('graphite');
    expect(resolveThemeId(undefined, true)).toBe('porcelain');
    expect(resolveThemeId('nonexistent-theme', true)).toBe('porcelain');
    expect(resolveThemeId('nonexistent-theme', false)).toBe('graphite');
    expect(resolveThemeId('light', false)).toBe('porcelain');
    expect(resolveThemeId('dark', true)).toBe('graphite');
    expect(resolveThemeId('nord', false)).toBe('nord');

    let listener: ((event: MediaQueryListEvent) => void) | undefined;
    const media = {
      matches: false,
      addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listener = cb;
      },
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', () => media);

    const { result, rerender } = renderHook(({ stored }) => useNextTheme(stored), {
      initialProps: { stored: undefined as string | undefined },
    });
    expect(result.current.themeId).toBe('graphite');
    expect(result.current.scheme).toBe('dark');

    act(() => {
      listener?.({ matches: true } as MediaQueryListEvent);
    });
    expect(result.current.themeId).toBe('porcelain');
    expect(result.current.scheme).toBe('light');

    // Explicit stored theme ignores OS change.
    rerender({ stored: 'dracula' });
    expect(result.current.themeId).toBe('dracula');
    expect(result.current.scheme).toBe('dark');
    await act(async () => {
      await loadTheme('dracula');
    });
  });

  it('draws only icons the prototype has, and renders SVG elements cleanly', () => {
    const match = prototypeHtml.match(/const ICONS = (\{[\s\S]*?\});/);
    expect(match).not.toBeNull();
    const protoIcons = JSON.parse(match?.[1] as string) as Record<string, string>;
    // Those nothing draws yet are left out: the dialog over websites has a size limit.
    expect(Object.keys(protoIcons)).toEqual(expect.arrayContaining([...ICON_NAMES]));

    const { container } = render(
      <div>
        <TaggedLogo />
        {ICON_NAMES.map((name) => (
          <Icon key={name} name={name} />
        ))}
      </div>
    );
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(ICON_NAMES.length + 1);
    for (const svg of svgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    }
  });
});
