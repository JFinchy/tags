import {
  type ActionEntry,
  formatActionKey,
  shortcutListActions,
} from '../../domain/commands/catalog';
import type { PaletteTransport } from '../runtime-client';
import { Screen, Tick } from './Screen';
import { useLoad } from './use-rpc';

export function detectPlatform(): 'mac' | 'other' {
  if (typeof navigator === 'undefined') return 'mac';
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent) ? 'mac' : 'other';
}

export interface ShortcutsScreenProps {
  transport: PaletteTransport;
  platform?: 'mac' | 'other';
  onBack: () => void;
}

/** Shortcuts reference sourced strictly from the single `ACTION_TABLE` (`tags-yr4x` / `tags-wj8e`). */
export function ShortcutsScreen({
  transport,
  platform = detectPlatform(),
  onBack,
}: ShortcutsScreenProps) {
  const { value, load } = useLoad(transport, 'settings.get', ['settings']);
  const groups = new Map<string, ActionEntry[]>();
  for (const action of shortcutListActions()) {
    const list = groups.get(action.group) ?? [];
    list.push(action);
    groups.set(action.group, list);
  }

  return (
    <Screen title="Shortcuts" onBack={onBack}>
      <p className="soft small">
        Every key works the same in the dialog and on the full page. To change the global shortcut
        that opens Tagged, open <code>chrome://extensions/shortcuts</code>.
      </p>
      {value?.search ? (
        <Tick
          label="Tell me the key of a button I click often"
          hint="Once for each key, after three clicks."
          checked={value.search.keyTips}
          onChange={(keyTips) =>
            void transport
              .send('settings.set', { section: 'search', patch: { keyTips } })
              .then(load, load)
          }
        />
      ) : null}
      {[...groups.entries()].map(([group, actions]) => (
        <section key={group} data-part="section" aria-label={group}>
          <h3 className="set-head">{group}</h3>
          {actions.map((action) => (
            <div key={action.id} className="sort">
              <span className="what">{action.label}</span>
              {[action.key, ...(action.legacyKeys ?? [])].map((b) => {
                const text = b && formatActionKey(b, platform);
                return text ? (
                  <kbd key={text} className="kbd" data-part="kbd">
                    {text}
                  </kbd>
                ) : null;
              })}
            </div>
          ))}
        </section>
      ))}
    </Screen>
  );
}
