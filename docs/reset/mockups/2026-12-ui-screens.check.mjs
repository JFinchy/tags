// The list has every prototype screen, and no more of them go without a shared test than before.
// node docs/reset/mockups/2026-12-ui-screens.check.mjs
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const list = JSON.parse(readFileSync(new URL('./2026-12-ui-screens.json', import.meta.url), 'utf8'));
const page = new URL(`./${list.prototype}`, import.meta.url);
const bad = [];
const hash = createHash('sha256').update(readFileSync(page)).digest('hex');
if (hash !== list.sha256) bad.push(`The prototype changed. Update the shared tests, then set sha256 to ${hash}`);

const browser = await chromium.launch();
const tab = await browser.newPage();
await tab.goto(page.href);
await tab.click('#tab-map');
const counts = await tab.evaluate(() => ({
  map: document.querySelectorAll('#map [data-do^="go:"]').length,
  tries: [...document.querySelectorAll('[data-show]')].map((e) => e.dataset.show),
}));
await browser.close();
const tries = list.screens.filter((s) => s.id).map((s) => s.id);
const map = list.screens.length - tries.length;
if (map !== counts.map) bad.push(`The App map has ${counts.map} screens, the list has ${map}`);
for (const id of new Set(counts.tries)) if (!tries.includes(id)) bad.push(`Not in the list: ${id}`);
for (const id of tries) if (!counts.tries.includes(id)) bad.push(`Not in the prototype: ${id}`);

const { actions } = JSON.parse(readFileSync(new URL('./2026-12-ui-actions.json', import.meta.url), 'utf8'));
const read = (dir, keep) => readdirSync(new URL(dir, root)).filter((f) => keep.test(f) && !f.includes('.test.')).map((f) => readFileSync(new URL(dir + f, root), 'utf8')).join('\n');
const known = read('apps/tagged/src/background/', /^messages.*\.ts$/).matchAll(/^\s+'([a-z][A-Za-z]+(?:\.[A-Za-z]+)+)'/gm);
const oldUi = read('apps/tagged/src/ui/', /\.tsx?$/);
const sent = [...new Set([...known].map((m) => m[1]))].filter((a) => oldUi.includes(`'${a}'`));
for (const a of sent) if (!actions[a]) bad.push(`The old interface can do ${a}, and the list of actions has no place for it`);
for (const s of list.screens) {
  if (s.scenario && !existsSync(new URL(s.scenario, root))) bad.push(`${s.screen}: missing ${s.scenario}`);
}
const without = list.screens.filter((s) => !s.scenario).length;
if (without > list.withoutSharedTest) bad.push(`${without} screens have no shared test; at most ${list.withoutSharedTest} may`);
for (const d of list.allowedDifferences) {
  const missing = ['scenario', 'kind', 'reason', 'ticket', 'approved'].filter((k) => !d[k]);
  missing.push(...['expected', 'actual'].filter((k) => typeof d[k] !== 'string'));
  if (missing.length) bad.push(`Allowed difference ${d.scenario} ${d.part ?? d.kind}: no ${missing.join(', ')}`);
}
console.log(bad.length ? bad.join('\n') : `ok: ${list.screens.length} screens, ${without} without a shared test; ${sent.length} old actions, each with a new home`);
process.exit(bad.length ? 1 : 0);
