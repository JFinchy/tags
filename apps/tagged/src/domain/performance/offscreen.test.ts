import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { createOffscreenManager, OFFSCREEN_REASONS_KEY } from './offscreen';

const setup = () => {
  const api = createFakeChromeApi();
  return { api, mgr: createOffscreenManager(api) };
};
const created = (api: ReturnType<typeof createFakeChromeApi>) =>
  api.fake.log.filter((e) => e.op === 'offscreen.createDocument' && e.outcome === 'ok').length;

describe('the offscreen manager (one document, shared by reasons)', () => {
  it('creates one document with the battery reason', async () => {
    const { api, mgr } = setup();
    await mgr.ensure('BATTERY_STATUS');
    expect(api.fake.offscreenDocument).toEqual({
      url: 'offscreen.html',
      reasons: ['BATTERY_STATUS', 'WORKERS'],
    });
  });

  it('ensuring the same reason twice makes no second document', async () => {
    const { api, mgr } = setup();
    await mgr.ensure('BATTERY_STATUS');
    await mgr.ensure('BATTERY_STATUS');
    expect(created(api)).toBe(1);
  });

  it('two callers racing to create it end with exactly one document and no error', async () => {
    const { api, mgr } = setup();
    await Promise.all([
      mgr.ensure('BATTERY_STATUS'),
      mgr.ensure('BATTERY_STATUS'),
      mgr.ensure('WORKERS'),
    ]);
    expect(api.fake.offscreenDocument?.reasons).toEqual(['BATTERY_STATUS', 'WORKERS']);
    expect(await mgr.wanted()).toEqual(['BATTERY_STATUS', 'WORKERS']);
  });

  it('two managers (two contexts) racing: the loser adopts the winner, still one document', async () => {
    const api = createFakeChromeApi();
    const a = createOffscreenManager(api);
    const b = createOffscreenManager(api);
    await Promise.all([a.ensure('BATTERY_STATUS'), b.ensure('BATTERY_STATUS')]);
    expect(api.fake.offscreenDocument?.reasons).toEqual(['BATTERY_STATUS', 'WORKERS']);
  });

  it('two reasons share it: a second reason joins the same document, never two documents', async () => {
    const { api, mgr } = setup();
    await mgr.ensure('BATTERY_STATUS');
    await mgr.ensure('WORKERS');
    expect(api.fake.offscreenDocument?.reasons).toEqual(['BATTERY_STATUS', 'WORKERS']);
    // Never more than one existed at once: every create succeeded (the fake rejects a second).
    expect(
      api.fake.log.filter((e) => e.op === 'offscreen.createDocument' && e.outcome === 'failed')
    ).toEqual([]);
  });

  it('closes only when no reason is left', async () => {
    const { api, mgr } = setup();
    await mgr.ensure('BATTERY_STATUS');
    await mgr.ensure('WORKERS');
    await mgr.release('BATTERY_STATUS');
    expect(api.fake.offscreenDocument).toBeDefined();
    expect(await mgr.wanted()).toEqual(['WORKERS']);
    await mgr.release('WORKERS');
    expect(api.fake.offscreenDocument).toBeUndefined();
  });

  it('releasing a reason nobody asked for, or releasing twice, is harmless', async () => {
    const { api, mgr } = setup();
    await mgr.release('BATTERY_STATUS');
    await mgr.ensure('BATTERY_STATUS');
    await mgr.release('BATTERY_STATUS');
    await mgr.release('BATTERY_STATUS');
    expect(api.fake.offscreenDocument).toBeUndefined();
  });

  it('a document the manager has no record of is replaced, not trusted', async () => {
    const { api, mgr } = setup();
    await api.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'left over',
    });
    await mgr.ensure('BATTERY_STATUS');
    expect(api.fake.offscreenDocument?.reasons).toEqual(['BATTERY_STATUS', 'WORKERS']);
  });

  it('a stray document with nothing wanted is closed by reconcile', async () => {
    const { api, mgr } = setup();
    await api.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BATTERY_STATUS'],
      justification: 'left over',
    });
    await mgr.reconcile();
    expect(api.fake.offscreenDocument).toBeUndefined();
  });

  it('reconcile after the document vanished (a crash) recreates it for the wanted reasons', async () => {
    const { api, mgr } = setup();
    await mgr.ensure('BATTERY_STATUS');
    await api.offscreen.closeDocument();
    await mgr.reconcile();
    expect(api.fake.offscreenDocument?.reasons).toEqual(['BATTERY_STATUS', 'WORKERS']);
  });

  it('survives a garbage record in session storage', async () => {
    const { api, mgr } = setup();
    await api.storage.session.set({ [OFFSCREEN_REASONS_KEY]: 'nope' });
    await mgr.ensure('BATTERY_STATUS');
    expect(api.fake.offscreenDocument?.reasons).toEqual(['BATTERY_STATUS', 'WORKERS']);
  });

  it('a failing create is reported and does not leave the reason wrongly recorded as created', async () => {
    const { api, mgr } = setup();
    api.fake.failNext('offscreen.createDocument', 'boom');
    await expect(mgr.ensure('BATTERY_STATUS')).rejects.toThrow('boom');
    await mgr.reconcile(); // the wanted reason was not recorded as created, so this creates it
    expect(api.fake.offscreenDocument).toBeUndefined();
  });

  it('tells the caller when a reason joins the existing document, so it can re-report', async () => {
    const { api } = setup();
    const joined: string[] = [];
    const mgr = createOffscreenManager(api, (r) => joined.push(r));
    await mgr.ensure('WORKERS');
    await mgr.ensure('BATTERY_STATUS');
    await mgr.ensure('BATTERY_STATUS');
    expect(joined).toEqual(['BATTERY_STATUS']);
    expect(created(api)).toBe(1);
    await mgr.release('BATTERY_STATUS');
    expect(api.fake.offscreenDocument).toBeDefined();
    await mgr.release('WORKERS');
    expect(api.fake.offscreenDocument).toBeUndefined();
  });
});
