import { DUPLICATE_MATCH_MODES } from '@tag-manager/url';
import { useEffect, useState } from 'react';
import {
  type DuplicateSettings,
  GLOBAL_DUPLICATE_ACTIONS,
  type GlobalDuplicateAction,
} from '../../../domain/settings/duplicates-settings';
import {
  COLLAPSED_SUSPEND_CHOICES,
  type CollapsedSuspend,
  type GroupSettings,
  WORKSPACE_OPEN_CHOICES,
} from '../../../domain/settings/group-settings';
import { Small } from '../parts';
import { Pick, SaidBar, Screen, Tick, Waiting } from '../Screen';
import { SAME } from '../same-page';
import { useLoad, useRun } from '../use-rpc';
import type { ScreenProps } from './kit';

const ACTION: Record<GlobalDuplicateAction, string> = {
  flag: 'Mark both',
  jump: 'Take me to it',
  'close-old': 'Close the older one',
  allow: 'Allow it',
};
const OPEN: Record<GroupSettings['workspaceOpen'], string> = {
  group: 'A tab group here',
  window: 'Its own window',
};
const SUSPEND: Record<CollapsedSuspend, string> = {
  off: 'Never',
  '10m': 'After 10 minutes',
  '1h': 'After 1 hour',
};
const NOTIFY = { permissions: ['notifications'] };

/** What happens when a page is already open, with groups, and when a snoozed page returns. */
export function HabitsScreen({ transport, perms, onBack }: ScreenProps) {
  const state = useRun();
  const dup = useLoad(transport, 'duplicates.get', ['settings']);
  const groups = useLoad(transport, 'groups.settings.get', ['settings']);
  const [notify, setNotify] = useState<boolean>();
  const reload = dup.load;

  useEffect(() => {
    let alive = true;
    // Asks No Twins again now that someone is looking; the answer shows on the next read.
    transport.send('duplicates.refresh', {}).then(
      () => (alive ? reload() : undefined),
      () => undefined
    );
    const read = () =>
      void perms.contains(NOTIFY).then(
        (has) => alive && setNotify(has),
        () => alive && setNotify(false)
      );
    read();
    const off = perms.onChange(read);
    return () => {
      alive = false;
      off();
    };
  }, [transport, perms, reload]);

  if (!dup.value || !groups.value) {
    const failed = dup.failed || groups.failed;
    return (
      <Screen title="Duplicates, groups and snooze" onBack={onBack}>
        <Waiting
          failed={failed}
          load={async () => {
            await Promise.all([dup.load(), groups.load()]);
          }}
        />
      </Screen>
    );
  }
  const { settings: d, noTwins } = dup.value;
  const g = groups.value.settings;
  const saveDup = (patch: Partial<DuplicateSettings>) =>
    void state.run(async () => {
      const { settings } = await transport.send('duplicates.set', { patch });
      dup.set({ settings, noTwins });
      return 'Saved.';
    });
  const saveGroups = (patch: Partial<GroupSettings>) =>
    void state.run(async () => {
      groups.set(await transport.send('groups.settings.set', { patch }));
      return 'Saved.';
    });
  const setWake = (on: boolean) => {
    // The question is this click: nothing is awaited before it.
    const asked = on ? perms.request(NOTIFY) : perms.remove(NOTIFY);
    void state.run(async () => {
      const ok = await asked;
      setNotify(on ? ok : !ok);
      if (on && !ok) return 'Chrome said no. Snoozed pages still come back, quietly.';
      return on ? 'You will be told.' : 'Snoozed pages come back quietly.';
    });
  };
  const handled = noTwins.installed && noTwins.dedupeEnabled;

  return (
    <Screen title="Duplicates, groups and snooze" onBack={onBack}>
      <Pick
        label="If a page is already open"
        hint="A website rule can say otherwise"
        value={d.action}
        choices={GLOBAL_DUPLICATE_ACTIONS.map((a) => [a, ACTION[a]] as const)}
        disabled={state.busy}
        onChange={(action) => saveDup({ action })}
      />
      <Pick
        label="Two pages are the same when they have"
        value={d.match}
        choices={DUPLICATE_MATCH_MODES.map((m) => [m, SAME[m]] as const)}
        disabled={state.busy}
        onChange={(match) => saveDup({ match })}
      />
      <Small>
        {handled
          ? 'No Twins is handling duplicates now, so Tagged leaves them to it.'
          : 'If No Twins is installed and handling duplicates, Tagged leaves them to it.'}
      </Small>
      <Pick
        label="Open a workspace as"
        value={g.workspaceOpen}
        choices={WORKSPACE_OPEN_CHOICES.map((w) => [w, OPEN[w]] as const)}
        disabled={state.busy}
        onChange={(workspaceOpen) => saveGroups({ workspaceOpen })}
      />
      <Tick
        label="Collapse other workspace groups when I switch"
        checked={g.collapseOthers}
        disabled={state.busy}
        onChange={(collapseOthers) => saveGroups({ collapseOthers })}
      />
      <Tick
        label="A tab group with a workspace’s name belongs to it"
        checked={g.linkByTitle}
        disabled={state.busy}
        onChange={(linkByTitle) => saveGroups({ linkByTitle })}
      />
      <Pick
        label="Suspend a tab group I collapsed"
        hint="Its tabs load again when you open them. Tabs playing sound, shared groups and sites you keep loaded are left alone."
        value={g.suspendCollapsed}
        choices={COLLAPSED_SUSPEND_CHOICES.map((c) => [c, SUSPEND[c]] as const)}
        disabled={state.busy}
        onChange={(suspendCollapsed) => saveGroups({ suspendCollapsed })}
      />
      <Tick
        label="Tell me when a snoozed page comes back"
        hint="Asks Chrome for permission to show notifications."
        checked={notify === true}
        disabled={notify === undefined || state.busy}
        onChange={setWake}
      />
      <SaidBar state={state} />
    </Screen>
  );
}
