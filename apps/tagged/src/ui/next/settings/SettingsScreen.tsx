import { type ReactNode, useEffect, useState } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import { FullPageGate } from '../FullPageGate';
import { Button } from '../parts';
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
  old: [
    'Not opened for half a year',
    'old-pages',
    'Going through old pages is only in the full page.',
  ],
  marks: [
    'Tidy your bookmarks',
    'old-bookmarks',
    'Going through your bookmarks is only in the full page.',
  ],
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
  /** End of day. */
  onDay: () => void;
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

/** A heading, or a row: its title (empty: that of its screen), a line about it, where it leads, and how it is set now. */
type Row = string | [title: string, about: string, to: ScreenId | (() => void), value?: ReactNode];

/** Only where the worker says it: in the full page. */
function AiState({ transport }: Pick<ScreenProps, 'transport'>) {
  const ai = useLoad(transport, 'ai.status', ['settings']).value;
  if (!ai) return null;
  if (ai.server === 'off') return ai.builtin.prompt ? 'Chrome’s own' : 'Not set up';
  return !ai.granted ? 'Not connected' : ai.model || 'Choose a model';
}

function List({
  transport,
  surface,
  look,
  onScreen,
  onBack,
  onShortcuts,
  onHistory,
  onDay,
  onSite,
  onUseOld,
  onOpenFull,
}: Omit<SettingsScreenProps, 'screen' | 'perms' | 'loadPages'>) {
  const [gate, setGate] = useState(false);
  const shelf = useLoad(transport, 'shelf.state', ['settings']).value;
  const power = useLoad(transport, 'performance.status', ['settings']).value;
  const place = useLoad(transport, 'setup.state', ['settings']).value;
  const remindAt = useLoad(transport, 'day.settings', ['settings']).value?.remindAt;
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
  const theme = look?.theme
    ? THEMES[resolveThemeId(look.theme, false)].label
    : 'Follows the computer';
  const settings = shelf?.settings;
  const rows: Row[] = [
    'Look and keys',
    ['Colors', 'Fourteen themes, and workspace tints', 'look', look ? theme : ''],
    ['Shortcuts', 'Every key, and how to change the one that opens Tagged', onShortcuts, '?'],
    'Keeping tabs tidy',
    [
      'Closing idle tabs',
      'Saves tabs you have stopped using, then closes them',
      'idle',
      settings && (settings.enabled ? 'On' : 'Off'),
    ],
    ['Duplicates, groups and snooze', 'What happens when a page is already open', 'habits'],
    [
      'End of day',
      'Save everything, leave a note, start fresh',
      onDay,
      remindAt &&
        (remindAt === 'never'
          ? 'When you ask'
          : `At ${Number(remindAt.slice(0, 2)) - 12}${remindAt.slice(2)} PM`),
    ],
    [
      'Memory and low power',
      'What to do when Chrome gets slow',
      'power',
      power?.lowPower?.on ? 'Low power is on' : '',
    ],
    ['', 'Puts tabs that belong together in groups', 'tidy'],
    ['', 'Sorts open tabs into keep, and save and close', 'keep'],
    ['History', 'Undo any step of the last 7 days', onHistory, '⌥H'],
    'Finding and suggesting',
    ['', 'Bookmarks, search by meaning, other devices', 'find'],
    [
      '',
      'Suggests tags and what to keep',
      'ai',
      full ? <AiState key="ai" transport={transport} /> : undefined,
    ],
    [
      'Tag suggestions and bookmark titles',
      'Tags from the same site, and tags in bookmark names',
      'tags',
    ],
    ['', 'Habits it noticed, for you to accept or forget', 'learned'],
    'Websites',
    ['Website rules', 'What Tagged does on one site', () => onSite()],
    [
      'Private sites',
      'Never saved, suggested or sent anywhere',
      () => (full ? onSite() : setGate(true)),
      page,
    ],
    ['', 'Pull request states and reviews waiting for you', 'github'],
    ['', 'Pull requests, tickets and their tags', 'developer'],
    ['Test users', 'Sign-ins for trying your own site', () => onSite('users')],
    'Your data',
    ['', 'Everything stays on this computer', 'data'],
    ['', 'Broken links and pages saved twice', 'health'],
    ['', 'Saved pages to keep, archive or remove', 'old'],
    ['', 'Bookmarks you never open, or not for a year', 'marks'],
    [
      setup ? 'Finish setup' : 'Run setup again',
      setup ? `Step ${Math.min(setup.step + 1, 6)} of 6` : 'Nothing you have saved is changed',
      'setup',
    ],
  ];
  return (
    <Screen title="Settings" onBack={onBack}>
      <div className="settings">
        {rows.map((row) => {
          if (typeof row === 'string')
            return (
              <h3 key={row} className="set-head">
                {row}
              </h3>
            );
          const [title, about, to, value] = row;
          const id = typeof to === 'string' && to;
          return (
            <button
              key={about}
              type="button"
              className="set-item"
              data-part="setting"
              onClick={() => (id ? onScreen(id) : (to as () => void)())}
            >
              <span>
                <b>{title || (id && isPage(id) && GATES[id][0])}</b>
                <small>{about}</small>
              </span>
              <span className="soft small">{value ?? (id && isPage(id) ? page : '')}</span>
            </button>
          );
        })}
        <div className="line old">
          <Button onClick={onUseOld}>Use the old interface</Button>
        </div>
      </div>
    </Screen>
  );
}
