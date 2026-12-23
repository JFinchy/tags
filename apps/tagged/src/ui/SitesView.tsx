import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { AUTO_TAGS_RULE_NAME, isBuiltinSiteRule } from '../domain/sites/builtins';
import type { PaletteTransport } from './runtime-client';
import {
  EMPTY_ROUTE,
  type RouteDraft,
  routeDraftOf,
  routeFieldsOf,
  SiteRouteFields,
} from './SiteRouteFields';

type Listed = MessageMap['sites.list']['result'];
type Rule = Listed['rules'][number];

interface Draft extends RouteDraft {
  id?: string;
  pattern: string;
  name: string;
  description: string;
  tags: string;
  dupAction: '' | 'allow' | 'jump' | 'close-old' | 'flag';
  dupMatch: '' | 'exact' | 'ignore-hash' | 'ignore-query' | 'same-path';
  shelf: '' | 'default' | 'fast' | 'slow' | 'never';
  memory: '' | 'chrome' | 'keep-loaded' | 'suspend-first';
  private: boolean;
  /** Not edited here, only carried through: an opt-out must survive an edit. */
  autoTags?: boolean;
  openBeside?: boolean;
}

const EMPTY: Draft = {
  pattern: '',
  name: '',
  description: '',
  tags: '',
  dupAction: '',
  dupMatch: '',
  shelf: '',
  memory: '',
  private: false,
  ...EMPTY_ROUTE,
};

export function draftOf(rule: Rule): Draft {
  return {
    id: rule.id,
    pattern: rule.pattern,
    name: rule.name ?? '',
    description: rule.description,
    tags: (rule.defaultTags ?? []).join(', '),
    dupAction: rule.duplicates?.action ?? '',
    dupMatch: rule.duplicates?.match ?? '',
    shelf: rule.shelf ?? '',
    memory: rule.memory ?? '',
    private: rule.private === true,
    ...routeDraftOf(rule),
    ...(rule.autoTags === undefined ? {} : { autoTags: rule.autoTags }),
    ...(rule.openBeside === undefined ? {} : { openBeside: rule.openBeside }),
  };
}

/** The rule body the worker validates. Fields left blank are omitted (they inherit). */
export function ruleOf(d: Draft): Record<string, unknown> {
  const tags = d.tags
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean);
  const duplicates = {
    ...(d.dupAction ? { action: d.dupAction } : {}),
    ...(d.dupMatch ? { match: d.dupMatch } : {}),
  };
  return {
    pattern: d.pattern.trim(),
    ...(d.name.trim() ? { name: d.name.trim() } : {}),
    ...(tags.length > 0 ? { defaultTags: tags } : {}),
    ...(Object.keys(duplicates).length > 0 ? { duplicates } : {}),
    ...(d.shelf ? { shelf: d.shelf } : {}),
    ...(d.memory ? { memory: d.memory } : {}),
    ...(d.private ? { private: true } : {}),
    ...routeFieldsOf(d),
    ...(d.autoTags === undefined ? {} : { autoTags: d.autoTags }),
    ...(d.openBeside ? { openBeside: true } : {}),
  };
}

const PATTERN_HELP =
  'A site such as github.com (covers its subdomains), a path such as github.com/acme (that folder and below), or a * pattern such as *.example.com/docs/*.';

/** The Sites view (`#sites`): per-site rules (§7.10). */
export function SitesView({
  transport,
  initialPattern,
}: {
  transport: PaletteTransport;
  initialPattern?: string;
}) {
  const [data, setData] = useState<Listed>();
  // "Open beside" is offered only where the browser can split (§7.15).
  const [canSplit, setCanSplit] = useState(false);
  useEffect(() => {
    let live = true;
    transport
      .send('layouts.state', {})
      .then((r) => {
        if (live) setCanSplit(r?.canSplit === true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [transport]);
  const [draft, setDraft] = useState<Draft | undefined>(
    initialPattern ? { ...EMPTY, pattern: initialPattern } : undefined
  );
  const [count, setCount] = useState<{ ok: boolean; error?: string; count: number }>();
  const [message, setMessage] = useState('');
  /** A rule that could not be deleted and can be turned off instead. */
  const [kept, setKept] = useState<Rule>();
  const [probe, setProbe] = useState('');
  const [probed, setProbed] = useState<MessageMap['sites.resolve']['result']>();
  const [probeError, setProbeError] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await transport.send('sites.list', {});
      if (alive.current) setData(r);
    } catch {
      if (alive.current) setMessage('Could not read your site rules.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  // "Matches N open tabs", checked as the pattern is typed.
  const pattern = draft?.pattern ?? '';
  useEffect(() => {
    if (!pattern.trim()) {
      setCount(undefined);
      return;
    }
    let stale = false;
    transport
      .send('sites.matchCount', { pattern })
      .then((r) => {
        if (!stale) setCount(r);
      })
      .catch(() => {
        if (!stale) setCount(undefined);
      });
    return () => {
      stale = true;
    };
  }, [pattern, transport]);

  const save = async () => {
    if (!draft) return;
    try {
      const r = await transport.send('sites.save', {
        ...(draft.id ? { id: draft.id } : {}),
        rule: ruleOf(draft),
        description: draft.description,
      });
      setDraft(undefined);
      setMessage(
        r.synced
          ? 'Saved'
          : 'Saved on this device only: Chrome Sync could not store it (too big or over quota). It still applies here.'
      );
      await load();
    } catch {
      setMessage('That rule is not valid. Nothing was saved.');
    }
  };

  const remove = async (rule: Rule) => {
    try {
      const { deleted } = await transport.send('sites.delete', { id: rule.id });
      const builtin = !deleted && isBuiltinSiteRule(rule.id);
      setKept(builtin ? rule : undefined);
      setMessage(
        deleted
          ? `Removed the rule for ${rule.pattern}`
          : builtin
            ? `${AUTO_TAGS_RULE_NAME} is built in and cannot be deleted. You can turn it off instead.`
            : 'Nothing was removed.'
      );
      await load();
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  const turnOff = async (rule: Rule) => {
    try {
      await transport.send('sites.save', {
        id: rule.id,
        rule: ruleOf({ ...draftOf(rule), autoTags: false }),
        description: rule.description,
      });
      setKept(undefined);
      setMessage(`${AUTO_TAGS_RULE_NAME} is off.`);
      await load();
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  const check = async () => {
    setProbeError('');
    setProbed(undefined);
    try {
      setProbed(await transport.send('sites.resolve', { url: probe.trim() }));
    } catch {
      setProbeError('Enter a full web address starting with http:// or https://.');
    }
  };

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  return (
    <div className="p-6 max-w-3xl mx-auto grid gap-4" data-testid="sites-view">
      <h1 className="text-xl font-semibold">Sites</h1>
      <p className="text-sm opacity-70">
        A rule changes how Tagged treats one site: tags added when you stash it, how fast Shelf
        tidies it, what happens to duplicates, whether it stays loaded, or whether Tagged ignores it
        completely (private). When two rules disagree on a field, the more specific pattern wins.
      </p>

      <section className="card bg-base-100 border border-base-300" aria-label="Rules">
        <div className="card-body gap-2">
          <div className="flex items-center justify-between">
            <h2 className="card-title text-base">Rules</h2>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setDraft({ ...EMPTY })}
            >
              Add rule
            </button>
          </div>
          {data && !data.syncOk ? (
            <p role="alert" className="text-sm">
              Chrome Sync could not be read, so only the rules saved on this device are shown.
            </p>
          ) : null}
          {data && data.invalid > 0 ? (
            <p role="alert" className="text-sm text-warning">
              {data.invalid === 1
                ? '1 stored rule has an unusable pattern and is being ignored.'
                : `${data.invalid} stored rules have unusable patterns and are being ignored.`}{' '}
              Re-create {data.invalid === 1 ? 'it' : 'them'} if a site should be private.
            </p>
          ) : null}
          {data && data.rules.length === 0 ? (
            <p className="text-sm opacity-70">No rules yet.</p>
          ) : null}
          <ul className="grid gap-2">
            {(data?.rules ?? []).map((r) => (
              <li
                key={r.id}
                className="border border-base-300 rounded p-2 text-sm"
                data-testid="site-rule"
              >
                <div className="flex items-center gap-2">
                  <strong>
                    {r.name ?? (isBuiltinSiteRule(r.id) ? AUTO_TAGS_RULE_NAME : r.pattern)}
                  </strong>
                  {r.name || isBuiltinSiteRule(r.id) ? (
                    <code className="opacity-70">{r.pattern}</code>
                  ) : null}
                  {r.private ? <span className="badge badge-sm badge-warning">private</span> : null}
                  {data?.localOnly.includes(r.id) ? (
                    <span className="badge badge-sm" title="Chrome Sync could not store this rule">
                      this device only
                    </span>
                  ) : null}
                  <span className="grow" />
                  <button type="button" className="btn btn-xs" onClick={() => setDraft(draftOf(r))}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => void remove(r)}
                  >
                    Delete
                  </button>
                </div>
                <div className="text-xs opacity-70">{summaryOf(r)}</div>
                {r.description ? <div className="text-xs mt-1">{r.description}</div> : null}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {draft ? (
        <section className="card bg-base-100 border border-base-300" aria-label="Rule editor">
          <div className="card-body gap-2">
            <h2 className="card-title text-base">{draft.id ? 'Edit rule' : 'Add rule'}</h2>
            <label className="grid gap-1 text-sm">
              Pattern
              <input
                className="input input-sm input-bordered"
                value={draft.pattern}
                onChange={(e) => set('pattern', e.target.value)}
                placeholder="github.com/acme"
              />
              <span className="text-xs opacity-70">{PATTERN_HELP}</span>
            </label>
            {count ? (
              <output className="text-xs block" data-testid="match-count">
                {count.ok
                  ? `Matches ${count.count} open tab${count.count === 1 ? '' : 's'}`
                  : (count.error ?? 'Not a valid pattern')}
              </output>
            ) : null}
            <label className="grid gap-1 text-sm">
              Name (optional)
              <input
                className="input input-sm input-bordered"
                value={draft.name}
                onChange={(e) => set('name', e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Description (optional, kept on this device)
              <textarea
                className="textarea textarea-bordered textarea-sm"
                value={draft.description}
                onChange={(e) => set('description', e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Tags to add when I stash a page here (comma separated)
              <input
                className="input input-sm input-bordered"
                value={draft.tags}
                onChange={(e) => set('tags', e.target.value)}
                placeholder="work, reference"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <Select
                label="Duplicate pages"
                value={draft.dupAction}
                onChange={(v) => set('dupAction', v as Draft['dupAction'])}
                options={[
                  ['', 'Use my global setting'],
                  ['flag', 'Mark them'],
                  ['jump', 'Jump to the open one'],
                  ['close-old', 'Close the older one'],
                  ['allow', 'Allow duplicates'],
                ]}
              />
              <Select
                label="Same page means"
                value={draft.dupMatch}
                onChange={(v) => set('dupMatch', v as Draft['dupMatch'])}
                options={[
                  ['', 'Use my global setting'],
                  ['exact', 'The exact address'],
                  ['ignore-hash', 'Ignore the #fragment'],
                  ['ignore-query', 'Ignore ?query and #fragment'],
                  ['same-path', 'Same site and path'],
                ]}
              />
              <Select
                label="Shelf"
                value={draft.shelf}
                onChange={(v) => set('shelf', v as Draft['shelf'])}
                options={[
                  ['', 'Use my global setting'],
                  ['fast', 'Tidy fast (2 hours idle)'],
                  ['slow', 'Tidy slowly (3 days idle)'],
                  ['never', 'Never tidy'],
                  ['default', 'Default'],
                ]}
              />
              <Select
                label="Memory"
                value={draft.memory}
                onChange={(v) => set('memory', v as Draft['memory'])}
                options={[
                  ['', "Chrome's default"],
                  ['chrome', 'Let Chrome decide'],
                  ['keep-loaded', 'Keep loaded (Chrome will not unload these tabs)'],
                  ['suspend-first', 'Suspend first (saved; not acted on yet)'],
                ]}
              />
            </div>
            <SiteRouteFields draft={draft} set={(k, v) => set(k, v as never)} />
            <label className="flex items-center gap-3 cursor-pointer text-sm">
              <input
                type="checkbox"
                className="toggle toggle-sm"
                checked={draft.private}
                onChange={(e) => set('private', e.target.checked)}
              />
              <span>
                Private site
                <span className="block text-xs opacity-70">
                  Tagged never stashes, shelves, saves, searches, snapshots, counts or bulk-closes
                  pages here. Pages already saved from it are hidden, not deleted.
                </span>
              </span>
            </label>
            {canSplit ? (
              <label className="flex items-center gap-3 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  className="toggle toggle-sm"
                  checked={draft.openBeside === true}
                  onChange={(e) => set('openBeside', e.target.checked)}
                />
                <span>
                  Open beside this tab
                  <span className="block text-xs opacity-70">
                    A link to this site that opens a new tab opens in split view.
                  </span>
                </span>
              </label>
            ) : null}
            <div className="card-actions justify-end">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setDraft(undefined)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!draft.pattern.trim() || count?.ok === false}
                onClick={() => void save()}
              >
                Save rule
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <section className="card bg-base-100 border border-base-300" aria-label="Which rule applies?">
        <div className="card-body gap-2">
          <h2 className="card-title text-base">Which rule applies?</h2>
          <div className="flex gap-2">
            <input
              className="input input-sm input-bordered grow"
              aria-label="Web address to check"
              value={probe}
              onChange={(e) => setProbe(e.target.value)}
              placeholder="https://github.com/acme/app"
            />
            <button type="button" className="btn btn-sm" onClick={() => void check()}>
              Check
            </button>
          </div>
          {probeError ? <p className="text-xs">{probeError}</p> : null}
          {probed ? (
            <div className="text-sm" data-testid="resolution">
              {probed.private ? <p className="font-medium">This address is private.</p> : null}
              <ul>
                {resolutionLines(probed, data?.rules ?? []).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </section>

      <output aria-live="polite" className="text-sm min-h-5 block">
        {message}
      </output>
      {kept ? (
        <button type="button" className="btn btn-sm" onClick={() => void turnOff(kept)}>
          Turn auto-tags off
        </button>
      ) : null}
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <select
        className="select select-sm select-bordered"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function summaryOf(r: Rule): string {
  const parts: string[] = [];
  if (r.defaultTags?.length) parts.push(`tags: ${r.defaultTags.map((t) => `#${t}`).join(' ')}`);
  if (r.duplicates?.action) parts.push(`duplicates: ${r.duplicates.action}`);
  if (r.duplicates?.match) parts.push(`match: ${r.duplicates.match}`);
  if (r.shelf) parts.push(`shelf: ${r.shelf}`);
  if (r.memory) parts.push(`memory: ${r.memory}`);
  if (r.openIn) parts.push(`open in: ${r.openIn.replace('group:', '@')}`);
  if (r.homeUrl) parts.push(`home: ${r.homeUrl}`);
  if (r.autoTags !== undefined) parts.push(`auto-tags: ${r.autoTags ? 'on' : 'off'}`);
  return parts.length > 0 ? parts.join(' · ') : 'No settings changed';
}

export function resolutionLines(
  r: MessageMap['sites.resolve']['result'],
  rules: readonly Rule[]
): string[] {
  const label = (id: string | null | undefined) => {
    if (!id) return 'your global setting';
    const rule = rules.find((x) => x.id === id);
    return rule ? `rule ${rule.name ?? rule.pattern}` : 'a rule';
  };
  const f = r.fields;
  const s = r.sources as Record<string, string | null | undefined>;
  return [
    `Default tags: ${f.defaultTags.length ? f.defaultTags.map((t) => `#${t}`).join(' ') : 'none'} (${label(s.defaultTags)})`,
    `Duplicates: ${f.duplicateAction} (${label(s.duplicateAction)})`,
    `Same page means: ${f.duplicateMatch} (${label(s.duplicateMatch)})`,
    `Shelf: ${f.shelf} (${label(s.shelf)})`,
    `Memory: ${f.memory} (${label(s.memory)})`,
    `Private: ${f.private ? 'yes' : 'no'} (${label(s.private)})`,
  ];
}
