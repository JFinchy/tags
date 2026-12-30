import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  type FakeModelServer,
  startFakeModelServer,
} from '../apps/tagged/src/test-support/fake-model-server';
import {
  type Harness,
  type LaunchedExtension,
  launchExtension,
  openHarness,
} from './support/extension-fixture';
import { type LocalSite, startLocalSite } from './support/local-site';
import { TAGGED_EXTENSION, TAGGED_EXTENSION_PATH } from './support/tagged-fixtures';

/**
 * Tagged M4-3a in real Chromium: the local model connection and Tidy, against a fake model server
 * that sends no CORS headers. Chrome's permission prompt cannot be answered by a test, so the
 * connected case runs a throwaway COPY of the build whose manifest already holds the loopback host.
 */
let site: LocalSite;
let model: FakeModelServer;
test.beforeAll(async () => {
  site = await startLocalSite();
  model = await startFakeModelServer();
});
test.afterAll(async () => {
  await site?.close();
  await model?.close();
});

async function open(extensionPath: string) {
  const launched = await launchExtension({ ...TAGGED_EXTENSION, extensionPath });
  try {
    return { launched, harness: await openHarness(launched.context, launched.extensionId) };
  } catch (error) {
    await launched.close();
    throw error;
  }
}

const connect = (harness: Harness) =>
  harness.request('ai.set', { server: 'custom', url: model.url });

test('without the host permission nothing is sent, and the card says to reconnect', async () => {
  const { launched, harness } = await open(TAGGED_EXTENSION_PATH);
  try {
    model.seen.length = 0;
    await connect(harness);
    expect(await harness.request('ai.models', {})).toEqual({
      models: [],
      hidden: 0,
      problem: 'reconnect',
    });
    const app = await launched.context.newPage();
    await app.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings`);
    await expect(app.getByTestId('local-ai')).toContainText('Reconnect local AI');
    expect(model.seen).toHaveLength(0);
  } finally {
    await launched.close();
  }
});

test.describe('with the loopback host granted', () => {
  let copy: string;
  let launched: LaunchedExtension;
  let harness: Harness;

  test.beforeAll(async () => {
    copy = fs.mkdtempSync(path.join(os.tmpdir(), 'tagged-ai-'));
    fs.cpSync(TAGGED_EXTENSION_PATH, copy, { recursive: true });
    const file = path.join(copy, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.host_permissions = ['http://127.0.0.1/*'];
    fs.writeFileSync(file, JSON.stringify(manifest));
    ({ launched, harness } = await open(copy));
  });
  test.afterAll(async () => {
    await launched?.close();
    if (copy) fs.rmSync(copy, { recursive: true, force: true });
  });

  test('the worker reaches the local server, and Tidy waits for each click', async () => {
    await connect(harness);
    expect(await harness.request('ai.models', {})).toEqual({
      models: ['fake-big', 'fake-small'],
      hidden: 0,
    });
    await harness.request('ai.set', { model: 'fake-small' });
    const suggested = await harness.request('ai.suggestTags', {
      url: 'https://a.example/x?token=s3cret',
      title: 'A page',
      kind: 'model',
    });
    expect(suggested).toEqual({ tags: ['from-model'], source: 'local', model: 'fake-small' });
    expect(model.seen.at(-1)?.body).not.toContain('s3cret');

    const app = await launched.context.newPage();
    await app.goto(`chrome-extension://${launched.extensionId}/tagged.html#tidy`);
    for (const name of ['/alpha', '/beta']) {
      const page = await launched.context.newPage();
      await page.goto(`${site.origin}${name}`);
    }
    await app.bringToFront();
    const tabs = () =>
      app.evaluate(async (origin) => {
        const all = await chrome.tabs.query({});
        return all
          .filter((t) => (t.url || t.pendingUrl || '').startsWith(origin))
          .map((t) => t.groupId);
      }, site.origin);

    await app.getByRole('button', { name: 'Preview groups' }).click();
    await expect(app.getByLabel('Name of group 1')).toHaveValue('Model group 1');
    expect(await tabs()).toEqual([-1, -1]);
    await app.getByRole('button', { name: 'Make tab groups' }).click();
    await expect(app.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect((await tabs()).every((g) => g !== -1)).toBe(true);
    await app.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(tabs).toEqual([-1, -1]);

    await app.getByRole('button', { name: 'Preview groups' }).click();
    await app.getByRole('button', { name: 'Stash and close 2 tabs' }).click();
    await expect.poll(async () => (await tabs()).length).toBe(0);
    const saved = await app.evaluate(
      async (origin) => (await chrome.bookmarks.search(origin)).length,
      site.origin
    );
    expect(saved).toBe(2);
    await app.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await tabs()).length).toBe(2);
  });

  test('Set up AI says it is ready, and trying it asks the model about a made-up page', async () => {
    await harness.page.evaluate(() => chrome.storage.local.set({ 'ui.next': true }));
    await harness.request('ai.set', { server: 'custom', url: model.url, model: '' });
    const app = await launched.context.newPage();
    const openScreen = async () => {
      await app.goto('about:blank');
      await app.goto(`chrome-extension://${launched.extensionId}/tagged.html#settings?spot=ai`);
    };
    await openScreen();
    await expect(app.getByRole('heading', { name: 'Your AI app is connected' })).toBeVisible();
    await app.getByLabel('Model').selectOption('fake-small');
    await expect(app.getByRole('heading', { name: 'AI is ready' })).toBeVisible();
    model.seen.length = 0;
    await app.getByRole('button', { name: 'Try it' }).click();
    await expect(app.getByText(/It works\..*from-model\. From fake-small/)).toBeVisible();
    expect(model.chats()).toHaveLength(1);
    expect(model.chats()[0]?.body).toContain('Lemon cake');

    // The app is closed, then opened again: coming back is enough.
    model.models = [];
    await openScreen();
    await expect(app.getByRole('heading', { name: /has no model/ })).toBeVisible();
    model.models = ['fake-small'];
    await app.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(app.getByRole('heading', { name: 'AI is ready' })).toBeVisible();
  });
});
