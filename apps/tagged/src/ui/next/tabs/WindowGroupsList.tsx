import type { ReactNode } from 'react';
import type { TabListItem, TabListWindowInfo } from '../../../domain/tabs/list';

export interface WindowGroupsListProps {
  windows: readonly TabListWindowInfo[];
  items: readonly TabListItem[];
  dragId?: string;
  dropWinId?: number;
  onDropWinId: (id: number | undefined) => void;
  onMoveToWindow: (tabId: number, windowId: number) => void;
  renderRow: (item: TabListItem, index: number) => ReactNode;
}

/**
 * Full-page window-grouped tab list (`tags-257v`, `tags-fhry`). Lives in `page.tsx` so it never
 * ships inside the in-page dialog bundle.
 */
export function WindowGroupsList({
  windows,
  items,
  dragId,
  dropWinId,
  onDropWinId,
  onMoveToWindow,
  renderRow,
}: WindowGroupsListProps) {
  const indexById = new Map<string, number>();
  for (let i = 0; i < items.length; i += 1) indexById.set(items[i]!.id, i);
  const closed = items.filter((it) => !it.open);
  return (
    <>
      {windows.map((win, wi) => {
        const winItems = items.filter((it) => it.open && it.windowId === win.id);
        if (winItems.length === 0) return null;
        return (
          <section key={win.id}>
            <h3
              className={`win${dropWinId === win.id ? ' drop-over' : ''}`}
              data-part="group-head"
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                onDropWinId(win.id);
              }}
              onDragLeave={() => onDropWinId(dropWinId === win.id ? undefined : dropWinId)}
              onDrop={(e) => {
                if (!dragId) return;
                e.preventDefault();
                onDropWinId(undefined);
                const dragged = items.find((it) => it.id === dragId);
                if (dragged?.open && dragged.tabId !== undefined) {
                  onMoveToWindow(dragged.tabId, win.id);
                }
              }}
            >
              {win.focused ? 'This window' : `Window ${wi + 1}`}{' '}
              <span className="soft small">{winItems.length}</span>
            </h3>
            <ul>{winItems.map((it) => renderRow(it, indexById.get(it.id) ?? 0))}</ul>
          </section>
        );
      })}
      {closed.length > 0 ? (
        <section>
          <h3 className="win" data-part="group-head">
            Not open <span className="soft small">{closed.length}</span>
          </h3>
          <ul>{closed.map((it) => renderRow(it, indexById.get(it.id) ?? 0))}</ul>
        </section>
      ) : null}
    </>
  );
}
