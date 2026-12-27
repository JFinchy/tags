import { useEffect, useState } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import { FullPageGate } from '../FullPageGate';
import { chromePerms, type Perms } from '../perms';
import { Screen, Waiting } from '../Screen';
import { resolveThemeId, THEMES } from '../themes/catalog';
import { useLoad } from '../use-rpc';
import { HabitsScreen } from './HabitsScreen';
import { IdleScreen } from './IdleScreen';
import type { PageScreenId, PageScreens, ScreenId, ScreenProps } from './kit';
import { type LookProps, LookScreen } from './LookScreen';
import { PowerScreen } from './PowerScreen';
import { TagsScreen } from './TagsScreen';
import './settings.css';

/** Why a screen is not in the dialog, and the place in the full page that has it. */
const GATES: Record<PageScreenId, readonly [title: string, spot: FullSpot, reason: string]> = {
  find: ['Search', 'bookmarks', 'Your bookmark folders are only listed away from websites.'],
  ai: ['AI', 'ai', 'AI keys and addresses stay away from websites.'],
  learned: [
    'What Tagged has learned',
    'learned',
    'Your habits are only listed away from websites.',
  ],
  github: ['GitHub', 'github', 'GitHub settings and keys stay away from websites.'],
  merged: ['Merged or closed', 'github', 'GitHub settings and keys stay away from websites.'],
  developer: [
    'Developer options',
    'developer',
    'These are only in the full page, away from websites.',
  ],
  data: [
    'Back up, import and reset',
    'export',
    'Files and resetting are only in the full page, away from websites.',
  ],
  health: [
    'Check saved pages',
    'saved-pages',
    'Your saved pages are only checked away from websites.',
  ],
  tidy: ['Suggest tab groups', 'tidy', 'Moving many tabs at once is only in the full page.'],
  keep: ['What’s worth keeping?', 'tidy', 'Closing many tabs at once is only in the full page.'],
  setup: ['Setup', 'setup', 'Setting up is only in the full page.'],
};
const isPage = (id: ScreenId): id is PageScreenId => Object.hasOwn(GATES, id);

export interface SettingsScreenProps
  extends Omit<ScreenProps, 'perms' | 'onScreen' | 'onBack'>,
    LookProps {
  perms?: Perms;
  /** The screen shown over the list. */
  screen?: ScreenId;
  onScreen: (screen: ScreenId | undefined) => void;
  onBack: () => void;
  onShortcuts: () => void;
  onHistory: () => void;
  onSite: (tab?: 'users') => void;
  onUseOld: () => void;
  loadPages?: () => Promise<PageScreens>;
}

/** Every setting in one list, by subject; each opens a screen with one job (`tags-lw33`). */
export function SettingsScreen({
  screen,
  onScreen,
  onBack,
  perms = chromePerms,
  loadPages,
  ...rest
}: SettingsScreenProps) {
  const [pages, setPages] = useState<PageScreens>();
  const [failed, setFailed] = useState(0);
  const { surface, onOpenFull } = rest;
  const wanted = screen !== undefined && (isPage(screen) || screen === 'power');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `failed` tries again
  useEffect(() => {
    if (!wanted || !loadPages || surface === 'popover') return;
    let alive = true;
    loadPages().then(
      (m) => alive && setPages(m),
      () => alive && setFailed((n) => (n > 0 ? n : 1))
    );
    return () => {
      alive = false;
    };
  }, [wanted, loadPages, surface, failed]);

  const props = { ...rest, perms, onScreen, onBack: () => onScreen(undefined) };
  if (screen === undefined) return <List {...rest} onScreen={onScreen} onBack={onBack} />;
  if (isPage(screen)) {
    const [title, spot, reason] = GATES[screen];
    // A file picker closes the popup, so files are in the full page there too.
    if (
      surface === 'popover' ||
      !loadPages ||
      (surface === 'popup' && /^(data|setup)$/.test(screen))
    ) {
      return (
        <FullPageGate
          spot={spot}
          title={title}
          reason={reason}
          onOpenFull={onOpenFull}
          onBack={props.onBack}
        />
      );
    }
    if (pages) return <pages.PageScreen {...props} screen={screen} />;
    return (
      <Screen title={title} onBack={props.onBack}>
        <Waiting failed={failed > 0} load={async () => setFailed((n) => n + 1)} />
      </Screen>
    );
  }
  if (screen === 'look') return <LookScreen {...props} />;
  if (screen === 'idle') return <IdleScreen {...props} />;
  if (screen === 'habits') return <HabitsScreen {...props} />;
  if (screen === 'tags') return <TagsScreen {...props} />;
  return <PowerScreen {...props} pages={surface === 'popover' ? undefined : pages} />;
}

function Item({
  title,
  about,
  value = '',
  onClick,
}: {
  title: string;
  about: string;
  value?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="set-item" data-part="setting" onClick={onClick}>
      <span>
        <b>{title}</b>
        <small>{about}</small>
      </span>
      <span className="soft small">{value}</span>
    </button>
  );
}

const Head = ({ children }: { children: string }) => <h3 className="set-head">{children}</h3>;

function List({
  transport,
  surface,
  look,
  onScreen,
  onBack,
  onShortcuts,
  onHistory,
  onSite,
  onUseOld,
  onOpenFull,
}: Omit<SettingsScreenProps, 'screen' | 'perms' | 'loadPages'>) {
  const [gate, setGate] = useState(false);
  const shelf = useLoad(transport, 'shelf.state', ['settings']).value;
  const power = useLoad(transport, 'performance.status', ['settings']).value;
  const place = useLoad(transport, 'setup.state', ['settings']).value;
  const setup = place?.status === 'active' ? place : undefined;
  const full = surface === 'full-tab';
  const page = full ? '' : 'Full page';

  if (gate) {
    return (
      <FullPageGate
        spot="private-sites"
        title="Private sites"
        reason="The list of private sites is only shown in the full page, away from websites."
        onOpenFull={onOpenFull}
        onBack={() => setGate(false)}
      />
    );
  }
  const go = (id: ScreenId) => () => onScreen(id);
  const theme = look?.theme
    ? THEMES[resolveThemeId(look.theme, false)].label
    : 'Follows the computer';
  const settings = shelf?.settings;
  return (
    <Screen title="Settings" onBack={onBack}>
      <div className="settings">
        <Head>Look and keys</Head>
        <Item
          title="Colors"
          about="Fourteen themes, and workspace tints"
          value={look ? theme : ''}
          onClick={go('look')}
        />
        <Item
          title="Shortcuts"
          about="Every key, and how to change the one that opens Tagged"
          value="?"
          onClick={onShortcuts}
        />

        <Head>Keeping tabs tidy</Head>
        <Item
          title="Closing idle tabs"
          about="Saves tabs you have stopped using, then closes them"
          value={settings ? (settings.enabled ? 'On' : 'Off') : ''}
          onClick={go('idle')}
        />
        <Item
          title="Duplicates, groups and snooze"
          about="What happens when a page is already open"
          onClick={go('habits')}
        />
        <Item
          title="Memory and low power"
          about="What to do when Chrome gets slow"
          value={power?.lowPower?.on ? 'Low power is on' : ''}
          onClick={go('power')}
        />
        <Item
          title="Suggest tab groups"
          about="Puts tabs that belong together in groups"
          value={page}
          onClick={go('tidy')}
        />
        <Item
          title="What’s worth keeping?"
          about="Sorts open tabs into keep, and save and close"
          value={page}
          onClick={go('keep')}
        />
        <Item
          title="History"
          about="Undo any step of the last 7 days"
          value="⌥H"
          onClick={onHistory}
        />

        <Head>Finding and suggesting</Head>
        <Item
          title="Search"
          about="Bookmarks, search by meaning, other devices"
          value={page}
          onClick={go('find')}
        />
        <Item title="AI" about="Suggests tags and what to keep" value={page} onClick={go('ai')} />
        <Item
          title="Tag suggestions and bookmark titles"
          about="Tags from the same site, and tags in bookmark names"
          onClick={go('tags')}
        />
        <Item
          title="What Tagged has learned"
          about="Habits it noticed, for you to accept or forget"
          value={page}
          onClick={go('learned')}
        />

        <Head>Websites</Head>
        <Item title="Website rules" about="What Tagged does on one site" onClick={() => onSite()} />
        <Item
          title="Private sites"
          about="Never saved, suggested or sent anywhere"
          value={page}
          onClick={() => (full ? onSite() : setGate(true))}
        />
        <Item
          title="GitHub"
          about="Pull request states and reviews waiting for you"
          value={page}
          onClick={go('github')}
        />
        <Item
          title="Developer options"
          about="Pull requests, tickets and their tags"
          value={page}
          onClick={go('developer')}
        />
        <Item
          title="Test users"
          about="Sign-ins for trying your own site"
          onClick={() => onSite('users')}
        />

        <Head>Your data</Head>
        <Item
          title="Back up, import and reset"
          about="Everything stays on this computer"
          value={page}
          onClick={go('data')}
        />
        <Item
          title="Check saved pages"
          about="Broken links and pages saved twice"
          value={page}
          onClick={go('health')}
        />
        <Item
          title={setup ? 'Finish setup' : 'Run setup again'}
          about={
            setup ? `Step ${Math.min(setup.step + 1, 6)} of 6` : 'Nothing you have saved is changed'
          }
          value={page}
          onClick={go('setup')}
        />
        <div className="line old">
          <button type="button" className="btn" data-part="button" onClick={onUseOld}>
            Use the old interface
          </button>
        </div>
      </div>
    </Screen>
  );
}
