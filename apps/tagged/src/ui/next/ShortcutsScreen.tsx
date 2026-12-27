import {
  type ActionEntry,
  formatActionKey,
  shortcutListActions,
} from '../../domain/commands/catalog';

function detectPlatform(): 'mac' | 'other' {
  if (typeof navigator === 'undefined') return 'mac';
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent) ? 'mac' : 'other';
}

export interface ShortcutsScreenProps {
  platform?: 'mac' | 'other';
  onBack: () => void;
}

/** Shortcuts reference sourced strictly from the single `ACTION_TABLE` (`tags-yr4x` / `tags-wj8e`). */
export function ShortcutsScreen({ platform = detectPlatform(), onBack }: ShortcutsScreenProps) {
  const groups = new Map<string, ActionEntry[]>();
  for (const action of shortcutListActions()) {
    const list = groups.get(action.group) ?? [];
    list.push(action);
    groups.set(action.group, list);
  }

  return (
    <section className="panel" data-part="panel" aria-label="Shortcuts">
      <div className="panel-head" data-part="panel-head">
        <h2 data-part="panel-title">Shortcuts</h2>
        <button type="button" className="btn" data-part="button" onClick={onBack}>
          Back
        </button>
      </div>
      <p className="soft small">
        Every key works the same in the dialog and on the full page. To change the global shortcut
        that opens Tagged, open <code>chrome://extensions/shortcuts</code>.
      </p>
      <div className="shortcuts-list">
        {[...groups.entries()].map(([group, actions]) => (
          <div key={group} className="section" data-part="section">
            <h3 className="set-head">{group}</h3>
            {actions.map((action) => (
              <div key={action.id} className="shortcut-row">
                <span>{action.label}</span>
                <span className="shortcut-keys">
                  {action.key ? (
                    <kbd className="kbd" data-part="kbd">
                      {formatActionKey(action.key, platform)}
                    </kbd>
                  ) : null}
                  {action.legacyKeys?.map((b) => {
                    const text = formatActionKey(b, platform);
                    return (
                      <kbd key={text} className="kbd" data-part="kbd">
                        {text}
                      </kbd>
                    );
                  })}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
