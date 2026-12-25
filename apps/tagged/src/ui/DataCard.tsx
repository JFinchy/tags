import { useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { ImportOutcome } from '../domain/data/import';
import { AdoptSection } from './AdoptSection';
import { FolderTagsPanel } from './FolderTagsPanel';
import { folderDriver } from './folder-tags-driver';
import { ImportersCard } from './ImportersCard';
import type { PaletteTransport } from './runtime-client';

export { describeAdopt } from './AdoptSection';

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const fmt = (n: number) => n.toLocaleString('en-US');

function readingNote(r: { readingAdded?: number; rejected: { reading?: number } }): string {
  const parts = [
    r.readingAdded ? `${r.readingAdded} added` : '',
    r.rejected.reading ? `${r.rejected.reading} rejected (invalid)` : '',
  ].filter(Boolean);
  return parts.length ? ` Reading: ${parts.join(', ')}.` : '';
}

function skippedNote(r: { environmentsSkipped?: number; presetsSkipped?: number }): string {
  return r.environmentsSkipped || r.presetsSkipped
    ? ' Developer addresses and query presets were left out: they need “Also import settings”.'
    : '';
}

const SETTING_NAMES: Record<string, string> = {
  'shelf.enabled': 'Shelf on',
  'shelf.untaggedIdleMs': 'Shelf time for untagged tabs',
  'shelf.taggedIdleMs': 'Shelf time for tagged tabs',
  'shelf.groups': 'Shelf and tab groups',
  'developer.enabled': 'Developer tools',
  'developer.subPagesAsOne': 'sub-pages as one page',
  'developer.providers': 'developer providers',
  'duplicates.action': 'what to do with duplicates',
  'duplicates.match': 'what counts as a duplicate',
  'memory.action': 'shelving under memory pressure',
  'memory.freeThreshold': 'memory limit',
  'memory.tabBudget': 'tab budget',
  'lowPower.mode': 'low power',
  'lowPower.cpuThreshold': 'low power CPU limit',
  'lowPower.battery': 'low power battery limit',
};

/** What the file holds that was not taken, and why. */
function leftOutNote(r: Extract<ImportOutcome, { ok: true }>): string {
  const count = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;
  const kept = Object.entries({
    tags: ['tag', 'tags'],
    pages: ['page note or name', 'page notes or names'],
    reading: ['reading item', 'reading items'],
    environments: ['developer address', 'developer addresses'],
    presets: ['query preset', 'query presets'],
    savedPaths: ['saved path', 'saved paths'],
  } as const).flatMap(([k, [one, many]]) => {
    const n = r.keptYours?.[k as keyof NonNullable<typeof r.keptYours>];
    return n ? [count(n, one, many)] : [];
  });
  const closing = [
    ...(r.settingsLeftOut ?? []).map((id) => SETTING_NAMES[id] ?? id),
    ...(r.rulesLimited
      ? [`closing options of ${count(r.rulesLimited, 'site rule', 'site rules')}`]
      : []),
  ];
  return (
    (kept.length ? ` Yours were kept where the file differs: ${kept.join(', ')}.` : '') +
    (closing.length
      ? ` Left out, so that no more tabs close than before: ${closing.join(', ')}. Change these in Settings if you want them.`
      : '') +
    (r.savedPathsElsewhere
      ? ` ${count(r.savedPathsElsewhere, 'saved path was', 'saved paths were')} left out: the address is not one of the site’s.`
      : '')
  );
}

/** What happened to the file's workspaces: none of them is dropped silently. */
function workspaceNote(r: {
  workspacesAdded: number;
  workspacesKept: number;
  workspacesOverLimit: number;
  rejected: { workspaces: number };
}): string {
  const parts = [
    r.workspacesAdded ? `${r.workspacesAdded} added` : '',
    r.workspacesKept ? `${r.workspacesKept} kept yours (name already used)` : '',
    r.rejected.workspaces ? `${r.rejected.workspaces} rejected (invalid)` : '',
    r.workspacesOverLimit ? `${r.workspacesOverLimit} rejected (workspace limit reached)` : '',
  ].filter(Boolean);
  return parts.length ? ` Workspaces: ${parts.join(', ')}.` : '';
}

/** Settings > Data: adopt bookmarks, export, import, reset. Everything goes through worker messages. */
/** Checked against `RESET_CLEARED` / `RESET_KEPT` in `reset-wording.test.ts`. */
export const RESET_WARNING =
  'Reset deletes your tags, saved page records and their notes, your reading list, stashed groups, the Shelf log, noted split pairs, retrieval counts, workspaces, learned rules, the merge Undo history, the import Undo history, the Undo for folder names turned into tags, the search index (captured page text and vectors), summaries, the local AI connection and its key, login profiles, environments, saved site paths, query presets, the GitHub token and what was read with it, and general settings. It turns Meaning search off and removes its downloaded model. It keeps snapshots, snoozed tabs (they still reopen), site rules and their notes. It never deletes a bookmark; bookmarks in the Tagged folder are listed again, without tags. Login profiles are not in exports, so they cannot be recovered.';

export function DataCard({
  transport,
  onReset,
}: {
  transport: PaletteTransport;
  onReset?: () => void;
}) {
  const [busy, setBusy] = useState<'' | 'adopt' | 'export' | 'import' | 'reset'>('');
  // Reset drops the folder choice: the section is remounted and reads it again.
  const [resets, setResets] = useState(0);
  const [includeSettings, setIncludeSettings] = useState(false);
  const [dataNote, setDataNote] = useState('');
  const [confirm, setConfirm] = useState('');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const doExport = async () => {
    setBusy('export');
    try {
      const out = await transport.send('data.export', {});
      const url = URL.createObjectURL(new Blob([out.json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = out.filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDataNote(
        `Exported ${fmt(out.counts.pages)} pages and ${fmt(out.counts.tags)} tags to ${out.filename}.`
      );
    } catch {
      setDataNote('Export failed. Nothing was changed.');
    } finally {
      if (alive.current) setBusy('');
    }
  };

  const doImport = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setDataNote('That file is larger than 50 MB, so it was not read.');
      return;
    }
    setBusy('import');
    try {
      const out = await transport.send('data.import', {
        json: await file.text(),
        includeSettings,
      });
      if (!out.ok) {
        setDataNote(out.message);
      } else {
        const r = out.rejected;
        const bad =
          r.pages +
          r.tags +
          r.groups +
          r.sites +
          (r.environments ?? 0) +
          (r.queryPresets ?? 0) +
          (r.savedPaths ?? 0) +
          (r.refusals ?? 0);
        setDataNote(
          `Imported: ${fmt(out.pagesAdded)} new pages, ${fmt(out.pagesMerged)} merged, ${fmt(out.tagsAdded)} new tags.` +
            (bad ? ` ${fmt(bad)} invalid row${bad === 1 ? '' : 's'} skipped.` : '') +
            (out.sitesKept ? ` Site rules: ${fmt(out.sitesKept)} kept yours.` : '') +
            readingNote(out) +
            workspaceNote(out) +
            skippedNote(out) +
            leftOutNote(out) +
            (out.settingsApplied.length ? ' Settings imported.' : '') +
            (out.settingsError ? ' Settings could not be saved.' : '')
        );
      }
    } catch {
      setDataNote('Import failed. Nothing was changed.');
    } finally {
      if (alive.current) setBusy('');
    }
  };

  const doReset = async () => {
    setBusy('reset');
    try {
      const out = await transport.send('data.reset', { confirm });
      if (out.status === 'blocked') setDataNote(out.message);
      else {
        setDataNote(
          `Tagged data was reset. Your bookmarks were not touched.${
            out.extensionsStillOff
              ? ' Some extensions Tagged paused are still off: enable them at chrome://extensions.'
              : ''
          }`
        );
        setConfirm('');
        folderDriver(transport).forget();
        setResets((n) => n + 1);
        onReset?.();
      }
    } catch {
      setDataNote('Reset failed. Nothing was changed.');
    } finally {
      if (alive.current) setBusy('');
    }
  };

  return (
    <section className="card bg-base-100 border border-base-300" aria-labelledby="settings-data">
      <div className="card-body gap-3">
        <h2 id="settings-data" className="card-title text-base">
          Data
        </h2>

        <AdoptSection
          key={resets}
          transport={transport}
          disabled={busy !== '' && busy !== 'adopt'}
          onBusy={(on) => setBusy(on ? 'adopt' : '')}
        />

        <FolderTagsPanel key={`tags-${resets}`} transport={transport} onlyIfUsed />

        <ImportersCard transport={transport} />

        <div className="grid gap-2" data-testid="backup-section">
          <h3 className="font-medium text-sm">Export, import and reset</h3>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy !== ''}
              onClick={() => void doExport()}
            >
              Export
            </button>
            <label className="btn btn-sm">
              Import…
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="Import file"
                disabled={busy !== ''}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void doImport(file);
                }}
              />
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                checked={includeSettings}
                onChange={(e) => setIncludeSettings(e.target.checked)}
              />
              Also import settings
            </label>
          </div>
          <p className="text-xs opacity-70">
            Import adds to what you have; it never replaces it. It creates no bookmarks. Shelf stays
            as you set it on this device.
          </p>
          <div className="flex items-center gap-2">
            <input
              className="input input-sm"
              aria-label="Type reset to confirm"
              placeholder="type reset"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm btn-error btn-soft"
              disabled={busy !== '' || confirm !== 'reset'}
              onClick={() => void doReset()}
            >
              Reset Tagged data
            </button>
          </div>
          <p className="text-xs opacity-70">{RESET_WARNING}</p>
          <output aria-live="polite" data-testid="data-note" className="text-sm min-h-5 block">
            {dataNote}
          </output>
        </div>
      </div>
    </section>
  );
}
