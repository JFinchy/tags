import { useState } from 'react';
import { describeImport, MAX_FILE_BYTES } from '../../../DataCard';
import { folderDriver } from '../../../folder-tags-driver';
import { Button } from '../../parts';
import { many, Part, SaidBar, Screen, Tick } from '../../Screen';
import { useRun } from '../../use-rpc';
import type { ScreenProps } from '../kit';
import { ImportPart } from './ImportPart';
import { forgetDrafts } from './kept';

/** Checked against the worker's own lists in `reset-wording.test.ts`. */
export const RESET_DELETES =
  'tags, saved page records and their notes, your reading list, stashed groups, workspaces, learned rules, the search index and its model (captured page text and vectors), summaries, noted split pairs, retrieval counts, the note and tabs of your last End of day, the Shelf log, History and every other Undo, environments, saved site paths, query presets, login profiles, the local AI connection and its key, the GitHub token and what was read with it, and settings.';
export const RESET_KEEPS =
  'every bookmark, snapshots, snoozed tabs (they still come back), and site rules and their notes.';

function download(json: string, name: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Backup, restore, import and reset. Only in the full page (`tags-6q0l`). */
export function DataScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const [withSettings, setWithSettings] = useState(false);
  const [typed, setTyped] = useState('');
  const [resets, setResets] = useState(0);

  const save = () =>
    void state.run(async () => {
      const { json, filename, counts } = await transport.send('data.export', {});
      download(json, filename);
      return `Exported ${many(counts.pages, 'page')} and ${many(counts.tags, 'tag')} to ${filename}.`;
    }, 'The backup was not made. Nothing was changed.');
  const restore = (file: File | undefined) => {
    if (!file) return;
    void state.run(async () => {
      if (file.size > MAX_FILE_BYTES) return 'That file is over 50 MB, so it was not read.';
      const json = await file.text();
      const out = await transport.send('data.import', { json, includeSettings: withSettings });
      return out.ok ? describeImport(out) : out.message;
    }, 'The backup could not be restored.');
  };
  const reset = () =>
    void state.run(async () => {
      const out = await transport.send('data.reset', { confirm: typed });
      if (out.status === 'blocked') return out.message;
      setTyped('');
      folderDriver(transport).forget();
      forgetDrafts();
      setResets((n) => n + 1);
      return `Tagged is reset. Your bookmarks were not touched.${
        out.extensionsStillOff
          ? ' Some extensions it paused are still off: turn them on at chrome://extensions.'
          : ''
      }`;
    }, 'Resetting did not work.');

  return (
    <Screen title="Back up, import and reset" onBack={onBack}>
      <p className="soft">
        Your tags, notes and workspaces live on this computer. Saved pages are also ordinary Chrome
        bookmarks, in a folder called Tagged.
      </p>
      <Part
        title="Export a backup"
        action={
          <Button disabled={state.busy} onClick={save}>
            Export
          </Button>
        }
      >
        <p className="soft small">
          Tags, notes, saved pages, reading list, workspaces, site rules, addresses you saved for
          sites, and settings. Left out: snoozed tabs, earlier sessions, learned habits, History,
          saved page text, test users and keys.
        </p>
      </Part>
      <Part title="Restore a backup">
        <p className="soft small">
          Adds to what you have. Yours is kept where both differ. It makes no bookmarks, and never
          makes more tabs close than before.
        </p>
        <Tick
          label="Take its settings too"
          checked={withSettings}
          disabled={state.busy}
          onChange={setWithSettings}
        />
        <input
          type="file"
          accept="application/json,.json"
          aria-label="Choose a backup file"
          disabled={state.busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            restore(file);
          }}
        />
      </Part>
      <ImportPart key={resets} transport={transport} />
      <Part title="Reset Tagged">
        <form
          className="line"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed === 'reset') reset();
          }}
        >
          <label className="small" htmlFor="reset-word">
            Type reset to delete the list below
          </label>
          <input
            id="reset-word"
            className="text short"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button type="submit" variant="bad" disabled={state.busy || typed !== 'reset'}>
            Reset
          </Button>
        </form>
        <p className="small">
          <b>Deleted:</b> {RESET_DELETES}
        </p>
        <p className="small">
          <b>Kept:</b> {RESET_KEEPS}
        </p>
        <p className="soft small">
          Login profiles are not in a backup, so they cannot be brought back.
        </p>
      </Part>
      <SaidBar state={state} />
    </Screen>
  );
}
