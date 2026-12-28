import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, TAGGED_EXTENSION_PATH } from './support/tagged-fixtures';

/**
 * UI-8 Stored data (`tags-4mpm`, `tags-92i9`) in real Chrome: what the fake cannot promise, above
 * all that one cookie can be deleted without its namesakes. Chrome's permission prompt cannot be
 * answered here, so this runs on a copy of the build that holds the same optional access.
 */
test.describe.configure({ mode: 'serial' });

let site: LocalSite;
let dir: string;
let launched: LaunchedExtension;
let harness: Harness;

test.beforeAll(async () => {
  site = await startLocalSite();
  dir = await mkdtemp(path.join(tmpdir(), 'tagged-ui8-'));
  await cp(TAGGED_EXTENSION_PATH, dir, { recursive: true });
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.permissions.push('cookies', 'browsingData');
  manifest.optional_permissions = ['notifications'];
  manifest.host_permissions = ['http://localhost/*'];
  delete manifest.optional_host_permissions;
  await writeFile(file, JSON.stringify(manifest));
  launched = await launchExtension({ ...TAGGED_EXTENSION, extensionPath: dir }, '');
  harness = await openHarness(launched.context, launched.extensionId);
});
test.afterAll(async () => {
  await launched?.close();
  await site?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const cookies = async () =>
  (await launched.context.cookies([site.altOrigin, `${site.altOrigin}/app`]))
    .map((c) => `${c.name} ${c.path} ${c.value} ${c.httpOnly}`)
    .sort();
const list = async () => {
  const r = await harness.request('stored.list', { origin: site.altOrigin });
  if (r.status !== 'ok') throw new Error(r.status);
  return r;
};
const cookieAt = (at: string) => ({
  type: 'cookie' as const,
  key: 'sid',
  path: at,
  domain: 'localhost',
});

test('reads, changes, deletes one of two namesakes, takes it back, and clears all but cookies', async () => {
  const origin = site.altOrigin;
  const page = await launched.context.newPage();
  await page.goto(`${origin}/app/x`);
  await page.evaluate(() => {
    localStorage.setItem('__proto__', 'odd');
    localStorage.setItem('debug', 'true');
    sessionStorage.setItem('big', 'x'.repeat(1_000_000));
  });
  await launched.context.addCookies([
    { name: 'sid', value: 'root', url: `${origin}/`, httpOnly: true },
    { name: 'sid', value: 'deep', domain: 'localhost', path: '/app', httpOnly: true },
  ]);
  const before = ['sid / root true', 'sid /app deep true'];
  expect(await cookies()).toEqual(before);

  const { items, tabId } = await list();
  expect(items.map((i) => `${i.type} ${i.key} ${i.path ?? ''}`).sort()).toEqual([
    'cookie sid /',
    'cookie sid /app',
    'local __proto__ ',
    'local debug ',
    'session big ',
  ]);
  expect(items.find((i) => i.key === 'big')?.value).toHaveLength(1_000_000);

  const ref = { type: 'local' as const, key: 'debug' };
  const off = await harness.request('stored.change', {
    origin,
    tabId,
    from: ref,
    to: { ...ref, value: 'false' },
  });
  expect(off).toMatchObject({ done: true });
  expect(await page.evaluate(() => localStorage.getItem('debug'))).toBe('false');

  // The one for `/app` goes and the other stays; Undo puts it back with its settings.
  for (const [at, left] of [
    ['/app', 'sid / root true'],
    ['/', 'sid /app deep true'],
  ] as const) {
    const gone = await harness.request('stored.change', { origin, tabId, from: cookieAt(at) });
    expect(gone, at).toMatchObject({ done: true });
    expect(await cookies(), at).toEqual([left]);
    const back = await harness.request('history.undo', { id: gone.step as string });
    expect(back, at).toMatchObject({ ok: true });
    expect(await cookies(), at).toEqual(before);
  }

  const cleared = await harness.request('stored.clear', { origin, confirm: true });
  expect(cleared).toEqual({ cleared: 3 });
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect(await cookies()).toEqual(before);
  // What was cleared took its Undo with it.
  const { entries } = await harness.request('history.list', {});
  expect(entries.find((e) => e.id === off.step)?.gone).toBe(true);
  await page.close();
});

test('without an open page there is nothing to read or change', async () => {
  const origin = site.altOrigin;
  expect(await harness.request('stored.list', { origin })).toMatchObject({ status: 'none' });
});
