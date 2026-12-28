import { type MutableRefObject, useEffect, useState } from 'react';
import { describeAdopt } from '../../../AdoptSection';
import { folderDriver } from '../../../folder-tags-driver';
import { Button } from '../../parts';
import { many, Tick, Waiting } from '../../Screen';
import { useLoad } from '../../use-rpc';
import type { Result, Run, ScreenProps } from '../kit';
import { FolderTags } from './FolderTags';
import { useKept } from './kept';

type Folder = Result<'adopt.tree'>['folders'][number];
/** Work a step still has to do before it is left; answers whether it was done. */
export type Pending = MutableRefObject<(() => Promise<boolean>) | undefined>;

function Folders({
  list,
  chosen,
  disabled,
  toggle,
}: {
  list: readonly Folder[];
  chosen: ReadonlySet<string>;
  disabled: boolean;
  toggle: (id: string) => void;
}) {
  return (
    <ul className="folders">
      {list.map((f) => (
        <li key={f.id}>
          <label className="tick start">
            <b dir="auto">{f.title || 'Folder without a name'}</b>
            <input
              type="checkbox"
              className="cb"
              data-part="checkbox"
              checked={chosen.has(f.id)}
              disabled={disabled}
              onChange={() => toggle(f.id)}
            />
          </label>
          {f.children.length ? (
            <Folders list={f.children} chosen={chosen} disabled={disabled} toggle={toggle} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Which bookmark folders search looks through, and their names as tags. */
export function Bookmarks({
  transport,
  state,
  pending,
  onTidy,
}: Pick<ScreenProps, 'transport'> & {
  state: Run;
  /** Holds "search what is ticked" while that is not done yet: the setup does it on Next. */
  pending?: Pending;
  /** To the ones that are never opened. */
  onTidy?: (() => void) | undefined;
}) {
  const tree = useLoad(transport, 'adopt.tree');
  const saved = useLoad(transport, 'adopt.get');
  const { value: old } = useLoad(transport, 'old.bookmarks', ['saved', 'history']);
  const idle = old ? old.total.never + old.total.year : 0;
  const [kept, setPicked] = useKept<{ all: boolean; ids: string[] } | undefined>(
    'bookmarks',
    undefined
  );
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState('');
  // How far a long one is.
  useEffect(() => {
    if (!adding) return;
    const timer = setInterval(() => {
      transport.send('adopt.status', {}).then(
        ({ progress: p }) =>
          p.state === 'running' && p.total > 0 && setDone(`${p.done} of ${p.total} bookmarks`),
        () => undefined
      );
    }, 250);
    return () => clearInterval(timer);
  }, [adding, transport]);

  const was = saved.value?.selection;
  const now = {
    all: kept?.all ?? was?.all ?? false,
    ids: new Set(kept?.ids ?? was?.folderIds),
  };
  const same =
    !was ||
    (now.all === was.all &&
      (now.all ||
        (now.ids.size === was.folderIds.length && was.folderIds.every((id) => now.ids.has(id)))));
  const add = async (): Promise<boolean> => {
    let ok = false;
    await state.run(async () => {
      setAdding(true);
      try {
        const { result } = await transport.send('adopt.set', {
          all: now.all,
          folderIds: [...now.ids],
        });
        await saved.load();
        setPicked(undefined);
        // An open list is out of date now. At once: in an effect it could wipe the list read next.
        folderDriver(transport).setRows(undefined);
        ok = true;
        return describeAdopt(result);
      } finally {
        setAdding(false);
        setDone('');
      }
    }, 'That did not work. Your bookmarks were not changed.');
    return ok;
  };
  useEffect(() => {
    if (!pending) return;
    pending.current = same ? undefined : add;
    return () => {
      pending.current = undefined;
    };
  });

  if (!tree.value || !saved.value) {
    return (
      <Waiting
        failed={tree.failed || saved.failed}
        load={async () => {
          await Promise.all([tree.load(), saved.load()]);
        }}
      />
    );
  }
  return (
    <>
      <Tick
        label="All bookmarks"
        checked={now.all}
        disabled={state.busy}
        onChange={(all) => setPicked({ all, ids: [...now.ids] })}
      />
      {now.all ? null : tree.value.folders.length === 0 ? (
        <p className="soft">You have no bookmark folders. There is nothing to do here.</p>
      ) : (
        <Folders
          list={tree.value.folders}
          chosen={now.ids}
          disabled={state.busy}
          toggle={(id) => {
            const ids = new Set(now.ids);
            if (!ids.delete(id)) ids.add(id);
            setPicked({ all: now.all, ids: [...ids] });
          }}
        />
      )}
      <div className="line">
        <Button disabled={state.busy || same} onClick={() => void add()}>
          Search these
        </Button>
        <output className="soft small">{done}</output>
      </div>
      <FolderTags transport={transport} />
      {onTidy && idle > 0 ? (
        <div className="line">
          <span>
            {many(idle, 'bookmark')} {idle === 1 ? 'was' : 'were'} not opened for a year, or never.
          </span>
          <Button disabled={state.busy} onClick={onTidy}>
            Look through them
          </Button>
        </div>
      ) : null}
      <p className="soft small">
        Tagged only reads your bookmarks. It never moves, renames or deletes one by itself.
      </p>
    </>
  );
}
