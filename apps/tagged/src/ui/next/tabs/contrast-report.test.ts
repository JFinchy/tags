import { describe, expect, it } from 'vitest';
import { THEME_IDS, THEMES } from '../themes/catalog';

/**
 * Deterministic WCAG 2.1 contrast audit across all 14 themes (`tags-9oao`).
 * REPORT ONLY — does not modify theme colors; logs every failing pair (< 4.5:1 normal text).
 */
function parseColor(raw: string): [number, number, number] {
  const s = raw.trim().toLowerCase();
  if (s === '#fff' || s === '#ffffff') return [1, 1, 1];
  if (s === '#000' || s === '#000000') return [0, 0, 0];
  if (s.startsWith('#') && s.length === 7) {
    return [
      Number.parseInt(s.slice(1, 3), 16) / 255,
      Number.parseInt(s.slice(3, 5), 16) / 255,
      Number.parseInt(s.slice(5, 7), 16) / 255,
    ];
  }
  const m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(s);
  if (!m) throw new Error(`Unsupported color: ${raw}`);
  const L = m[2] === '%' ? Number(m[1]) / 100 : Number(m[1]);
  const C = Number(m[3]);
  const H = (Number(m[4]) * Math.PI) / 180;
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  // OKLab -> LMS -> linear sRGB
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const mm = m_ * m_ * m_;
  const ss = s_ * s_ * s_;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const r = clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss);
  const enc = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  return [enc(r), enc(g), enc(bl)];
}

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function lum(rgb: [number, number, number]): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

function ratio(fg: [number, number, number], bg: [number, number, number]): number {
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function mix(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [a[0] * t + b[0] * (1 - t), a[1] * t + b[1] * (1 - t), a[2] * t + b[2] * (1 - t)];
}

const DARK_TOKENS = {
  bad: 'oklch(76% 0.14 24)',
  warn: 'oklch(82% 0.12 80)',
  tgp: 0.58,
  tge: '#fff',
  tgf: 0.24,
  tags: {
    grey: 'oklch(76% 0.012 265)',
    blue: 'oklch(76% 0.125 255)',
    purple: 'oklch(76% 0.135 300)',
    green: 'oklch(79% 0.135 155)',
    orange: 'oklch(80% 0.13 62)',
    pink: 'oklch(77% 0.14 352)',
    cyan: 'oklch(81% 0.105 212)',
    red: 'oklch(74% 0.15 24)',
    yellow: 'oklch(86% 0.135 95)',
  },
};

const LIGHT_TOKENS = {
  bad: 'oklch(50% 0.19 25)',
  warn: 'oklch(50% 0.11 70)',
  tgp: 0.64,
  tge: '#000',
  tgf: 0.19,
  tags: {
    grey: 'oklch(54% 0.014 265)',
    blue: 'oklch(56% 0.17 257)',
    purple: 'oklch(54% 0.19 300)',
    green: 'oklch(56% 0.135 155)',
    orange: 'oklch(62% 0.15 55)',
    pink: 'oklch(57% 0.19 355)',
    cyan: 'oklch(57% 0.105 220)',
    red: 'oklch(56% 0.19 25)',
    yellow: 'oklch(66% 0.13 88)',
  },
};

describe('14-theme contrast audit (report only, tags-9oao)', () => {
  it('computes WCAG 2.1 contrast for every UI pair across all 14 themes and prints failures', () => {
    const failures: string[] = [];
    for (const id of THEME_IDS) {
      const th = THEMES[id];
      const tok = th.scheme === 'dark' ? DARK_TOKENS : LIGHT_TOKENS;
      const b1 = parseColor(th.b1);
      const b2 = parseColor(th.b2);
      const ink = parseColor(th.ink);
      const go = parseColor(th.go);
      const goInk = parseColor(th.goInk);
      const well = mix(ink, b1, 0.05);
      const soft = mix(ink, b1, 0.8);
      const soft2 = mix(ink, b1, 0.84);
      const bad = parseColor(tok.bad);
      const warn = parseColor(tok.warn);
      const tge = parseColor(tok.tge);

      const press = mix(ink, b1, 0.11);
      const pairs: Array<[string, [number, number, number], [number, number, number]]> = [
        ['ink/b1', ink, b1],
        ['ink/b2', ink, b2],
        ['ink/well', ink, well],
        ['ink/press', ink, press],
        ['soft/b1', soft, b1],
        ['soft/b2', soft, b2],
        ['soft/well', soft, well],
        ['soft/press', soft, press],
        ['soft-2/b1', soft2, b1],
        ['goInk/go', goInk, go],
        ['bad/b1', bad, b1],
        ['bad/well', bad, well],
        ['warn/b1', warn, b1],
        ['warn/well', warn, well],
      ];
      for (const [name, hex] of Object.entries(tok.tags)) {
        const tg = parseColor(hex);
        const chipBg = mix(tg, b1, tok.tgf);
        const chipFg = mix(tg, tge, tok.tgp);
        pairs.push([`tag-${name}`, chipFg, chipBg]);
      }

      let minR = Number.POSITIVE_INFINITY;
      let minLabel = '';
      for (const [label, fg, bg] of pairs) {
        const r = ratio(fg, bg);
        if (!Number.isFinite(r)) {
          throw new Error(`Non-finite ratio for ${id} ${label}: fg=${fg} bg=${bg}`);
        }
        if (r < minR) {
          minR = r;
          minLabel = label;
        }
        if (r < 4.5) failures.push(`${id} (${th.scheme}) ${label}: ${r.toFixed(2)}:1`);
      }
      console.log(`${id} (${th.scheme}) lowest: ${minLabel} ${minR.toFixed(2)}:1`);
    }
    if (failures.length > 0) {
      console.log(`CONTRAST_FAILURES (${failures.length}):\n${failures.join('\n')}`);
    } else {
      console.log('CONTRAST_FAILURES (0)');
    }
    expect(THEME_IDS.length).toBe(14);
  });
});
