import { useEffect, useRef, useState } from 'react';
import { describeJob, describeUndone, named, ROWS_SHOWN } from '../../../FolderTagsPanel';
import { type FolderRow, useFolderRun } from '../../../folder-tags-driver';
import type { PaletteTransport } from '../../../runtime-client';
import { Button, LinkButton } from '../../parts';
import { many } from '../../Screen';
import { readDraft, writeDraft } from './kept';

/** Turns the names of searchable folders into tags; one Undo takes them back. */
export function FolderTags({ transport }: { transport: PaletteTransport }) {
  const [run, driver] = useFolderRun(transport);
  const { job, busy, rows } = run;
  const [all, setAll] = useState(false);
  const [note, setNote] = useState('');
  const [looking, setLooking] = useState(false);
  useEffect(() => driver.watch(), [driver]);
  // Names being typed are still there after the page is loaded again.
  useEffect(() => {
    if (!driver.get().rows) driver.setRows(readDraft<FolderRow[]>('folders'));
  }, [driver]);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) writeDraft('folders', rows);
    first.current = false;
  }, [rows]);

  const off = busy !== '' || looking;
  const look = async () => {
    setLooking(true);
    setNote('');
    try {
      const { folders } = await transport.send('folderTags.preview', {});
      driver.setRows(folders.map((f) => ({ ...f, on: f.ticked })));
      if (!folders.length) setNote('No folder with pages is searched yet. Tick some above first.');
    } catch {
      setNote('Your bookmark folders could not be read.');
    } finally {
      setLooking(false);
    }
  };
  const edit = (id: string, change: Partial<FolderRow>) =>
    driver.setRows(rows?.map((r) => (r.folderId === id ? { ...r, ...change } : r)));
  const chosen = (rows ?? []).filter((r) => r.on && named(r.tag));
  const said = run.problem || (run.undone ? describeUndone(run.undone) : note);
  const unfinished = !!job && job.status !== 'done';

  return (
    <div className="form">
      {rows?.length ? null : (
        <LinkButton disabled={off} onClick={() => void look()}>
          Turn folder names into tags
        </LinkButton>
      )}
      {rows?.length ? (
        <>
          <p className="soft small">
            Each ticked folder’s name becomes a tag on the pages in it. One Undo takes them back.
          </p>
          {(all ? rows : rows.slice(0, ROWS_SHOWN)).map((r) => (
            <div key={r.folderId} className="sort">
              <input
                type="checkbox"
                className="cb"
                data-part="checkbox"
                aria-label={`Tag the pages in ${r.folder}`}
                checked={r.on}
                disabled={off}
                onChange={(e) => edit(r.folderId, { on: e.target.checked })}
              />
              <span className="what">
                <b dir="auto">
                  <span className="t">{r.folder}</span>
                </b>
                <small>
                  {many(r.pages, 'page')}
                  {r.on && !named(r.tag) ? '. No tag name, so it is left out' : ''}
                </small>
              </span>
              <input
                className="text short"
                dir="auto"
                maxLength={200}
                aria-label={`Tag for ${r.folder}`}
                value={r.tag}
                disabled={off}
                onChange={(e) => edit(r.folderId, { tag: e.target.value })}
              />
            </div>
          ))}
          <div className="line">
            <Button
              variant="go"
              disabled={off || !chosen.length}
              onClick={() =>
                void driver.start(chosen.map(({ folderId, tag }) => ({ folderId, tag })))
              }
            >
              Add tags from {many(chosen.length, 'folder')}
            </Button>
            {!all && rows.length > ROWS_SHOWN ? (
              <LinkButton onClick={() => setAll(true)}>Show all {rows.length}</LinkButton>
            ) : null}
            <LinkButton disabled={off} onClick={() => driver.setRows(undefined)}>
              Not now
            </LinkButton>
          </div>
        </>
      ) : null}
      {run.starting ? <output>Starting…</output> : null}
      {job ? (
        <>
          {busy ? <progress aria-label="Tagging pages" value={job.done} max={job.total} /> : null}
          <div className="line">
            <output>
              {busy === 'undo'
                ? 'Taking folder tags back…'
                : busy
                  ? 'Adding tags…'
                  : describeJob(job)}
            </output>
            {busy === 'apply' ? <LinkButton onClick={driver.stop}>Stop</LinkButton> : null}
            {unfinished && !busy ? (
              <Button onClick={() => void driver.proceed()}>Go on</Button>
            ) : null}
            {busy || job.status === 'undoing' ? null : (
              <Button disabled={off} onClick={() => void driver.undo()}>
                Undo folder tags
              </Button>
            )}
          </div>
        </>
      ) : null}
      {said ? <output>{said}</output> : null}
    </div>
  );
}
