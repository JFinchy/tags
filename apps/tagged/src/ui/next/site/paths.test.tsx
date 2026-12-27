// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteSurface } from '../../TaggedApp';
import { fakeTransport } from '../fake-transport';
import { SaidBar } from '../Screen';
import { useRun } from '../use-rpc';
import { PathsPart } from './PathsPart';
import { siteTools } from './page';
import { originFrom } from './rule';

afterEach(cleanup);
const LOCAL = 'http://localhost:3000';
const STAGING = 'https://staging.test';
const dash = {
  id: 'p1',
  site: 'localhost:3000',
  name: 'Dashboard',
  path: '/dashboard',
  params: { view: 'list' },
  tags: ['dev'],
  profileId: 'u1',
  createdAt: 1,
};

function open({
  paths = [dash] as unknown[],
  addresses = [{ id: 'e1', label: 'Staging', origin: STAGING }],
  surface = 'full-tab' as PaletteSurface,
  front = undefined as string | undefined,
  answers = {} as Record<string, unknown>,
} = {}) {
  const t = fakeTransport({
    'paths.list': () => ({
      site: 'localhost:3000',
      addresses,
      paths,
      users: surface === 'popover' ? [] : [{ id: 'u1', name: 'Admin' }],
    }),
    'paths.save': { path: dash },
    'paths.delete': { deleted: true },
    'paths.open': { opened: 1, summary: 'Opened 1 page as Admin.' },
    'paths.compare': { summary: 'Both, side by side.' },
    'dev.list': { items: [{ kind: 'preset', id: 'q', name: 'Debug', detail: 'debug=1' }] },
    'dev.environments.save': {},
    'dev.presets.save': {},
    'tags.suggest': [],
    ...answers,
  });
  const onOpened = vi.fn();
  const onOpenFull = vi.fn(async () => undefined);
  function Host() {
    const bar = useRun();
    return (
      <>
        <PathsPart
          host="localhost:3000"
          origin={LOCAL}
          front={front}
          transport={t.transport}
          surface={surface}
          bar={bar}
          tools={surface === 'popover' ? undefined : siteTools}
          onOpenFull={onOpenFull}
          onOpened={onOpened}
        />
        <SaidBar state={bar} />
      </>
    );
  }
  render(<Host />);
  return { ...t, onOpened, onOpenFull };
}
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the list', () => {
  it('shows every link on the chosen address, and opens there', async () => {
    const t = open();
    expect(await screen.findByText(`${LOCAL}/dashboard?view=list`)).toBeTruthy();
    expect(screen.getByText(/as Admin/)).toBeTruthy();
    await press('Staging');
    expect(screen.getByText(`${STAGING}/dashboard?view=list`)).toBeTruthy();
    await press('Open Dashboard');
    expect(await screen.findByText('Opened 1 page as Admin.')).toBeTruthy();
    expect(t.argsOf('paths.open')).toEqual([{ ids: ['p1'], base: STAGING }]);
    expect(t.onOpened).toHaveBeenCalled();
  });

  it('a path on one address stays there whichever is chosen', async () => {
    open({ paths: [{ ...dash, origin: LOCAL }] });
    await press('Staging');
    expect(screen.getByText(`${LOCAL}/dashboard?view=list`)).toBeTruthy();
  });

  it('opens all that are selected, and no more than the worker takes', async () => {
    const lots = Array.from({ length: 21 }, (_, i) => ({ ...dash, id: `p${i}`, name: `N${i}` }));
    const t = open({ paths: lots });
    await press('Select all');
    const button = screen.getByRole('button', { name: 'Open 21' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Select N0'));
    await press('Open 20');
    await waitFor(() => expect(t.argsOf('paths.open')).toHaveLength(1));
    expect((t.argsOf('paths.open')[0] as { ids: string[] }).ids).toHaveLength(20);
  });

  it('undo puts a deleted path back as it was', async () => {
    const t = open();
    await press('Delete Dashboard');
    await press('Undo');
    await screen.findByText('Undone.');
    const { createdAt: _, ...back } = dash;
    expect(t.argsOf('paths.save')).toEqual([{ path: back }]);
  });
});

describe('adding a path', () => {
  it('takes a whole pasted link apart, and may keep it on that address alone', async () => {
    const t = open();
    await press('Add path');
    fill('Name', 'Report');
    fill('Path', `${STAGING}/report?year=2026`);
    expect(screen.getByText(`${STAGING}/report?year=2026`)).toBeTruthy();
    fill('Option 1', 'full');
    fill('Value 1', '1');
    fill('Tags, separated by commas', '#dev, dev, work');
    fill('Test user to switch to when it opens', 'u1');
    await press('Add path');
    await waitFor(() => expect(t.argsOf('paths.save')).toHaveLength(1));
    expect(t.argsOf('paths.save')[0]).toEqual({
      path: {
        site: 'localhost:3000',
        name: 'Report',
        path: '/report',
        origin: STAGING,
        params: { year: '2026', full: '1' },
        tags: ['dev', 'work'],
        profileId: 'u1',
      },
    });
  });

  it('or use it on every address', async () => {
    const t = open();
    await press('Add path');
    fill('Name', 'Report');
    fill('Path', `${STAGING}/report`);
    fireEvent.click(screen.getByLabelText(/every address of this site/));
    await press('Add path');
    await waitFor(() => expect(t.argsOf('paths.save')).toHaveLength(1));
    expect(t.argsOf('paths.save')[0]).not.toHaveProperty('path.origin');
  });

  it('says what is wrong and keeps what was typed', async () => {
    const t = open({ answers: { 'paths.save': { error: 'That link is on another site.' } } });
    await press('Add path');
    fill('Name', 'X');
    fill('Path', 'https://me:pw@a.com/');
    await press('Add path');
    expect((await screen.findByRole('alert')).textContent).toMatch(/does not look right/);
    fill('Path', '/x');
    fill('Option 1', 'a');
    await press('Add option');
    fill('Option 2', 'a');
    await press('Add path');
    expect(screen.getByRole('alert').textContent).toMatch(/there twice/);
    expect(t.argsOf('paths.save')).toEqual([]);
    await press('Remove option 2');
    await press('Add path');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/another site/));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('X');
  });

  it('the dialog leaves the test user out, so the stored one stays', async () => {
    const { profileId: _, ...shown } = dash;
    const t = open({ surface: 'popover', paths: [shown] });
    await press('Edit Dashboard');
    expect(screen.queryByLabelText(/Test user/)).toBeNull();
    await press('Save changes');
    await waitFor(() => expect(t.argsOf('paths.save')).toHaveLength(1));
    expect(t.argsOf('paths.save')[0]).not.toHaveProperty('path.profileId');
  });
});

describe('addresses', () => {
  it('adds one for this site, and does not add it twice', async () => {
    const t = open();
    await screen.findByText(/dashboard/);
    fill('Another address for this site', 'staging.test');
    await press('Add address');
    expect(await screen.findByText(/already an address/)).toBeTruthy();
    fill('Another address for this site', 'localhost:4000');
    await press('Add address');
    await screen.findByText(/^Added/);
    expect(t.argsOf('dev.environments.save')).toEqual([
      { label: 'localhost:4000', origin: 'http://localhost:4000', site: 'localhost:3000' },
    ]);
  });

  it('compares the page in front, or the one path selected', async () => {
    const t = open({ front: `${LOCAL}/now?x=1#y` });
    await press('Compare side by side');
    await screen.findByText('Both, side by side.');
    fireEvent.click(screen.getByLabelText('Select Dashboard'));
    await press('Compare side by side');
    await waitFor(() => expect(t.argsOf('paths.compare')).toHaveLength(2));
    const both = { first: LOCAL, second: STAGING };
    expect(t.argsOf('paths.compare')).toEqual([
      { path: '/now?x=1#y', ...both },
      { path: '/dashboard?view=list', ...both },
    ]);
  });

  it('with one address there is nothing to choose or compare', async () => {
    open({ addresses: [] });
    await screen.findByText(/dashboard/);
    expect(screen.queryByRole('group', { name: 'Address' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Compare/ })).toBeNull();
  });

  it('the dialog sends adding one, and changing link options, to the full page', async () => {
    const t = open({ surface: 'popover' });
    await press(/Change addresses and link options/);
    expect(t.onOpenFull).toHaveBeenCalledWith('addresses');
    expect(screen.queryByRole('button', { name: 'Remove Staging' })).toBeNull();
    expect(screen.queryByLabelText('Edit Debug')).toBeNull();
  });

  it('removing one can be undone, and link options can be used, changed and deleted', async () => {
    const t = open({
      answers: {
        'dev.environments.delete': { deleted: true },
        'dev.presets.delete': { deleted: true },
        'dev.run': { outcome: 'on', summary: 'Debug on' },
      },
    });
    await press('Staging');
    await press('Remove Staging');
    await press('Undo');
    await screen.findByText('Undone.');
    expect(t.argsOf('dev.environments.save')).toEqual([
      { label: 'Staging', origin: STAGING, site: 'localhost:3000' },
    ]);
    await press('Turn Debug on or off');
    await screen.findByText('Debug on');
    await press('Edit Debug');
    fill('What it adds to the address', '?debug=2&x=a%20b');
    await press('Save changes');
    await screen.findByText('Saved “Debug”.');
    expect(t.argsOf('dev.presets.save')).toEqual([
      { id: 'q', name: 'Debug', params: { debug: '2', x: 'a b' } },
    ]);
    await press('Delete Debug');
    await waitFor(() => expect(t.argsOf('dev.presets.delete')).toEqual([{ id: 'q' }]));
  });

  it('reads an address the way people write it', () => {
    expect(originFrom('localhost:4000')).toBe('http://localhost:4000');
    expect(originFrom('Staging.Site.com/x?y')).toBe('https://staging.site.com');
    expect(originFrom('http://a.com:80')).toBe('http://a.com');
    for (const bad of ['', 'ftp://a.com', 'https://me:pw@a.com', 'a b'])
      expect(originFrom(bad)).toBeUndefined();
  });
});
