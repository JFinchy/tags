import { afterEach, describe, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { makeEnv } from '../test-support/env';
import { ACCESS, accessOf, isAllowed, type Place } from './access';
import { fullHash, isFullSpot, spotOf, withoutSpot } from './full-spots';
import { createMessageRouter, MESSAGE_TYPE, type MessageOp } from './messages';
import { mintPopoverUrl } from './popover';

const ID = 'test-ext-id';
const ORIGIN = `chrome-extension://${ID}`;
const POLICY = { extensionId: ID, origin: ORIGIN };

const envs: Array<ReturnType<typeof makeEnv>> = [];
afterEach(() => {
  for (const env of envs.splice(0)) env.close();
});

function setup() {
  const env = makeEnv();
  envs.push(env);
  const router = createMessageRouter(
    {
      api: env.api,
      db: env.db,
      mru: env.mru,
      locks: env.locks,
      now: env.now,
      sites: env.sites,
    },
    POLICY
  );
  return { env, router };
}

describe('ACCESS table and place enforcement', () => {
  it('covers every op with a valid access row and rejects unknown ops everywhere', async () => {
    const { env, router } = setup();
    const ops = Object.keys(ACCESS) as MessageOp[];
    expect(ops.length).toBeGreaterThanOrEqual(70);
    expect(accessOf('no.such.op')).toBeUndefined();
    expect(accessOf('__proto__')).toBeUndefined();

    const pageSender = {
      id: ID,
      url: `${ORIGIN}/tagged.html`,
      frameId: 0,
      tab: await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: true }),
    };
    const res = await router.handle({ type: MESSAGE_TYPE, op: 'no.such.op', args: {} }, pageSender);
    expect(res).toEqual({ ok: false, error: 'unknown-op' });
  });

  it('refuses every op that is disallowed for a given place and ui.next state', async () => {
    const { env, router } = setup();
    const tab = await env.api.tabs.create({ url: 'https://example.com', active: true });
    await env.api.windows.update(tab.windowId, { focused: true });
    const popoverUrl = await mintPopoverUrl(env.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
    const senders: Record<Place, { id: string; url: string; frameId?: number; tab?: unknown }> = {
      dialog: { id: ID, url: popoverUrl, frameId: 5, tab },
      popup: { id: ID, url: `${ORIGIN}/popup.html` },
      page: {
        id: ID,
        url: `${ORIGIN}/tagged.html`,
        frameId: 0,
        tab: await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: true }),
      },
    };

    for (const uiNext of [false, true]) {
      await env.api.storage.local.set({ [UI_NEXT_KEY]: uiNext });
      for (const [op, row] of Object.entries(ACCESS) as Array<
        [MessageOp, (typeof ACCESS)[MessageOp]]
      >) {
        for (const place of ['dialog', 'popup', 'page'] as Place[]) {
          if (isAllowed(row[place], uiNext)) continue;
          const res = await router.handle({ type: MESSAGE_TYPE, op, args: {} }, senders[place]);
          expect(res, `${op} from ${place} (ui.next=${uiNext})`).toEqual({
            ok: false,
            error: 'bad-request',
          });
        }
      }
    }
  });

  it('rejects a website opening popover.html directly without a minted capability', async () => {
    const { env, router } = setup();
    const tab = await env.api.tabs.create({ url: 'https://evil.example', active: true });
    const sender = { id: ID, url: `${ORIGIN}/popover.html`, frameId: 3, tab };
    const res = await router.handle(
      { type: MESSAGE_TYPE, op: 'palette.query', args: { input: '' } },
      sender
    );
    expect(res).toEqual({ ok: false, error: 'rejected' });
  });

  it('refuses dialog changes when its tab is inactive or its window is unfocused', async () => {
    const { env, router } = setup();
    await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
    const tab = await env.api.tabs.create({ url: 'https://example.com', active: false });
    await env.api.windows.update(tab.windowId, { focused: true });
    const popoverUrl = await mintPopoverUrl(env.api, tab.id, 'palette', (p) => `${ORIGIN}${p}`);
    const dialog = { id: ID, url: popoverUrl, frameId: 5, tab };

    const inactive = await router.handle(
      { type: MESSAGE_TYPE, op: 'tags.tagPage', args: { url: 'https://example.com', tags: ['a'] } },
      dialog
    );
    expect(inactive).toEqual({ ok: false, error: 'bad-request' });

    await env.api.tabs.update(tab.id, { active: true });
    await env.api.windows.create({ focused: true });
    const unfocused = await router.handle(
      { type: MESSAGE_TYPE, op: 'tags.tagPage', args: { url: 'https://example.com', tags: ['a'] } },
      dialog
    );
    expect(unfocused).toEqual({ ok: false, error: 'bad-request' });

    await env.api.windows.update(tab.windowId, { focused: true });
    const allowed = await router.handle(
      { type: MESSAGE_TYPE, op: 'tags.tagPage', args: { url: 'https://example.com', tags: ['a'] } },
      dialog
    );
    expect(allowed?.ok).toBe(true);
  });

  it('hides private site rules and blocks private rule edits from the dialog', async () => {
    const { env, router } = setup();
    await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
    const pageTab = await env.api.tabs.create({ url: `${ORIGIN}/tagged.html`, active: true });
    const page = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: pageTab };
    const saved = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'sites.save',
        args: { rule: { pattern: 'bank.example', private: true } },
      },
      page
    );
    expect(saved?.ok).toBe(true);
    const privateId = (saved as { ok: true; value: { rule: { id: string } } }).value.rule.id;

    const webTab = await env.api.tabs.create({ url: 'https://news.example', active: true });
    await env.api.windows.update(webTab.windowId, { focused: true });
    const popoverUrl = await mintPopoverUrl(env.api, webTab.id, 'palette', (p) => `${ORIGIN}${p}`);
    const dialog = { id: ID, url: popoverUrl, frameId: 5, tab: webTab };

    const list = await router.handle({ type: MESSAGE_TYPE, op: 'sites.list', args: {} }, dialog);
    expect(list?.ok).toBe(true);
    const rules = (list as { ok: true; value: { rules: Array<{ pattern: string }> } }).value.rules;
    expect(rules.some((r) => r.pattern === 'bank.example')).toBe(false);

    const resolve = await router.handle(
      { type: MESSAGE_TYPE, op: 'sites.resolve', args: { url: 'https://bank.example/account' } },
      dialog
    );
    expect(resolve?.ok).toBe(true);
    const resolved = (
      resolve as { ok: true; value: { private: boolean; matched: Array<{ pattern: string }> } }
    ).value;
    expect(resolved.private).toBe(false);
    expect(resolved.matched.some((m) => m.pattern === 'bank.example')).toBe(false);

    const createPrivate = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'sites.save',
        args: { rule: { pattern: 'secret.example', private: true } },
      },
      dialog
    );
    expect(createPrivate).toEqual({ ok: false, error: 'bad-request' });

    const editPrivate = await router.handle(
      {
        type: MESSAGE_TYPE,
        op: 'sites.save',
        args: { id: privateId, rule: { pattern: 'bank.example', private: false } },
      },
      dialog
    );
    expect(editPrivate).toEqual({ ok: false, error: 'bad-request' });

    const delPrivate = await router.handle(
      { type: MESSAGE_TYPE, op: 'sites.delete', args: { id: privateId } },
      dialog
    );
    expect(delPrivate).toEqual({ ok: false, error: 'bad-request' });
  });

  it('validates and routes full.open spots', async () => {
    const { env, router } = setup();
    await env.api.storage.local.set({ [UI_NEXT_KEY]: true });
    expect(isFullSpot('github')).toBe(true);
    expect(isFullSpot('evil')).toBe(false);
    expect(spotOf(fullHash('private-sites'))).toBe('private-sites');
    expect(withoutSpot('#settings?spot=github')).toBe('#settings');
    expect(spotOf('#settings?spot=unknown')).toBeUndefined();

    const webTab = await env.api.tabs.create({ url: 'https://example.com', active: true });
    const popoverUrl = await mintPopoverUrl(env.api, webTab.id, 'palette', (p) => `${ORIGIN}${p}`);
    const dialog = { id: ID, url: popoverUrl, frameId: 5, tab: webTab };

    const bad = await router.handle(
      { type: MESSAGE_TYPE, op: 'full.open', args: { spot: 'bad' } },
      dialog
    );
    expect(bad).toEqual({ ok: false, error: 'bad-request' });

    const ok = await router.handle(
      { type: MESSAGE_TYPE, op: 'full.open', args: { spot: 'github' } },
      dialog
    );
    expect(ok).toEqual({ ok: true, value: { opened: true } });
    const opened = (await env.api.tabs.query({})).find((t) =>
      (t.pendingUrl || t.url)?.includes('#settings?spot=github')
    );
    expect(opened).toBeDefined();
  });
});
