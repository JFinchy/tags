import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { ImportersCard } from './ImportersCard';
import type { PaletteTransport } from './runtime-client';

type Tree = MessageMap['adopt.tree']['result']['folders'];
type Selection = MessageMap['adopt.get']['result']['selection'];
type AdoptResult = MessageMap['adopt.set']['result']['result'];

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const fmt = (n: number) => n.toLocaleString('en-US');

export function describeAdopt(r: AdoptResult): string {
  const parts = [
    `Indexed ${fmt(r.added + r.existing)} bookmark${r.added + r.existing === 1 ? '' : 's'}`,
  ];
  if (r.added) parts.push(`${fmt(r.added)} new`);
  if (r.skipped) parts.push(`${fmt(r.skipped)} skipped (not web pages)`);
  if (r.duplicates) parts.push(`${fmt(r.duplicates)} duplicate${r.duplicates === 1 ? '' : 's'}`);
  if (r.removed) parts.push(`${fmt(r.removed)} no longer included`);
  return `${parts.join(' · ')}.`;
}

function FolderList({
  folders,
  chosen,
  disabled,
  toggle,
}: {
  folders: Tree;
  chosen: ReadonlySet<string>;
  disabled: boolean;
  toggle: (id: string) => void;
}) {
  return (
    <ul className="ml-4 grid gap-1">
      {folders.map((f) => (
        <li key={f.id}>
          <label className="flex items-center gap-2 cursor-pointer text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={chosen.has(f.id)}
              disabled={disabled}
              onChange={() => toggle(f.id)}
            />
            {f.title || '(untitled folder)'}
          </label>
          {f.children.length > 0 ? (
            <FolderList folders={f.children} chosen={chosen} disabled={disabled} toggle={toggle} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
function readingNote(r: { readingAdded?: number; rejected: { reading?: number } }): string {
  const parts = [
    r.readingAdded ? `${r.readingAdded} added` : '',
    r.rejected.reading ? `${r.rejected.reading} rejected (invalid)` : '',
  ].filter(Boolean);
  return parts.length ? ` Reading: ${parts.join(', ')}.` : '';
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
  'Reset deletes your tags, saved page records and their notes, your reading list, stashed groups, the Shelf log, noted split pairs, retrieval counts, workspaces, learned rules, the merge Undo history, the import Undo history, the search index (captured page text and vectors), summaries, the local AI connection and its key, login profiles, environments, query presets, the GitHub token and what was read with it, and general settings. It turns Meaning search off and removes its downloaded model. It keeps snapshots, snoozed tabs (they still reopen), site rules and their notes. It never deletes a bookmark; bookmarks in the Tagged folder are listed again, without tags. Login profiles are not in exports, so they cannot be recovered.';

export function DataCard({
  transport,
  onReset,
}: {
  transport: PaletteTransport;
  onReset?: () => void;
}) {
  const [folders, setFolders] = useState<Tree>([]);
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState('');
  const [adoptNote, setAdoptNote] = useState('');
  const [busy, setBusy] = useState<'' | 'adopt' | 'export' | 'import' | 'reset'>('');
  const [includeSettings, setIncludeSettings] = useState(false);
  const [dataNote, setDataNote] = useState('');
  const [confirm, setConfirm] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const [tree, got] = await Promise.all([
        transport.send('adopt.tree', {}),
        transport.send('adopt.get', {}),
      ]);
      if (!alive.current) return;
      setFolders(tree.folders);
      setAll(got.selection.all);
      setChosen(new Set((got.selection as Selection).folderIds));
      if (got.last) setAdoptNote(describeAdopt(got.last));
    } catch {
      if (alive.current) setAdoptNote('Could not read your bookmark folders.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  // While an adoption runs, ask the worker how far it is ("Indexed 3,210 of 12,000").
  useEffect(() => {
    if (busy !== 'adopt') return;
    const timer = setInterval(() => {
      transport
        .send('adopt.status', {})
        .then(({ progress: p }) => {
          if (alive.current && p.state === 'running' && p.total > 0) {
            setProgress(`Indexed ${fmt(p.done)} of ${fmt(p.total)}`);
          }
        })
        .catch(() => undefined);
    }, 250);
    return () => clearInterval(timer);
  }, [busy, transport]);

  const toggle = (id: string) =>
    setChosen((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const applyAdoption = async () => {
    setBusy('adopt');
    setProgress('Starting…');
    try {
      const { result } = await transport.send('adopt.set', { all, folderIds: [...chosen] });
      setAdoptNote(describeAdopt(result));
    } catch {
      setAdoptNote('That did not work. Your bookmarks were not changed.');
    } finally {
      if (alive.current) {
        setBusy('');
        setProgress('');
      }
      await load();
    }
  };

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
        const bad = out.rejected.pages + out.rejected.tags + out.rejected.groups;
        setDataNote(
          `Imported: ${fmt(out.pagesAdded)} new pages, ${fmt(out.pagesMerged)} merged, ${fmt(out.tagsAdded)} new tags.` +
            (bad ? ` ${fmt(bad)} invalid row${bad === 1 ? '' : 's'} skipped.` : '') +
            (out.sitesKept ? ` Site rules: ${fmt(out.sitesKept)} kept yours.` : '') +
            readingNote(out) +
            workspaceNote(out) +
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
        onReset?.();
      }
    } catch {
      setDataNote('Reset failed. Nothing was changed.');
    } finally {
      if (alive.current) setBusy('');
      await load();
    }
  };

  return (
    <section className="card bg-base-100 border border-base-300" aria-labelledby="settings-data">
      <div className="card-body gap-3">
        <h2 id="settings-data" className="card-title text-base">
          Data
        </h2>

        <div className="grid gap-2" data-testid="adopt-section">
          <h3 className="font-medium text-sm">Include bookmarks in search</h3>
          <p className="text-xs opacity-70">
            Adds your existing bookmarks to search. Tagged only reads them: it never moves, renames
            or deletes one. Tags you add stay on this device.
          </p>
          <label className="flex items-center gap-2 cursor-pointer text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={all}
              disabled={busy !== ''}
              onChange={(e) => setAll(e.target.checked)}
            />
            All bookmarks
          </label>
          {all ? null : (
            <FolderList folders={folders} chosen={chosen} disabled={busy !== ''} toggle={toggle} />
          )}
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy !== ''}
              onClick={() => void applyAdoption()}
            >
              Update search
            </button>
            <span className="text-sm" data-testid="adopt-progress" aria-live="polite">
              {progress || adoptNote}
            </span>
          </div>
        </div>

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
