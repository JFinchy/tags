/** "Include bookmarks in search": used by Settings > Data and by setup step 2. */
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { busyButton } from './FolderTagsPanel';
import type { PaletteTransport } from './runtime-client';

type Tree = MessageMap['adopt.tree']['result']['folders'];
type Selection = MessageMap['adopt.get']['result']['selection'];
type AdoptResult = MessageMap['adopt.set']['result']['result'];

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

const ticks = (all: boolean, ids: readonly string[]) =>
  JSON.stringify([all, ...(all ? [] : [...ids].sort())]);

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
            <bdi>{f.title || '(untitled folder)'}</bdi>
          </label>
          {f.children.length > 0 ? (
            <FolderList folders={f.children} chosen={chosen} disabled={disabled} toggle={toggle} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
export function AdoptSection({
  transport,
  disabled = false,
  onBusy,
  onApplied,
  pending,
}: {
  transport: PaletteTransport;
  disabled?: boolean;
  onBusy?: (busy: boolean) => void;
  /** The selection is saved and the bookmarks in it are searchable. */
  onApplied?: () => void;
  /** Holds "add what is ticked" while the ticks differ from what is saved: setup runs it on Next. */
  pending?: MutableRefObject<(() => Promise<void>) | null>;
}) {
  const [folders, setFolders] = useState<Tree>([]);
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState('');
  const [adoptNote, setAdoptNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const alive = useRef(true);
  // Until the saved ticks are read, a tick made now would be overwritten by them.
  const off = busy || disabled || saved === '';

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
      setSaved(ticks(got.selection.all, got.selection.folderIds));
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
    if (!busy) return;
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
    if (off) return;
    if (pending) pending.current = null;
    setBusy(true);
    onBusy?.(true);
    setProgress('Starting\u2026');
    try {
      const { result } = await transport.send('adopt.set', { all, folderIds: [...chosen] });
      setAdoptNote(describeAdopt(result));
      onApplied?.();
    } catch {
      setAdoptNote('That did not work. Your bookmarks were not changed.');
    } finally {
      if (alive.current) {
        setBusy(false);
        setProgress('');
      }
      onBusy?.(false);
      await load();
    }
  };

  const dirty = saved !== '' && ticks(all, [...chosen]) !== saved;
  useEffect(() => {
    if (!pending) return;
    pending.current = dirty ? applyAdoption : null;
    // Gone with the section: kept, it would later add ticks that are no longer on screen.
    return () => {
      pending.current = null;
    };
  });

  return (
    <div className="grid gap-2" data-testid="adopt-section">
      <h3 className="font-medium text-sm">Include bookmarks in search</h3>
      <p className="text-xs opacity-70">
        Adds your existing bookmarks to search. Tagged only reads them: it never moves, renames or
        deletes one. Tags you add stay on this device.
      </p>
      <label className="flex items-center gap-2 cursor-pointer text-sm">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={all}
          disabled={off}
          onChange={(e) => setAll(e.target.checked)}
        />
        All bookmarks
      </label>
      {all ? null : <FolderList folders={folders} chosen={chosen} disabled={off} toggle={toggle} />}
      <div className="flex items-center gap-3">
        <button
          type="button"
          {...busyButton(off, 'btn btn-sm')}
          onClick={() => void applyAdoption()}
        >
          Add to search
        </button>
        <span className="text-sm" data-testid="adopt-progress" aria-live="polite">
          {progress || adoptNote}
        </span>
      </div>
    </div>
  );
}
