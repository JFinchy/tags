import { useState } from 'react';
import type { MessageMap } from '../../../background/messages';
import { linkOf, readPath } from '../../../domain/sites/path-links';
import { MAX_NAME } from '../../../domain/sites/types';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton, TagSuggest } from '../parts';
import { Screen } from '../Screen';
import { useTagOptions } from '../tag-source';
import type { SiteTools } from './rule';

type Result = MessageMap['paths.list']['result'];
export type SavedPath = Result['paths'][number];
export type PathInput = MessageMap['paths.save']['args']['path'];
type Pair = readonly [key: string, value: string];

/** Adds or edits one saved path. A whole link can be pasted into it. */
export function PathForm({
  editing,
  site,
  base,
  users,
  UserPick,
  transport,
  onSave,
  onBack,
}: {
  editing?: SavedPath;
  site: string;
  /** The address chosen in the list. */
  base: string;
  users: Result['users'];
  /** The dialog has none: it is not told about test users. */
  UserPick?: SiteTools['UserPick'];
  transport: PaletteTransport;
  /** Answers what is wrong, or '' when it was saved. */
  onSave: (path: PathInput) => Promise<string>;
  onBack: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [typed, setTyped] = useState(editing ? (editing.origin ?? '') + editing.path : '');
  const [tags, setTags] = useState(editing?.tags.join(', ') ?? '');
  const [pairs, setPairs] = useState<Pair[]>([...Object.entries(editing?.params ?? {}), ['', '']]);
  const [user, setUser] = useState(editing?.profileId ?? '');
  const [everywhere, setEverywhere] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const options = useTagOptions(transport);
  const title = editing ? 'Edit path' : 'Add path';

  const read = readPath(typed || '/', editing?.origin ?? base);
  const elsewhere = read !== undefined && read.origin !== base;
  const filled = pairs.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v] as const);
  const twice = filled.find(([k], i) => filled.findIndex(([x]) => x === k) !== i)?.[0];
  const origin = elsewhere && !everywhere ? read.origin : undefined;
  const params = { ...read?.params, ...Object.fromEntries(filled) };
  const setPair = (at: number, pair: Pair) => setPairs(pairs.map((p, i) => (i === at ? pair : p)));

  const save = async () => {
    if (!read) return setProblem('That path does not look right. Try /dashboard.');
    if (twice) return setProblem(`“${twice}” is there twice. Put repeated options in the path.`);
    setBusy(true);
    const names = tags.split(',').map((t) => t.trim().replace(/^#/, ''));
    const wrong = await onSave({
      ...(editing ? { id: editing.id } : {}),
      site,
      name: name.trim(),
      path: read.path,
      ...(origin ? { origin } : {}),
      params,
      tags: [...new Set(names.filter(Boolean))],
      ...(UserPick ? { profileId: user || null } : {}),
    });
    setProblem(wrong);
    setBusy(false);
  };

  return (
    <Screen title={title} onBack={onBack}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Name
          <input
            className="text"
            data-part="input"
            value={name}
            maxLength={MAX_NAME}
            placeholder="Dashboard"
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Path
          <input
            className="text"
            data-part="input"
            value={typed}
            placeholder="/dashboard, or paste a whole link"
            required
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        {elsewhere ? (
          <label className="tick start">
            <span>Use it on every address of this site, not only {new URL(read.origin).host}</span>
            <input
              type="checkbox"
              className="cb"
              checked={everywhere}
              onChange={(e) => setEverywhere(e.target.checked)}
            />
          </label>
        ) : null}
        <fieldset className="plain">
          <legend>Link options (the part after “?”)</legend>
          {pairs.map(([key, value], i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place in the list
            <div className="line" key={i}>
              <input
                className="text short"
                data-part="input"
                aria-label={`Option ${i + 1}`}
                placeholder="view"
                value={key}
                maxLength={100}
                onChange={(e) => setPair(i, [e.target.value, value])}
              />
              <input
                className="text short"
                data-part="input"
                aria-label={`Value ${i + 1}`}
                placeholder="list"
                value={value}
                maxLength={1000}
                onChange={(e) => setPair(i, [key, e.target.value])}
              />
              <LinkButton
                aria-label={`Remove option ${i + 1}`}
                onClick={() => setPairs(pairs.filter((_, at) => at !== i))}
              >
                Remove
              </LinkButton>
            </div>
          ))}
          <LinkButton onClick={() => setPairs([...pairs, ['', '']])}>Add option</LinkButton>
        </fieldset>
        <div>
          <span>Tags, separated by commas</span>
          <TagSuggest
            kind="list"
            value={tags}
            onChange={setTags}
            tags={options}
            ariaLabel="Tags, separated by commas"
            placeholder="dev, local"
          />
        </div>
        {UserPick ? <UserPick users={users} value={user} onChange={setUser} /> : null}
        {read ? (
          <p className="soft small">
            Opens <code dir="ltr">{linkOf({ path: read.path, params, origin }, base)}</code>
          </p>
        ) : null}
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="line">
          <Button variant="go" type="submit" disabled={busy}>
            {editing ? 'Save changes' : 'Add path'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
