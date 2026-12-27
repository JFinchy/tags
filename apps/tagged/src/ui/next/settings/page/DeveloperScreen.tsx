import { useState } from 'react';
import type { DeveloperSettingsPatch } from '../../../../domain/settings/developer-settings';
import { PROVIDERS } from '../../../DeveloperOptions';
import { Button, Tag } from '../../parts';
import { Part, SaidBar, Screen, Tick, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { ScreenProps } from '../kit';

/** Pull requests and tickets: what Tagged recognises, from addresses and titles only. */
export function DeveloperScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const { value, failed, load, set } = useLoad(transport, 'developer.get', ['settings']);
  const [prefix, setPrefix] = useState('');
  if (!value) {
    return (
      <Screen title="Developer options" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }
  const s = value.settings;
  const save = (patch: DeveloperSettingsPatch, done?: () => void) =>
    void state.run(async () => {
      set(await transport.send('developer.set', { patch }));
      done?.();
      return 'Saved.';
    }, 'That was not saved. A prefix is letters and digits, like ENG.');
  const off = state.busy || !s.enabled;
  return (
    <Screen title="Developer options" onBack={onBack}>
      <Tick
        label="Developer features"
        hint="Pull request and ticket labels, and tags from them. Read from addresses and titles only."
        checked={s.enabled}
        disabled={state.busy}
        onChange={(enabled) => save({ enabled })}
      />
      <Tick
        label="Tag pull requests, issues and tickets by themselves"
        hint="Such as #pr and the repository name"
        checked={s.autoTags}
        disabled={off}
        onChange={(autoTags) => save({ autoTags })}
      />
      <Tick
        label="A pull request and the pages under it are one page"
        checked={s.subPagesAsOne}
        disabled={off}
        onChange={(subPagesAsOne) => save({ subPagesAsOne })}
      />
      <Part title="Recognized">
        {PROVIDERS.map(([id, name]) => (
          <Tick
            key={id}
            label={name}
            checked={s.providers[id]}
            disabled={off}
            onChange={(on) => save({ providers: { [id]: on } })}
          />
        ))}
      </Part>
      <Part title="Ticket prefixes">
        <p className="soft small">
          Only these count as tickets in titles. Learned from tickets you open, or add your own.
        </p>
        <div className="line">
          {s.prefixes.map((p) => (
            <Tag
              key={p}
              name={p}
              onRemove={
                off ? undefined : () => save({ prefixes: s.prefixes.filter((x) => x !== p) })
              }
            />
          ))}
        </div>
        <form
          className="line"
          onSubmit={(e) => {
            e.preventDefault();
            const typed = prefix.trim();
            if (typed) save({ prefixes: [...s.prefixes, typed] }, () => setPrefix(''));
          }}
        >
          <input
            className="text short"
            aria-label="New ticket prefix"
            placeholder="ENG"
            value={prefix}
            disabled={off}
            onChange={(e) => setPrefix(e.target.value)}
          />
          <Button type="submit" disabled={off}>
            Add
          </Button>
        </form>
      </Part>
      <SaidBar state={state} />
    </Screen>
  );
}
