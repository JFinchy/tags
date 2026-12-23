// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { CalmSettings } from './CalmSettings';
import type { PaletteTransport } from './runtime-client';
import { SiteData } from './SiteData';
import { draftOf, ruleOf } from './SitesView';

afterEach(cleanup);

function transport() {
  const calls: Array<{ op: string; args: unknown }> = [];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'dev.clearSiteData') return { status: 'cleared' } as never;
      return {
        granted: true,
        paused: 0,
        extensions: [{ id: 'x', name: 'Heavy', enabled: true, picked: false, paused: false }],
      } as never;
    },
  };
  return { t, calls };
}

describe('Clear site data', () => {
  const environment = { id: 'env', name: 'local', detail: 'http://localhost:3000' };

  it('lists what goes, offers no cookies, and asks for nothing until confirmed', async () => {
    const { t, calls } = transport();
    const ask = vi.fn(async () => true);
    const done = vi.fn();
    const staging = { id: 'env', name: 'staging', detail: 'https://app.staging.example.co.uk' };
    const view = render(<SiteData transport={t} environment={staging} ask={ask} onDone={done} />);
    const said = view.container.textContent ?? '';
    for (const what of [
      'Cache Storage',
      'HTTP cache',
      'file systems',
      'IndexedDB',
      'local storage',
      'service workers',
      'Cookies are not cleared, because Chrome would also clear them for the rest of example.co.uk.',
    ]) {
      expect(said).toContain(what);
    }
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: `Clear ${staging.detail}` }));
    expect(ask).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls).toEqual([
      { op: 'dev.clearSiteData', args: { id: 'env', origin: staging.detail, confirm: true } },
    ]);
  });

  it('warns once more for an environment named prod, and names a host that has no domain', () => {
    const { t } = transport();
    const view = render(
      <SiteData
        transport={t}
        environment={{ id: 'env', name: 'Prod', detail: 'http://localhost:3000' }}
        onDone={vi.fn()}
      />
    );
    expect(screen.getByRole('alert').textContent).toMatch(/production/);
    expect(view.container.textContent).toContain('for the rest of localhost.');
  });

  it('sends nothing on Cancel or a refused permission', async () => {
    const { t, calls } = transport();
    const done = vi.fn();
    render(
      <SiteData transport={t} environment={environment} ask={async () => false} onDone={done} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear http://localhost:3000' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(calls).toEqual([]);
  });
});

describe('low power access toggles', () => {
  const off = { lightenPages: false, pauseExtensions: false };

  it('asks for the access inside the click, and saves only when it is given', async () => {
    const save = vi.fn(async () => undefined);
    const request = vi.fn(async (p: { origins?: string[] }) => p.origins === undefined);
    render(
      <CalmSettings
        transport={transport().t}
        settings={off}
        save={save}
        permissions={{ contains: async () => false, request }}
      />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /Lighten open pages/ }));
    expect(request).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    await screen.findByText(/stays off/);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Pause extensions/ }));
    expect(request).toHaveBeenLastCalledWith({ permissions: ['management'] });
    await waitFor(() => expect(save).toHaveBeenCalledWith({ pauseExtensions: true }));
  });

  it('says before the switch is turned off what else loses access', () => {
    render(<CalmSettings transport={transport().t} settings={off} save={async () => undefined} />);
    const text = screen.getByRole('checkbox', { name: /Lighten open pages/ }).parentElement;
    expect(text?.textContent).toMatch(/dead-link check.*GitHub.*reconnect/i);
  });

  it('switching off asks for nothing', async () => {
    const save = vi.fn(async () => undefined);
    const request = vi.fn(async () => true);
    render(
      <CalmSettings
        transport={transport().t}
        settings={{ lightenPages: false, pauseExtensions: true }}
        save={save}
        permissions={{ contains: async () => true, request }}
      />
    );
    await screen.findByText('Heavy');
    fireEvent.click(screen.getByRole('checkbox', { name: /Pause extensions/ }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ pauseExtensions: false }));
    expect(request).not.toHaveBeenCalled();
  });
});

describe('the site rule editor', () => {
  it('keeps Open in and Home URL through an edit, and drops an @', () => {
    const rule = {
      id: 'r',
      pattern: 'docs.test',
      openIn: 'group:work' as const,
      homeUrl: '/inbox',
      description: '',
      createdAt: 0,
      updatedAt: 0,
    };
    expect(ruleOf(draftOf(rule))).toMatchObject({ openIn: 'group:work', homeUrl: '/inbox' });
    expect(ruleOf({ ...draftOf(rule), openGroup: ' @read ' })).toMatchObject({
      openIn: 'group:read',
    });
    expect(ruleOf({ ...draftOf(rule), openMode: '', homeUrl: ' ' })).toEqual({
      pattern: 'docs.test',
    });
  });
});
