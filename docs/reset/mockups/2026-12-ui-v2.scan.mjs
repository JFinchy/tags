// Opens every screen of the App map and looks for wrong text, covered or cut buttons and missing names.
// node docs/reset/mockups/2026-12-ui-v2.scan.mjs [folder for screenshots]
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'tagged-scan-')); mkdirSync(out, { recursive: true });
const b = await chromium.launch(); const U = new URL('./2026-12-ui-v2.html', import.meta.url);
const scan = () => {
  const out = [], root = [...document.querySelectorAll('#pal, #full, #omni')].filter((e) => !e.hidden && e.checkVisibility()); const vis = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  for (const R of root) { const text = R.innerText;
    for (const m of text.matchAll(/undefined|NaN|\[object|null\b|\$\{|\b1 (?:pages|tabs|minutes|links|days|hours|sites|tags|workspaces|quotes|results|bookmarks)\b| {2,}|\bShelf\b|\bSnapshots?\b|[^.]\.\.(?!\.)|\b0 min/g)) out.push(`text “${text.slice(Math.max(0, m.index - 25), m.index + 35).replace(/\n/g, '⏎')}”`);
    for (const e of R.querySelectorAll('button, a, input, select, textarea, [role=option]')) { if (!vis(e) || e.closest('.pop')) continue; const q = e.getBoundingClientRect(); if (!q.width) continue; const name = (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.closest('label')?.innerText || '').trim().slice(0, 34), who = `${e.tagName}${e.id ? '#' + e.id : ''} “${name}”`;
      if (!name) out.push(`no name: ${who} ${e.outerHTML.slice(0, 80)}`);
      const x = q.x + q.width / 2, y = q.y + q.height / 2, box = e.closest('.list, .full-body, .panel'), bb = box?.getBoundingClientRect(); const seen = x > 0 && y > 0 && x < innerWidth && y < innerHeight && (!bb || (y > bb.top + 2 && y < bb.bottom - 26));
      if (seen && e.getAttribute('role') !== 'option') { const h = document.elementFromPoint(x, y); if (h && !(e.closest('#full') && !h.closest('#full')) && !e.contains(h) && !h.contains(e) && !h.closest('label')?.contains(e) && !h.closest('.bulk, .said, .tools, .list-head, .peek')) out.push(`covered: ${who} by ${h.tagName}.${h.className?.baseVal ?? h.className}`); }
      if (seen && e.matches('button') && q.height < 18) out.push(`small ${Math.round(q.width)}x${Math.round(q.height)}: ${who}`);
      if (e.matches('button') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== 'ellipsis' && !e.matches('.key, .fold') && !/^(red|orange|yellow|green|cyan|blue|purple|pink|grey)$/.test(name)) out.push(`cut: ${who}`);
      if (e.matches('input') && e.placeholder && !e.value) { const c = document.createElement('canvas').getContext('2d'), s = getComputedStyle(e); c.font = s.font; if (c.measureText(e.placeholder).width > e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 2) out.push(`placeholder cut: ${who} “${e.placeholder}”`); }
    }
    const lines = [...R.querySelectorAll('.line, .list-head, header')].filter(vis).map((x) => x.innerText.replace(/\s+/g, ' ')); for (const l of lines) if (/(\b\d+ \w+\b).*\b\1\b/.test(l)) out.push(`said twice: ${l.slice(0, 90)}`);
    const go = [...R.querySelectorAll('.btn.go')].filter((e) => vis(e) && !e.closest('.bulk')); if (go.length > 1) out.push(`${go.length} main buttons: ${go.map((x) => x.innerText.trim()).join(' / ')}`);
    const ids = [...document.querySelectorAll('[id]')].map((x) => x.id), dup = ids.filter((x, i) => ids.indexOf(x) !== i); if (dup.length) out.push(`same id twice: ${[...new Set(dup)].slice(0, 5)}`);
    for (const e of R.querySelectorAll('.t, .what small, .soft, p, h2, h3')) { if (!vis(e)) continue; const s = getComputedStyle(e); if (e.scrollWidth > e.clientWidth + 2 && s.overflow !== 'visible' && s.textOverflow === 'clip' && s.display !== 'inline') out.push(`clipped: “${e.innerText.slice(0, 40)}”`); }
  } const bad = document.querySelectorAll('[data-do]'); const miss = new Set(); for (const e of bad) { const k = e.dataset.do.split(':')[0]; if (!window.__do?.includes(k)) miss.add(k); } if (window.__do && miss.size) out.push(`button does nothing: ${[...miss]}`);
  return [...new Set(out)];
};
const html = readFileSync(U, 'utf8'); const mark = html.lastIndexOf('</script>'); writeFileSync(join(out, 'page.html'), html.slice(0, mark) + '\nwindow.__do = Object.keys(DO);\n' + html.slice(mark)); const A = pathToFileURL(join(out, 'page.html')).href;
const N = 4, all = {}, total = async () => { const p = await b.newPage(); await p.goto(A); await p.click('#tab-map'); const n = await p.locator('#map [data-do^="go:"]').count(); await p.close(); return n; }; const n = await total();
await Promise.all(Array.from({ length: N }, async (_, w) => { for (let i = w; i < n; i += N) { const p = await b.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: i % 2 ? 'light' : 'dark', deviceScaleFactor: 1.5, reducedMotion: 'reduce' }); const errs = []; p.on('pageerror', (e) => errs.push('ERROR ' + e.message)); p.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text())); p.setDefaultTimeout(4000); await p.goto(A); await p.click('#tab-map'); const g = p.locator('#map [data-do^="go:"]').nth(i), name = await g.innerText(); await g.click(); await p.waitForTimeout(250); const o = await p.evaluate(scan); const full = await p.evaluate(() => !document.getElementById('full').hidden && !document.getElementById('full').classList.contains('small') && document.getElementById('pal').hidden); await p.screenshot({ path: join(out, `${String(i).padStart(2, '0')}.png`), clip: full ? { x: 0, y: 40, width: 1110, height: 850 } : { x: 190, y: 40, width: 744, height: 790 } }); all[`${i} ${name}`] = [...errs, ...o]; await p.close(); } }));
const by = {}; for (const [k, l] of Object.entries(all)) for (const x of l) (by[x] ??= []).push(k); for (const [x, l] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) console.log(`${l.length}× ${x}   [${l.slice(0, 3).join(', ')}]`); console.log(`${n} screens, pictures in ${out}`); await b.close(); process.exit(Object.keys(by).length ? 1 : 0);
