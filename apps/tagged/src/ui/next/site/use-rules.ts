import { useLayoutEffect, useMemo } from 'react';
import type { PaletteTransport } from '../../runtime-client';
import { type Said, useLoad, useRun } from '../use-rpc';
import {
  bodyOf,
  isEmpty,
  type Listed,
  othersAt,
  type Patch,
  type Rule,
  ruleFor,
  type Target,
} from './rule';

/** A change that depends on what the rule says by then. */
type Change = Patch | ((rule: Rule | undefined) => Patch);

const NOT_SAVED = 'That could not be saved. Nothing was changed.';

/**
 * Your rules, and changes to them saved as they are made. Changes wait for each other: leaving a
 * text field by pressing a switch makes two at once, and each sends the whole rule.
 */
export function useRules(transport: PaletteTransport) {
  const listed = useLoad(transport, 'sites.list', ['sites']);
  const bar = useRun();
  const { value, set, load } = listed;
  const { setSaid } = bar;

  const store = useMemo(() => {
    let list: Listed | undefined;
    const ours = new WeakSet<Listed>();
    let waiting = 0;
    let queue: Promise<unknown> = Promise.resolve();

    const put = async (
      target: Target,
      wanted: Change,
      drop: boolean
    ): Promise<Said | undefined> => {
      if (!list) throw new Error('not read yet');
      const { rules } = list;
      const before = drop ? rules.find((r) => r.id === target.id) : ruleFor(rules, target);
      if (drop && !before) return undefined; // deleted already: what was said, and its Undo, stay
      const patch = typeof wanted === 'function' ? wanted(before) : wanted;
      const pattern = before?.pattern ?? target.key;
      const body = bodyOf(pattern, before, patch);
      const description =
        ('description' in patch ? patch.description : before?.description)?.trim() ?? '';
      const others = othersAt(rules, pattern, before);
      let after: Rule | undefined;
      let text = 'Saved.';
      if (drop || isEmpty(before, body, description)) {
        if (!before) return { text: '' };
        const { deleted } = await transport.send('sites.delete', { id: before.id });
        if (!deleted) throw new Error('kept');
        text = `Deleted the rule for ${pattern}.`;
      } else {
        const r = await transport.send('sites.save', {
          ...(before ? { id: before.id } : {}),
          rule: body,
          ...('description' in patch ? { description } : {}),
        });
        after = { ...r.rule, description };
        if (!r.synced) text = 'Saved on this device only: Chrome could not sync it.';
      }
      const at = before ? rules.indexOf(before) : rules.length;
      const next = {
        ...list,
        rules: [...rules.slice(0, at), ...(after ? [after] : []), ...rules.slice(at + 1)],
      };
      list = next;
      ours.add(next);
      set(next);
      // A deleted rule comes back whole; one with fields only a newer version knows, from History.
      const back = (
        after
          ? Object.fromEntries(Object.keys(patch).map((k) => [k, before?.[k as keyof Patch]]))
          : before
      ) as Patch;
      const undo = async () => {
        await queue;
        const at = { key: pattern, id: after?.id, not: others };
        if (after && !ruleFor(list?.rules ?? [], at)) {
          return 'That rule was deleted since, so there is nothing to undo.';
        }
        return (await enqueue(at, back)) || 'Undone.';
      };
      return { text, undo: !after && before?.extra ? undefined : undo };
    };

    /** Answers with what went wrong, or ''. */
    const enqueue = (target: Target, patch: Change, drop = false): Promise<string> => {
      waiting += 1;
      const done = queue
        .then(() => put(target, patch, drop))
        .then(
          (said) => {
            if (said) setSaid(said);
            return '';
          },
          () => {
            void load();
            setSaid({ text: NOT_SAVED });
            return NOT_SAVED;
          }
        );
      queue = done.then(() => {
        waiting -= 1;
      });
      return done;
    };
    return {
      /** What another window changed, unless a change here is still on its way. */
      seen(next: Listed | undefined) {
        // Our own come back late, when a newer change may already be in `list`.
        if (waiting === 0 && !(next && ours.has(next))) list = next;
      },
      /** Changes some fields; `undefined` clears one. */
      change: (target: Target, patch: Change) => void enqueue(target, patch),
      remove: (rule: Rule) => void enqueue({ key: rule.pattern, id: rule.id }, {}, true),
    };
  }, [transport, set, load, setSaid]);

  useLayoutEffect(() => store.seen(value), [store, value]);
  return { ...listed, bar, change: store.change, remove: store.remove };
}
