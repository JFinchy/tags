import { type KeyboardEvent, useEffect } from 'react';
import type { LookPatch, LookSettings } from '../../../domain/settings/look-settings';
import { Small } from '../parts';
import { SaidBar, Screen } from '../Screen';
import { THEME_IDS, THEMES, type ThemeId } from '../themes/catalog';
import { useRun } from '../use-rpc';
import type { ScreenProps } from './kit';

const arrows: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export interface LookProps {
  look: LookSettings | undefined;
  onLook: (look: LookSettings) => void;
  /** Shows a theme without keeping it; undefined puts the kept one back. */
  onPreview: (theme: ThemeId | undefined) => void;
}

/** Fourteen themes, tried by pointing or with the arrow keys and kept with a press (`tags-nofs`). */
export function LookScreen({
  transport,
  onBack,
  look,
  onLook,
  onPreview,
}: ScreenProps & LookProps) {
  const state = useRun();
  useEffect(() => () => onPreview(undefined), [onPreview]);
  const save = (patch: LookPatch, text: string) =>
    void state.run(async () => {
      onLook((await transport.send('settings.set', { section: 'look', patch })).look);
      onPreview(undefined);
      return text;
    });
  const kept = look?.theme;

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = arrows[e.key];
    if (!step || !(e.target instanceof HTMLButtonElement)) return;
    const all = [...e.currentTarget.querySelectorAll('button')];
    const next = all[(all.indexOf(e.target) + step + all.length) % all.length];
    e.preventDefault();
    next?.focus();
  };

  return (
    <Screen title="Colors" onBack={onBack}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between its buttons */}
      <div className="looks" onKeyDown={onKeyDown} onMouseLeave={() => onPreview(undefined)}>
        <button
          type="button"
          className="set-item"
          data-part="setting"
          aria-pressed={kept === undefined}
          onFocus={() => onPreview(undefined)}
          onClick={() => save({ theme: null }, 'Colors follow your computer.')}
        >
          <span>
            <b>Follow the computer</b>
            <small>Graphite when it is dark, Porcelain when it is light</small>
          </span>
          <span className="soft small">{kept === undefined ? 'Chosen' : ''}</span>
        </button>
        {(['dark', 'light'] as const).map((scheme) => (
          <section key={scheme} aria-label={scheme === 'dark' ? 'Dark' : 'Light'}>
            <h3>{scheme === 'dark' ? 'Dark' : 'Light'}</h3>
            <div className="themes">
              {THEME_IDS.filter((id) => THEMES[id].scheme === scheme).map((id) => {
                const t = THEMES[id];
                return (
                  <button
                    key={id}
                    type="button"
                    className="theme"
                    data-part="theme"
                    aria-pressed={kept === id}
                    style={{ background: t.b1, color: t.ink }}
                    onFocus={() => onPreview(id)}
                    onMouseEnter={() => onPreview(id)}
                    onClick={() => save({ theme: id }, `${t.label} it is.`)}
                  >
                    {t.label}
                    <span aria-hidden="true">
                      <i style={{ background: t.go }} />
                      <i style={{ background: t.ink }} />
                      <i style={{ background: t.b3 }} />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <label className="line">
        <input
          type="checkbox"
          className="sw-toggle"
          data-part="checkbox"
          checked={look?.tint ?? true}
          disabled={!look || state.busy}
          onChange={({ target }) =>
            save({ tint: target.checked }, target.checked ? 'Tint is on.' : 'Tint is off.')
          }
        />
        Tint Tagged with the color of the workspace you are in
      </label>
      <Small>Move over a theme, or use the arrow keys, to try it. Enter keeps it.</Small>
      <SaidBar state={state} />
    </Screen>
  );
}
