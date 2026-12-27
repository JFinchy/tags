import { SaidBar, Screen, Tick, Waiting } from '../Screen';
import { useLoad, useRun } from '../use-rpc';
import type { ScreenProps } from './kit';

/** The two switches about tags that belong to no other screen. */
export function TagsScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const { value, failed, load, set } = useLoad(transport, 'settings.get', ['settings']);
  const save = (patch: { domainSuggestions?: boolean; titleTags?: boolean }) =>
    void state.run(async () => {
      const next = await transport.send('settings.set', { section: 'tags', patch });
      set(next);
      const n = next.titles?.rewritten;
      return n ? `Saved. ${n} bookmark ${n === 1 ? 'title' : 'titles'} changed.` : 'Saved.';
    });
  return (
    <Screen title="Tag suggestions and bookmark titles" onBack={onBack}>
      {value ? (
        <>
          <Tick
            label="Suggest tags from other pages of the same site"
            checked={value.tags.domainSuggestions}
            disabled={state.busy}
            onChange={(domainSuggestions) => save({ domainSuggestions })}
          />
          <Tick
            label="Put tags in bookmark titles"
            hint="“Flights to Lisbon #travel”. Only for bookmarks Tagged made."
            checked={value.tags.titleTags}
            disabled={state.busy}
            onChange={(titleTags) => save({ titleTags })}
          />
        </>
      ) : (
        <Waiting failed={failed} load={load} />
      )}
      <SaidBar state={state} />
    </Screen>
  );
}
