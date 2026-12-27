import {
  SHELF_CHOICES,
  SHELF_GROUP_MODES,
  type ShelfGroupMode,
  type ShelfSettings,
} from '../../../domain/settings/shelf-settings';
import { choiceLabel, formatAge, formatShelvesIn } from '../../shelf-format';
import { Button, LinkButton } from '../parts';
import {
  type Choice,
  hostOf,
  Line,
  many,
  Part,
  Pick,
  SaidBar,
  Screen,
  Tick,
  Waiting,
} from '../Screen';
import { type Said, useLoad, useRun } from '../use-rpc';
import type { Result, ScreenProps } from './kit';

type State = Result<'shelf.state'>;
type Upcoming = State['upcoming'][number];

const GROUPS: Record<ShelfGroupMode, string> = {
  unit: 'Together, as one',
  tab: 'Each on its own',
  never: 'Never close them',
};
const times = (list: readonly (number | null)[]): Choice<number | null>[] =>
  list.map((ms) => [ms, choiceLabel(ms)]);

/** A group that closes as one is one row. */
export function toRows(upcoming: readonly Upcoming[]) {
  const rows: Array<{ first: Upcoming; size: number }> = [];
  const groups = new Set<number>();
  for (const tab of upcoming) {
    if (tab.group && groups.has(tab.group.id)) continue;
    if (tab.group) groups.add(tab.group.id);
    rows.push({ first: tab, size: tab.group?.size ?? 1 });
  }
  return rows;
}

const closesIn = (ms: number) => formatShelvesIn(ms).replace('shelves', 'Closes');

/** Saving and closing tabs that are no longer used (`tags-lw33`). */
export function IdleScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const {
    value: s,
    failed,
    load,
  } = useLoad(transport, 'shelf.state', ['tabs', 'settings', 'saved']);
  if (!s) {
    return (
      <Screen title="Closing idle tabs" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }
  const act = (work: () => Promise<Said | string>) =>
    void state.run(async () => {
      try {
        return await work();
      } finally {
        await load();
      }
    });
  const save = (patch: Partial<ShelfSettings>, text = 'Saved.') =>
    act(async () => {
      await transport.send('shelf.settings.set', { patch });
      return text;
    });
  const undo = async (ids: string[]) => (await transport.send('shelf.undo', { ids })).summary;
  const keep = (tabId: number, on: boolean, name: string) =>
    act(async () => {
      const { kept } = await transport.send('shelf.keep', { tabId, on });
      if (on && !kept) return 'That tab is not open any more.';
      return {
        text: on ? `Kept open: ${name}` : `It may close again: ${name}`,
        undo: async () => {
          await transport.send('shelf.keep', { tabId, on: !on });
          await load();
          return 'Undone.';
        },
      };
    });
  const later = (send: () => Promise<{ added: number; summary: string }>) =>
    act(async () => (await send()).summary || 'It is in To read already.');

  const { settings, now } = s;
  const off = state.busy;
  const rows = toRows(s.upcoming);
  const due = s.upcoming.filter((t) => t.shelvesAt <= now).length;
  const grace = s.lastSweep?.grace;
  return (
    <Screen title="Closing idle tabs" onBack={onBack}>
      <Tick
        label="Save and close tabs I have stopped using"
        hint="Each one is saved first, so you can always find it again. Pinned tabs and tabs playing sound are never closed. Tagged cannot see text you typed and have not sent."
        checked={settings.enabled}
        disabled={off || !s.settingsOk}
        onChange={(enabled) =>
          save(
            { enabled },
            enabled
              ? 'On. Tabs you stop using are saved, then closed.'
              : 'Off. Nothing closes by itself.'
          )
        }
      />
      {s.settingsOk ? null : (
        <p role="alert">Your settings could not be read, so this is off. Nothing will close.</p>
      )}
      {s.groupsNotice ? (
        <div className="line" data-part="notice">
          <span>Idle tab groups can now be saved and closed together, as one.</span>
          <Button
            disabled={off}
            onClick={() =>
              act(async () => {
                await transport.send('shelf.settings.set', { patch: { groups: 'unit' } });
                await transport.send('shelf.groupsNotice.dismiss', {});
                return 'Idle groups now close together, as one.';
              })
            }
          >
            Turn on
          </Button>
          <LinkButton
            disabled={off}
            onClick={() =>
              act(async () => {
                await transport.send('shelf.groupsNotice.dismiss', {});
                return 'Tab groups stay open, as before.';
              })
            }
          >
            Not now
          </LinkButton>
        </div>
      ) : null}
      {settings.enabled ? (
        <>
          <Pick
            label="Tabs without tags"
            hint="After this long without using them"
            value={settings.untaggedIdleMs as number | null}
            choices={times(SHELF_CHOICES.untaggedIdleMs)}
            disabled={off}
            onChange={(v) => save({ untaggedIdleMs: v as number })}
          />
          <Pick
            label="Tabs with tags"
            hint="Tagging a tab gives it longer"
            value={settings.taggedIdleMs}
            choices={times(SHELF_CHOICES.taggedIdleMs)}
            disabled={off}
            onChange={(taggedIdleMs) => save({ taggedIdleMs })}
          />
          <Pick
            label="Show “Closes in…” on a tab"
            hint="This long before it closes"
            value={settings.warnLeadMs as number | null}
            choices={times(SHELF_CHOICES.warnLeadMs)}
            disabled={off}
            onChange={(v) => save({ warnLeadMs: v as number })}
          />
          <Pick
            label="Tabs in a group"
            hint="Shared groups are always left alone"
            value={settings.groups}
            choices={SHELF_GROUP_MODES.map((m) => [m, GROUPS[m]] as const)}
            disabled={off}
            onChange={(groups) => save({ groups })}
          />
          <Pick
            label="Look for idle tabs"
            value={settings.sweepIntervalMin}
            choices={SHELF_CHOICES.sweepIntervalMin.map((m) => [m, `Every ${m} minutes`] as const)}
            disabled={off}
            onChange={(sweepIntervalMin) => save({ sweepIntervalMin })}
          />
          {s.lowPower ? (
            <p className="small">Low power is on, so this is happening 4 times sooner.</p>
          ) : null}
          {grace === 'sleep' || grace === 'clock' ? (
            <p className="small">
              {grace === 'sleep' ? 'Your computer was asleep' : 'The clock changed'}, so nothing was
              closed last time.
            </p>
          ) : null}
        </>
      ) : null}

      <Part
        title="Next to go"
        aside={rows.length ? many(s.upcoming.length, 'tab') : ''}
        action={
          settings.enabled && due > 0 ? (
            <Button
              disabled={off}
              onClick={() =>
                act(async () => {
                  const r = await transport.send('shelf.sweep', {});
                  const ids = r.result.status === 'ok' ? r.result.undoIds : [];
                  return {
                    text: r.summary,
                    undo: ids.length === 1 ? () => undo(ids) : undefined,
                  };
                })
              }
            >
              Save and close now
            </Button>
          ) : null
        }
      >
        {rows.length === 0 ? (
          <p className="soft small">
            {settings.enabled ? 'No tab is close to its time.' : 'Nothing: this is off.'}
          </p>
        ) : null}
        {rows.map(({ first: t, size }) => {
          const name = t.group ? t.group.title.trim() || 'Group without a name' : t.title;
          const what = t.group
            ? `${many(size, 'tab')}, together`
            : `${hostOf(t.url)}, not used for ${formatAge(t.idleMs)}${t.split ? ', in a split view' : ''}`;
          return (
            <Line
              key={t.group ? `g${t.group.id}` : t.tabId}
              site={hostOf(t.url)}
              title={name}
              detail={settings.enabled ? `${closesIn(t.shelvesAt - now)}. ${what}` : what}
            >
              {t.group ? null : (
                <>
                  <LinkButton
                    disabled={off}
                    aria-label={`Read later: ${name}`}
                    onClick={() =>
                      later(() => transport.send('reading.add', { tabIds: [t.tabId] }))
                    }
                  >
                    Read later
                  </LinkButton>
                  <LinkButton
                    disabled={off}
                    aria-label={`Save and close: ${name}`}
                    onClick={() =>
                      act(async () => {
                        const r = await transport.send('shelf.shelve', { tabId: t.tabId });
                        const ids = r.result.status === 'shelved' && r.result.undoIds;
                        return { text: r.summary, undo: ids ? () => undo(ids) : undefined };
                      })
                    }
                  >
                    {t.split ? 'Save and close both' : 'Save and close'}
                  </LinkButton>
                </>
              )}
              <Button
                disabled={off}
                aria-label={`Keep open: ${name}`}
                onClick={() => keep(t.tabId, true, name)}
              >
                Keep open
              </Button>
            </Line>
          );
        })}
      </Part>

      {s.kept.length > 0 ? (
        <Part title="Kept open" aside="Until you close them yourself">
          {s.kept.map((t) => (
            <Line key={t.tabId} site={hostOf(t.url)} title={t.title} detail={hostOf(t.url)}>
              <Button
                disabled={off}
                aria-label={`Let it close: ${t.title}`}
                onClick={() => keep(t.tabId, false, t.title)}
              >
                Let it close
              </Button>
            </Line>
          ))}
        </Part>
      ) : null}

      <Part title="Closed for you lately">
        {s.recent.length === 0 ? (
          <p className="soft small">
            Nothing yet. Tabs closed this way stay listed here for a week.
          </p>
        ) : null}
        {s.recent.map((e) => {
          const group = e.groupStashId !== undefined;
          const name = group ? e.title.trim() || 'Group without a name' : e.title;
          const when = e.interrupted
            ? 'Interrupted, so the tab stayed open'
            : e.undoneAt !== undefined
              ? 'Opened again'
              : `${formatAge(now - e.shelvedAt)} ago`;
          return (
            <Line
              key={e.id}
              site={group ? undefined : hostOf(e.url)}
              title={name}
              detail={`${when}, ${group ? many(e.tabCount ?? 0, 'tab') : hostOf(e.url)}`}
            >
              {e.interrupted ? null : (
                <>
                  {group ? null : (
                    <LinkButton
                      disabled={off}
                      aria-label={`Read later: ${name}`}
                      onClick={() =>
                        later(() =>
                          transport.send('reading.addLinks', {
                            pages: [{ url: e.url, title: e.title }],
                          })
                        )
                      }
                    >
                      Read later
                    </LinkButton>
                  )}
                  <Button
                    disabled={off || e.undoneAt !== undefined}
                    aria-label={`Open again: ${name}`}
                    onClick={() => act(() => undo([e.id]))}
                  >
                    Open again
                  </Button>
                </>
              )}
            </Line>
          );
        })}
      </Part>
      <SaidBar state={state} />
    </Screen>
  );
}
