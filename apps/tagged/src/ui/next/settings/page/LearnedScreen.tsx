import { type FormEvent, useState } from 'react';
import type { LearnedRow } from '../../../../domain/context/learned';
import { Button, LinkButton, pressOnce, TagSuggest } from '../../parts';
import { Line, SaidBar, Screen, Waiting } from '../../Screen';
import { useTagOptions } from '../../tag-source';
import { useLoad, useRun } from '../../use-rpc';
import type { ScreenProps } from '../kit';

/** What accepting a habit does, in one line. */
export function habitText(r: LearnedRow): string {
  if (r.kind === 'group') return `Pages from ${r.host} go in the group “${r.value}”`;
  return r.replacement
    ? `Pages from ${r.host} get #${r.replacement}, not #${r.value}`
    : `Pages from ${r.host} no longer get #${r.value}`;
}

/** Habits Tagged noticed: accept, change or forget each one (`tags-5vwx`). */
export function LearnedScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const { value, failed, load } = useLoad(transport, 'learned.list', ['settings', 'groups']);
  const tags = useTagOptions(transport);
  const [editing, setEditing] = useState<LearnedRow>();
  const [text, setText] = useState('');

  const act = (work: () => Promise<boolean>, done: string) =>
    void state.run(async () => {
      try {
        return (await work()) ? done : 'That habit has changed. Here is the list as it is now.';
      } finally {
        setEditing(undefined);
        await load();
      }
    });
  const edit = (r: LearnedRow) => {
    setEditing(r);
    setText((r.kind === 'group' ? r.value : r.replacement) ?? '');
  };
  const save = (e: FormEvent, r: LearnedRow) => {
    e.preventDefault();
    const typed = text.trim().replace(/,$/, '');
    if (r.kind === 'group' && !typed) return;
    act(async () => {
      // Changing one that waits for a yes is a yes.
      if (r.status !== 'accepted') {
        const { done } = await transport.send('learned.answer', { id: r.id, yes: true });
        if (!done) return false;
      }
      const change =
        r.kind === 'group'
          ? { value: typed }
          : { value: r.value, ...(typed ? { replacement: typed } : {}) };
      return (await transport.send('learned.edit', { id: r.id, ...change })).done;
    }, 'Changed.');
  };
  const rules = value?.rules ?? [];

  return (
    <Screen title="What Tagged has learned" onBack={onBack}>
      <p className="soft">
        Tagged notices habits on this computer. Nothing here happens until you accept it.
      </p>
      {!value ? <Waiting failed={failed} load={load} /> : null}
      {value && rules.length === 0 ? <p>Nothing right now.</p> : null}
      {rules.map((r) => {
        const what = habitText(r);
        if (editing?.id === r.id) {
          return (
            <form key={r.id} className="sort" onSubmit={(e) => save(e, r)}>
              <span className="what">
                <b>
                  {r.kind === 'group'
                    ? `Pages from ${r.host} go in the group`
                    : `Instead of #${r.value}, pages from ${r.host} get`}
                </b>
              </span>
              {r.kind === 'group' ? (
                <input
                  className="text short"
                  aria-label={`Group for ${r.host}`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              ) : (
                <span className="short">
                  <TagSuggest
                    kind="draft"
                    ariaLabel={`Tag for ${r.host}`}
                    placeholder="No tag"
                    tags={tags}
                    used={[r.value]}
                    value={text}
                    onChange={setText}
                    onTake={setText}
                  />
                </span>
              )}
              <Button type="submit" disabled={state.busy}>
                Save
              </Button>
              <LinkButton onClick={() => setEditing(undefined)}>Cancel</LinkButton>
            </form>
          );
        }
        return (
          <Line
            key={r.id}
            site={r.host}
            title={what}
            detail={r.status === 'accepted' ? 'Happens by itself' : `You did this ${r.count} times`}
          >
            {r.status === 'accepted' ? null : (
              <Button
                disabled={state.busy}
                aria-label={`Always do this: ${what}`}
                onClick={() =>
                  act(
                    async () =>
                      (await transport.send('learned.answer', { id: r.id, yes: true })).done,
                    'Tagged will do this from now on.'
                  )
                }
              >
                Always do this
              </Button>
            )}
            <LinkButton
              disabled={state.busy}
              aria-label={`Change: ${what}`}
              onClick={() => edit(r)}
            >
              Change
            </LinkButton>
            <LinkButton
              disabled={state.busy}
              aria-label={`Forget: ${what}`}
              {...pressOnce(() =>
                act(
                  async () => (await transport.send('learned.delete', { id: r.id })).done,
                  'Forgotten.'
                )
              )}
            >
              Forget
            </LinkButton>
          </Line>
        );
      })}
      <SaidBar state={state} />
    </Screen>
  );
}
