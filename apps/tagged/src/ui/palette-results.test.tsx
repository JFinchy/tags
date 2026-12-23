// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { Command } from 'cmdk';
import { describe, expect, it, vi } from 'vitest';
import type { RankedResult } from '../domain/palette';
import { Favicon, ResultRow } from './palette-results';

const tabWithIcon = (favIconUrl?: string): RankedResult => ({
  kind: 'tab',
  key: 'tab:1',
  tab: {
    id: 1,
    windowId: 1,
    index: 0,
    url: 'https://example.com/1',
    title: 'Favicon Row',
    pinned: false,
    suspended: false,
    favIconUrl,
  },
  archived: false,
  tagNames: [],
});

describe('palette-results components', () => {
  it('resets Favicon error state in place when favIconUrl changes on the same mounted instance (kills M41)', () => {
    const { container, rerender } = render(
      <Favicon result={tabWithIcon('https://example.com/bad.ico')} />
    );
    const img1 = container.querySelector('img.tagged-favicon') as HTMLImageElement;
    expect(img1.getAttribute('src')).toBe('https://example.com/bad.ico');

    fireEvent.error(img1);
    expect(container.querySelector('.tagged-favicon-fallback')).toBeTruthy();
    expect(container.querySelector('img.tagged-favicon')).toBeNull();

    rerender(<Favicon result={tabWithIcon('https://example.com/good.ico')} />);
    const img2 = container.querySelector('img.tagged-favicon') as HTMLImageElement;
    expect(img2).toBeTruthy();
    expect(img2.getAttribute('src')).toBe('https://example.com/good.ico');
    expect(container.querySelector('.tagged-favicon-fallback')).toBeNull();
  });

  it('does not let cmdk swallow Enter or Space on a focused row action button', () => {
    const onActions = vi.fn();
    render(
      <Command shouldFilter={false} vimBindings={false} label="Row test">
        <ResultRow
          result={tabWithIcon()}
          active
          picked={false}
          tagColors={{}}
          onActivate={vi.fn()}
          onOpen={vi.fn()}
          onToggle={vi.fn()}
          onActions={onActions}
        />
      </Command>
    );
    const btn = screen.getByRole('button', { name: 'Actions for Favicon Row' });
    btn.focus();
    for (const key of ['Enter', ' ']) {
      const evt = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      btn.dispatchEvent(evt);
      expect(evt.defaultPrevented, `${key} on row action button must not be prevented`).toBe(false);
    }
  });

  it('says where checks are when the chip has none to show', () => {
    const base = tabWithIcon() as Extract<RankedResult, { kind: 'tab' }>;
    const live = {
      text: 'open',
      tone: 'good' as const,
      stale: false,
      checksOnGithub: true as const,
    };
    const { container } = render(
      <Command shouldFilter={false} label="Row test">
        <ResultRow
          result={{ ...base, work: { provider: 'github', kind: 'pr', label: 'PR #1', live } }}
          active
          picked={false}
          tagColors={{}}
          onActivate={vi.fn()}
          onOpen={vi.fn()}
          onToggle={vi.fn()}
          onActions={vi.fn()}
        />
      </Command>
    );
    expect(container.querySelector('.tagged-result-meta')?.textContent).toContain(
      'Checks: open on GitHub'
    );
  });
});
