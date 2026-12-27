// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  Checkbox,
  clampMenuPosition,
  EmptyState,
  Field,
  LinkButton,
  Menu,
  MessageBar,
  PageRow,
  Select,
  Switch,
  Tag,
  Tooltip,
  useKeyboardFocusRing,
} from './index';

afterEach(cleanup);

function FocusRingHarness() {
  const ref = useRef<HTMLDivElement>(null);
  useKeyboardFocusRing(ref);
  return (
    <div ref={ref} data-testid="box">
      <button type="button">A</button>
    </div>
  );
}

describe('UI-0 shared parts (tags-bknm)', () => {
  it('never imports Chrome APIs or extension transport inside src/ui/next/parts/', () => {
    const dir = import.meta.dirname;
    for (const name of readdirSync(dir)) {
      if (!/\.(tsx?|css)$/.test(name) || /\.test\./.test(name)) continue;
      const content = readFileSync(join(dir, name), 'utf8');
      expect(content, name).not.toMatch(/wxt\/browser|chrome-api|runtime-client|\bchrome\./);
    }
  });

  it('renders Tag in all three sizes with color class and plain-text escaping', () => {
    const evil = '<script>alert(1)</script> & work / Q4';
    const { container } = render(
      <div>
        <Tag name={evil} color="blue" size="sm" />
        <Tag name="auth" color="green" size="md" emoji="🔐" />
        <Tag name="urgent" color="red" size="lg" negated />
      </div>
    );
    const tags = container.querySelectorAll('[data-part="tag"]');
    expect(tags).toHaveLength(3);
    expect(tags[0]?.className).toContain('sm');
    expect(tags[0]?.className).toContain('c-blue');
    expect(tags[0]?.textContent).toBe(evil);
    expect(container.querySelector('script')).toBeNull();
    expect(tags[1]?.className).toContain('c-green');
    expect(tags[2]?.className).toContain('lg');
    expect(tags[2]?.className).toContain('not');
  });

  it('renders PageRow across layouts with long titles, RTL, emoji-only names, and every badge', () => {
    const onSelect = vi.fn();
    const longTitle = 'A'.repeat(240);
    render(
      <div>
        <PageRow
          item={{
            id: '1',
            title: longTitle,
            site: 'github.com',
            detail: 'github.com/acme/repo',
            note: 'Remember to review tests',
            tags: [{ name: 'work', color: 'blue' }],
            age: '2h ago',
            late: true,
            badges: {
              pinned: true,
              sound: true,
              sleeping: true,
              duplicate: true,
              reading: 'unread',
              saved: true,
              workspace: { name: 'Client', color: 'purple' },
            },
          }}
          layout="big"
          highlighted
          selected
          picking
          onSelect={onSelect}
        />
        <PageRow
          item={{ id: '2', title: 'مرحبا بالعالم', site: 'example.com', tags: [] }}
          layout="short"
        />
        <PageRow item={{ id: '3', title: '🔥🚀', site: 'emoji.test', tags: [] }} layout="grid" />
      </div>
    );
    expect(screen.getByText(longTitle).closest('[dir="auto"]')).toBeTruthy();
    expect(screen.getByText('مرحبا بالعالم').closest('[dir="auto"]')).toBeTruthy();
    expect(screen.getByText('🔥🚀')).toBeTruthy();
    for (const badge of ['Duplicate', 'Saved', 'To read', 'Client']) {
      expect(screen.getByText(badge)).toBeTruthy();
    }
    const row = screen.getByText(longTitle).closest('[data-part="row"]');
    expect(row?.getAttribute('data-on')).toBe('');
    expect(row?.getAttribute('data-selected')).toBe('true');
    expect(row?.tagName).toBe('LI');

    fireEvent.click(screen.getByLabelText(`Select ${longTitle}`));
    expect(onSelect).toHaveBeenCalledWith(false);
  });

  it('does not trigger row onOpen when pressing Enter on nested More button', () => {
    const onOpen = vi.fn();
    const onMore = vi.fn();
    render(
      <PageRow
        item={{ id: '9', title: 'Row', site: 'example.com', tags: [] }}
        onOpen={onOpen}
        onMore={onMore}
      />
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions for Row' }), {
      key: 'Enter',
    });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('supports Escape, ArrowDown/ArrowUp, and outside-click on Menu and document-level focus ring', () => {
    const onClose = vi.fn();
    render(
      <div>
        <Menu
          open
          items={[
            { id: 'a', label: 'First', onSelect: () => undefined },
            { id: 'b', label: 'Second', onSelect: () => undefined },
          ]}
          onClose={onClose}
        />
        <FocusRingHarness />
      </div>
    );
    const first = screen.getByRole('menuitem', { name: 'First' });
    const second = screen.getByRole('menuitem', { name: 'Second' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    const box = screen.getByTestId('box');
    fireEvent.pointerDown(document.body);
    expect(box.dataset.keys).toBeUndefined();
    fireEvent.keyDown(document.body, { key: 'Home' });
    expect(box.dataset.keys).toBe('1');
  });

  it('clamps floating menu positions inside viewport edges', () => {
    expect(
      clampMenuPosition(
        { left: 950, top: 740, width: 24, height: 24 },
        { width: 200, height: 120 },
        { width: 1000, height: 760 }
      )
    ).toEqual({ left: 792, top: 616 });
    expect(
      clampMenuPosition(
        { left: -10, top: -5, width: 20, height: 20 },
        { width: 200, height: 120 },
        { width: 800, height: 600 }
      )
    ).toEqual({ left: 8, top: 19 });
  });

  it('renders interactive controls, message bar with Undo, empty state, and keyboard-only focus ring', () => {
    const onUndo = vi.fn();
    const onSelect = vi.fn();
    const onSwitch = vi.fn();
    const onCheck = vi.fn();
    render(
      <div>
        <Button variant="go">Save</Button>
        <LinkButton danger>Delete</LinkButton>
        <Switch checked={false} onChange={onSwitch} label="Dark mode" />
        <Checkbox checked={false} indeterminate onChange={onCheck} label="All" />
        <Select
          value="a"
          options={[{ value: 'a', label: 'Alpha' }]}
          onChange={() => undefined}
          ariaLabel="Sort"
        />
        <Field value="" onChange={() => undefined} ariaLabel="Search" withSearchIcon />
        <Tooltip tip="Helpful tip">
          <span>Hover me</span>
        </Tooltip>
        <Menu
          open
          items={[{ id: 'm1', label: 'Pin tab', shortcut: '⌥P', onSelect }]}
          onClose={() => undefined}
        />
        <MessageBar message="Tagged #work" onUndo={onUndo} />
        <EmptyState message="Nothing here" />
        <FocusRingHarness />
      </div>
    );

    fireEvent.click(screen.getByRole('switch', { name: 'Dark mode' }));
    expect(onSwitch).toHaveBeenCalledWith(true);
    const cb = screen.getByRole('checkbox', { name: 'All' }) as HTMLInputElement;
    expect(cb.indeterminate).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: /Pin tab/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Nothing here')).toBeTruthy();

    const box = screen.getByTestId('box');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.dataset.keys).toBe('1');
    fireEvent.pointerDown(box);
    expect(box.dataset.keys).toBeUndefined();
  });
});
