import { useState } from 'react';
import type { TabListItem, TabListWindowInfo } from '../../../domain/tabs/list';
import { Icon } from '../icons';
import { Button, Menu, type MenuItem } from '../parts';

interface SelectionBarProps {
  selectedItems: readonly TabListItem[];
  unseenCount: number;
  windows: readonly TabListWindowInfo[];
  onShowSelected: () => void;
  onOpen: () => void;
  onTag: () => void;
  onGroup: () => void;
  onSaveAndClose: () => void;
  onReadToggle: () => void;
  onSnooze: () => void;
  onSleepToggle: () => void;
  onWorkspace: () => void;
  onCopyLinks: () => void;
  onCopyMarkdown: () => void;
  onMoveToWindow: (windowId: number | 'new') => void;
  onCloseWithoutSaving: () => void;
  onClear: () => void;
}

/**
 * Floating bulk action bar (`tags-mhr6`): Open, Tag, Group, Save and close, More menu, and Clear.
 * Bulk actions only operate on the visible selected items passed in `selectedItems`.
 */
export function SelectionBar({
  selectedItems,
  unseenCount,
  windows,
  onShowSelected,
  onOpen,
  onTag,
  onGroup,
  onSaveAndClose,
  onReadToggle,
  onSnooze,
  onSleepToggle,
  onWorkspace,
  onCopyLinks,
  onCopyMarkdown,
  onMoveToWindow,
  onCloseWithoutSaving,
  onClear,
}: SelectionBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<
    { left: number; top: number; width: number; height: number } | undefined
  >();
  const count = selectedItems.length;
  if (count === 0) return null;

  const allAsleep = selectedItems.every((t) => t.asleep || !t.open || t.active);
  const allUnread = selectedItems.every((t) => t.reading?.status === 'unread');
  const allDone = selectedItems.every((t) => t.reading?.status === 'finished');

  const menuItems: MenuItem[] = [
    {
      id: 'read',
      label: allUnread ? 'Mark as read' : allDone ? 'Take off To read' : 'Read later',
      shortcut: 'R',
      onSelect: onReadToggle,
    },
    { id: 'snooze', label: 'Snooze', shortcut: 'Z', onSelect: onSnooze },
    { id: 'sleep', label: allAsleep ? 'Wake' : 'Suspend', shortcut: 'F', onSelect: onSleepToggle },
    { id: 'workspace', label: 'Make a workspace', shortcut: 'W', onSelect: onWorkspace },
    { id: 'copy', label: 'Copy links', shortcut: 'C', onSelect: onCopyLinks },
    { id: 'markdown', label: 'Copy as Markdown', shortcut: 'M', onSelect: onCopyMarkdown },
    ...windows.map((w, i) => ({
      id: `move-${w.id}`,
      label: `Move to ${w.focused ? 'This window' : `Window ${i + 1}`}`,
      onSelect: () => onMoveToWindow(w.id),
    })),
    { id: 'move-new', label: 'Move to New window', onSelect: () => onMoveToWindow('new') },
  ];

  return (
    <>
      <div className="bulk" data-part="bulk" role="toolbar" aria-label="Actions for selected pages">
        <strong>
          {count}
          <span className="wide"> selected</span>
        </strong>
        {unseenCount > 0 ? (
          <button type="button" className="link" data-part="link" onClick={onShowSelected}>
            {unseenCount} not shown
          </button>
        ) : null}
        <Button variant="go" onClick={onOpen}>
          Open {count}{' '}
          <kbd className="kbd" data-part="kbd">
            ↵
          </kbd>
        </Button>
        <Button onClick={onTag}>
          Tag{' '}
          <kbd className="kbd" data-part="kbd">
            ⌥L
          </kbd>
        </Button>
        <Button onClick={onGroup}>
          Group{' '}
          <kbd className="kbd" data-part="kbd">
            ⌥G
          </kbd>
        </Button>
        <Button aria-label="Save and close" onClick={onSaveAndClose}>
          <span>
            Save<span className="wide"> and close</span>
          </span>{' '}
          <kbd className="kbd" data-part="kbd">
            ⌥S
          </kbd>
        </Button>
        {selectedItems.some((t) => t.open) ? (
          <Button className="shut" title="Close without saving" onClick={onCloseWithoutSaving}>
            Close{' '}
            <kbd className="kbd" data-part="kbd">
              ⌥X
            </kbd>
          </Button>
        ) : null}
        <Button
          data-more
          aria-expanded={menuOpen}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenuAnchor({ left: r.left, top: r.top, width: r.width, height: r.height });
            setMenuOpen((o) => !o);
          }}
        >
          More{' '}
          <kbd className="kbd" data-part="kbd">
            ⌘K
          </kbd>
        </Button>
        <button
          type="button"
          className="icon"
          data-part="icon-button"
          title="Clear (esc)"
          aria-label="Clear selection"
          onClick={onClear}
        >
          <Icon name="x" />
        </button>
      </div>
      <Menu
        open={menuOpen}
        anchorRect={menuAnchor}
        items={menuItems}
        onClose={() => setMenuOpen(false)}
      />
    </>
  );
}
