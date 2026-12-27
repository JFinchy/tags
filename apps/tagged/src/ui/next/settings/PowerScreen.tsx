import {
  BATTERY_TRIGGERS,
  type BatteryTrigger,
  CPU_THRESHOLDS,
  type CpuThreshold,
  FREE_THRESHOLDS,
  type FreeThreshold,
  LOW_POWER_MODES,
  type LowPowerMode,
  MEMORY_ACTIONS,
  type MemoryAction,
  SUSPEND_IDLE_MINUTES,
  TAB_BUDGETS,
  type TabBudget,
} from '../../../domain/settings/performance-settings';
import type { Protection } from '../../../domain/suspend/protect';
import { formatAge } from '../../shelf-format';
import { Button, LinkButton } from '../parts';
import { hostOf, Line, many, Part, Pick, SaidBar, Screen, Waiting } from '../Screen';
import { type Said, useLoad, useRun } from '../use-rpc';
import type { PageScreens, Result, ScreenProps } from './kit';

type View = Result<'performance.get'>['view'];

const MODE: Record<LowPowerMode, string> = { off: 'Never', auto: 'When needed', on: 'Always' };
const BATTERY: Record<BatteryTrigger, string> = {
  off: 'Never',
  unplugged: 'When unplugged',
  0.2: 'Below 20%',
};
const CPU: Record<CpuThreshold, string> = { off: 'Never', 0.7: 'Above 70%', 0.85: 'Above 85%' };
const FREE: Record<FreeThreshold, string> = {
  off: 'Never',
  0.25: 'Below 25% free',
  0.15: 'Below 15% free',
  0.1: 'Below 10% free',
};
const ACTION: Record<MemoryAction, string> = {
  flag: 'Just tell me',
  suspend: 'Suspend tabs I have not used',
  'shelve-untagged': 'Save and close tabs without tags',
};
const BUDGET: Record<TabBudget, string> = {
  off: 'No limit',
  25: '25 tabs',
  50: '50 tabs',
  100: '100 tabs',
};
const KEPT: Record<Protection, string> = {
  'call-site': 'on meeting sites',
  chat: 'on chat or mail sites used lately',
  pdf: 'PDFs',
  'recent-sound': 'played sound lately',
  changed: 'changed lately',
  'other-extension': 'kept by another extension',
};
const WHY: Record<string, string> = { pressure: 'memory is low', budget: 'over your tab limit' };
const from = <T extends string | number>(list: readonly T[], names: Record<T, string>) =>
  list.map((v) => [v, names[v]] as const);
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** What Tagged can measure, in one line. */
export function measured(v: View): string {
  const b = v.battery;
  return [
    v.memory ? `Memory: ${pct(v.memory.free)} free${v.memory.pressure ? ', low now' : ''}.` : '',
    v.cpu.load === undefined ? '' : `Processor: ${pct(v.cpu.load)} busy.`,
    b.watching && b.reading?.supported
      ? `Battery: ${pct(b.reading.level)}, ${b.reading.charging ? 'charging' : 'unplugged'}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Low power, and what to do when memory runs out (`tags-lw33`). */
export function PowerScreen({
  transport,
  perms,
  onBack,
  onOpenFull,
  pages,
}: ScreenProps & {
  /** Absent in the dialog: what needs access to websites or extensions is not loaded there. */
  pages?: PageScreens;
}) {
  const state = useRun();
  const { value, failed, load } = useLoad(transport, 'performance.get', ['settings', 'tabs']);
  const v = value?.view;
  if (!v) {
    return (
      <Screen title="Memory and low power" onBack={onBack}>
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
  type Patch = Parameters<typeof transport.send<'performance.set'>>[1]['patch'];
  const save = (patch: Patch) =>
    act(async () => {
      await transport.send('performance.set', { patch });
      return 'Saved.';
    });
  const flagged = (action: 'suspend' | 'shelve-untagged' | 'dismiss') =>
    act(async () => (await transport.send('performance.flagged', { action })).summary);
  const { memory, lowPower } = v.settings;
  const lp = v.lowPower.state;
  const off = state.busy;
  const kept = Object.entries(v.kept).map(([why, n]) => `${n} ${KEPT[why as Protection]}`);
  const quiet =
    !v.flagged.length && !v.audio.length && !v.idleOverDay.length && !v.overBudget.length;

  return (
    <Screen title="Memory and low power" onBack={onBack}>
      <Line
        title={`Low power is ${lp.on ? 'on' : 'off'}`}
        detail={`Suspends background tabs, quiets them and closes idle ones sooner.${
          lp.on && lp.reasons.length ? ` On because of: ${lp.reasons.join(', ')}.` : ''
        }`}
      >
        <Button
          variant={lp.on ? 'default' : 'go'}
          disabled={off}
          onClick={() =>
            act(async () => (await transport.send('performance.lowPower', { on: !lp.on })).summary)
          }
        >
          {lp.on ? 'Turn off' : 'Turn on now'}
        </Button>
      </Line>
      {v.settingsOk ? null : (
        <p role="alert">Your settings could not be read. These are the usual ones.</p>
      )}
      <Pick
        label="Low power"
        value={lowPower.mode}
        choices={from(LOW_POWER_MODES, MODE)}
        disabled={off}
        onChange={(mode) => save({ lowPower: { mode } })}
      />
      {lowPower.mode === 'auto' ? (
        <>
          <Pick
            label="On battery"
            value={lowPower.battery}
            choices={from(BATTERY_TRIGGERS, BATTERY)}
            disabled={off}
            onChange={(battery) => save({ lowPower: { battery } })}
          />
          <Pick
            label="When the computer is busy"
            hint="For 2 minutes or more"
            value={lowPower.cpuThreshold}
            choices={from(CPU_THRESHOLDS, CPU)}
            disabled={off}
            onChange={(cpuThreshold) => save({ lowPower: { cpuThreshold } })}
          />
        </>
      ) : null}
      <Pick
        label="In low power, suspend tabs not used for"
        value={lowPower.suspendIdleMin}
        choices={SUSPEND_IDLE_MINUTES.map((m) => [m, `${m} minutes`] as const)}
        disabled={off}
        onChange={(suspendIdleMin) => save({ lowPower: { suspendIdleMin } })}
      />
      <Pick
        label="Memory is low"
        value={memory.freeThreshold}
        choices={from(FREE_THRESHOLDS, FREE)}
        disabled={off}
        onChange={(freeThreshold) => save({ memory: { freeThreshold } })}
      />
      <Pick
        label="When memory runs low"
        hint="Tabs you marked “Always keep it loaded” are left alone"
        value={memory.action}
        choices={from(MEMORY_ACTIONS, ACTION)}
        disabled={off}
        onChange={(action) => save({ memory: { action } })}
      />
      <Pick
        label="Tell me when I pass"
        hint="Loaded tabs in one window"
        value={memory.tabBudget}
        choices={from(TAB_BUDGETS, BUDGET)}
        disabled={off}
        onChange={(tabBudget) => save({ memory: { tabBudget } })}
      />

      <Part title="Making Chrome slower right now">
        <p className="soft small">{measured(v)}</p>
        {v.overBudget.map((w) => (
          <Line
            key={w.windowId}
            title={w.label}
            detail={`${w.loaded} loaded tabs, and your limit is ${w.budget}`}
          />
        ))}
        {v.flagged.map((t) => (
          <Line
            key={t.tabId}
            site={hostOf(t.url)}
            title={t.title || t.url}
            detail={`Marked: ${t.reasons.map((r) => WHY[r] ?? r).join(', ')}. Not used for ${formatAge(t.idleMs)}${t.tagged ? '. Has tags, so it is never closed' : ''}`}
          />
        ))}
        {v.flagged.length ? (
          <div className="line">
            <Button disabled={off} onClick={() => flagged('suspend')}>
              Suspend these
            </Button>
            <Button disabled={off} onClick={() => flagged('shelve-untagged')}>
              Save and close the ones without tags
            </Button>
            <LinkButton disabled={off} onClick={() => flagged('dismiss')}>
              Leave them
            </LinkButton>
          </div>
        ) : null}
        {v.audio.map((t) => (
          <Line key={t.tabId} title={t.title} detail="Playing sound in the background" />
        ))}
        {v.idleOverDay[0] ? (
          <Line
            title={v.idleOverDay[0].title}
            detail={`${many(v.idleOverDay.length, 'tab')} loaded but not used for a day`}
          >
            <Button
              disabled={off}
              onClick={() =>
                act(async () => {
                  const tabIds = v.idleOverDay.map((t) => t.tabId);
                  return (await transport.send('tabs.suspend', { tabIds })).summary;
                })
              }
            >
              Suspend
            </Button>
          </Line>
        ) : null}
        {quiet ? <p className="soft small">Nothing stands out.</p> : null}
        {v.duplicates > 0 ? (
          <p className="soft small">{many(v.duplicates, 'tab')} open more than once.</p>
        ) : null}
        {kept.length ? (
          <p className="soft small">Left alone when memory is low: {kept.join(', ')}.</p>
        ) : null}
        {v.memoryStalled ? (
          <p className="small">
            Suspending for memory has stopped, because the last tabs freed nothing. It starts again
            when memory recovers.
          </p>
        ) : null}
        <p className="soft small">
          Chrome does not tell extensions how much memory each tab uses. Its own Task Manager does:
          Window menu, Task Manager. On Windows and Linux, press Shift+Esc.
        </p>
      </Part>
      {pages ? (
        <pages.CalmPart
          transport={transport}
          perms={perms}
          settings={lowPower}
          save={async (patch) => {
            await transport.send('performance.set', { patch: { lowPower: patch } });
            await load();
          }}
        />
      ) : (
        <Part
          title="What low power may do"
          action={
            <Button onClick={() => void onOpenFull('extensions').catch(() => undefined)}>
              Open the full page
            </Button>
          }
        >
          <p className="soft small">
            Lightening pages and pausing extensions need Chrome’s permission, so those switches are
            in the full page.
          </p>
        </Part>
      )}
      <SaidBar state={state} />
    </Screen>
  );
}
