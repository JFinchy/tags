import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { CalmSettings } from './CalmSettings';
import type { PaletteTransport } from './runtime-client';

type Settings = MessageMap['performance.set']['result']['settings'];

const FREE: Array<[string, string]> = [
  ['off', 'Never act on low memory'],
  ['0.25', 'Free memory below 25%'],
  ['0.15', 'Free memory below 15%'],
  ['0.1', 'Free memory below 10%'],
];
const ACTION: Array<[string, string]> = [
  ['flag', 'Only flag the heaviest idle tabs'],
  ['suspend', 'Suspend them (they reload when opened)'],
  ['shelve-untagged', 'Shelve the untagged ones (saved as a bookmark first)'],
];
const BUDGET: Array<[string, string]> = [
  ['off', 'No limit'],
  ['25', '25 loaded tabs per window'],
  ['50', '50 loaded tabs per window'],
  ['100', '100 loaded tabs per window'],
];
const MODE: Array<[string, string]> = [
  ['off', 'Off'],
  ['auto', 'Automatic'],
  ['on', 'Always on'],
];
const CPU: Array<[string, string]> = [
  ['off', 'Ignore CPU'],
  ['0.7', 'CPU above 70% for 2 minutes'],
  ['0.85', 'CPU above 85% for 2 minutes'],
];
const BATTERY: Array<[string, string]> = [
  ['off', 'Ignore the battery'],
  ['unplugged', 'On battery power'],
  ['0.2', 'On battery and below 20%'],
];
const IDLE: Array<[string, string]> = [
  ['5', '5 minutes'],
  ['15', '15 minutes'],
  ['30', '30 minutes'],
];

/** `<option>` values are strings; settings use numbers and 'off'. */
const parse = (v: string): number | string =>
  v === 'off' || Number.isNaN(Number(v)) ? v : Number(v);

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number | string;
  options: Array<[string, string]>;
  onChange: (v: number | string) => void;
}) {
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <select
        className="select select-sm select-bordered"
        value={String(value)}
        onChange={(e) => onChange(parse(e.target.value))}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Settings, Performance & low power card (§7.12, §7.14). */
export function PerformanceCard({ transport }: { transport: PaletteTransport }) {
  const [settings, setSettings] = useState<Settings>();
  const [message, setMessage] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await transport.send('performance.get', {});
      if (alive.current) setSettings(r.view.settings);
    } catch {
      if (alive.current) setMessage('Could not read the performance settings.');
    }
  }, [transport]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const save = async (patch: MessageMap['performance.set']['args']['patch']) => {
    try {
      const r = await transport.send('performance.set', { patch });
      setSettings(r.settings);
      setMessage('Saved');
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  return (
    <section
      className="card bg-base-100 border border-base-300"
      aria-labelledby="settings-performance"
      data-testid="performance-card"
    >
      <div className="card-body gap-2">
        <h2 id="settings-performance" className="card-title text-base">
          Performance &amp; low power
        </h2>
        {!settings ? (
          message ? (
            <p role="alert" className="text-sm">
              {message}
            </p>
          ) : (
            <span className="loading loading-spinner" role="img" aria-label="Loading" />
          )
        ) : (
          <>
            <Select
              label="When memory runs low"
              value={settings.memory.freeThreshold}
              options={FREE}
              onChange={(v) => void save({ memory: { freeThreshold: v as never } })}
            />
            <Select
              label="Then"
              value={settings.memory.action}
              options={ACTION}
              onChange={(v) => void save({ memory: { action: v as never } })}
            />
            <Select
              label="Tab limit"
              value={settings.memory.tabBudget}
              options={BUDGET}
              onChange={(v) => void save({ memory: { tabBudget: v as never } })}
            />
            <Select
              label="Low power mode"
              value={settings.lowPower.mode}
              options={MODE}
              onChange={(v) => void save({ lowPower: { mode: v as never } })}
            />
            <Select
              label="Turn it on when"
              value={settings.lowPower.cpuThreshold}
              options={CPU}
              onChange={(v) => void save({ lowPower: { cpuThreshold: v as never } })}
            />
            <Select
              label="Or when"
              value={settings.lowPower.battery}
              options={BATTERY}
              onChange={(v) => void save({ lowPower: { battery: v as never } })}
            />
            <Select
              label="Suspend background tabs idle for"
              value={settings.lowPower.suspendIdleMin}
              options={IDLE}
              onChange={(v) => void save({ lowPower: { suspendIdleMin: v as never } })}
            />
            <CalmSettings
              transport={transport}
              settings={settings.lowPower}
              save={(patch) => save({ lowPower: patch })}
            />
            <p className="text-xs opacity-70" data-testid="performance-exemptions">
              Never touched by any of this: pinned tabs, the tab you are on, tabs playing sound,
              private sites, incognito windows, and sites set to Keep loaded. Tagged and grouped
              tabs are never closed. Nothing is closed unless you choose "Shelve the untagged ones".
              Low power also mutes background tabs and makes Shelf run 4 times sooner.
            </p>
            <p className="text-xs opacity-70" data-testid="performance-unseen">
              Chrome does not tell Tagged when a tab is in a call or sharing the screen, and Tagged
              cannot see half-typed text. So by itself it also leaves PDFs, tabs that made sound in
              the last 10 minutes, tabs another extension keeps loaded, known meeting sites until
              unused for 12 hours, and known chat and mail sites until unused for 2. A tab whose
              title or icon changed in the last 30 minutes stays too, until unused for 2 hours. A
              site set to "Suspend first" skips the PDF, chat, mail and title checks. Shelf does not
              close these tabs either. All of this can miss one.
            </p>
            <output aria-live="polite" className="text-sm min-h-5 block">
              {message}
            </output>
          </>
        )}
      </div>
    </section>
  );
}
