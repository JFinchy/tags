import type { ChromeApi } from '../../platform/chrome-api';

/**
 * Which tab-group changes were Tagged's own (the pattern of the duplicate engine's open markers):
 * every `tabs.group`, `ungroup` and `move` made through the wrapped port marks its tabs BEFORE the
 * call, so the `tabs.onUpdated` it causes is not read as the person's correction.
 */
export const OWN_MOVE_MS = 10_000;

export function createMoveMarkers({ now }: { now: () => number }) {
  const marked = new Map<number, number>();
  const mark = (ids: number | number[]) => {
    for (const id of [ids].flat()) marked.set(id, now() + OWN_MOVE_MS);
  };
  return {
    isOwn: (tabId: number): boolean => (marked.get(tabId) ?? 0) > now(),
    wrap(inner: ChromeApi): ChromeApi {
      return {
        ...inner,
        windows: {
          ...inner.windows,
          create: (props) => {
            if (props?.tabId !== undefined) mark(props.tabId);
            return inner.windows.create(props);
          },
        },
        tabs: {
          ...inner.tabs,
          group: (options) => {
            mark(options.tabIds);
            return inner.tabs.group(options);
          },
          ungroup: (ids) => {
            mark(ids);
            return inner.tabs.ungroup(ids);
          },
          move: (id, props) => {
            mark(id);
            return inner.tabs.move(id, props);
          },
        },
      };
    },
  };
}
