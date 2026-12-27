import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTION_TABLE,
  commandListActions,
  formatActionKey,
  keySignature,
  MANIFEST_COMMANDS,
  matchActionKey,
  rowMenuActions,
  STATIC_COMMAND_IDS,
  selectionMenuActions,
  shortcutListActions,
} from './catalog';

describe('unified ACTION_TABLE (tags-yr4x)', () => {
  it('covers every static command id and every manifest command with no second table', () => {
    const ids = new Set(ACTION_TABLE.map((a) => a.id));
    for (const id of STATIC_COMMAND_IDS) {
      expect(ids.has(id), `missing static command ${id}`).toBe(true);
    }
    const manifestInTable = new Set(
      ACTION_TABLE.flatMap((a) => (a.manifestCommand ? [a.manifestCommand] : []))
    );
    for (const cmd of MANIFEST_COMMANDS) {
      expect(manifestInTable.has(cmd), `missing manifest command ${cmd}`).toBe(true);
    }
    // Verify against wxt.config.ts directly so a new manifest command cannot be forgotten.
    const wxtConfig = readFileSync(join(__dirname, '../../../wxt.config.ts'), 'utf8');
    const commandsBlock = /commands:\s*\{([\s\S]*?)\n\s*\},/.exec(wxtConfig)?.[1] ?? '';
    const keys = [...commandsBlock.matchAll(/'([a-z-]+)':\s*\{/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(MANIFEST_COMMANDS.length);
    for (const key of keys) {
      expect(manifestInTable.has(key as never), `wxt.config.ts command ${key} missing`).toBe(true);
    }
  });

  it('never puts two actions on the same key', () => {
    const seen = new Map<string, string>();
    for (const action of ACTION_TABLE) {
      for (const b of [action.key, ...(action.legacyKeys ?? [])]) {
        if (!b) continue;
        const sig = keySignature(b);
        expect(seen.get(sig), `duplicate key ${sig} for ${action.id}`).toBeUndefined();
        seen.set(sig, action.id);
      }
    }
  });

  it('returns actions per surface from one table', () => {
    expect(rowMenuActions().some((a) => a.id === 'tag-tab')).toBe(true);
    expect(selectionMenuActions().some((a) => a.id === 'select-all')).toBe(true);
    expect(commandListActions().some((a) => a.id === 'suspend-others')).toBe(true);
    expect(commandListActions().some((a) => a.id === 'snapshot-now')).toBe(true);
    expect(commandListActions().some((a) => a.id === 'merge-windows')).toBe(true);
    expect(shortcutListActions().some((a) => a.id === 'open-palette')).toBe(true);
  });

  it('formats Mac Option and Windows/Linux Alt keys, and keeps legacy secondary keys', () => {
    const tag = ACTION_TABLE.find((a) => a.id === 'tag-tab')!;
    const suspend = ACTION_TABLE.find((a) => a.id === 'suspend-tab')!;
    expect(formatActionKey(tag.key!, 'mac')).toBe('⌥L');
    expect(formatActionKey(tag.key!, 'other')).toBe('Alt+L');
    expect(formatActionKey(tag.legacyKeys![0]!, 'mac')).toBe('⌘E');
    expect(formatActionKey(tag.legacyKeys![0]!, 'other')).toBe('Ctrl+E');
    expect(formatActionKey(suspend.key!, 'mac')).toBe('⌥F');
    expect(formatActionKey(suspend.key!, 'other')).toBe('Alt+F');
  });

  it('matches by physical event.code (Option+letter layouts) and respects open menus, fields, IME, and suggestions', () => {
    const optionL = { code: 'KeyL', altKey: true, shiftKey: false, metaKey: false, ctrlKey: false };
    expect(matchActionKey(optionL, { platform: 'mac' })?.id).toBe('tag-tab');
    expect(matchActionKey(optionL, { platform: 'mac', menuOpen: true })).toBeUndefined();
    expect(matchActionKey(optionL, { platform: 'mac', suggestionsOpen: true })).toBeUndefined();
    expect(matchActionKey(optionL, { platform: 'mac', fieldFocused: true })?.id).toBe('tag-tab');
    expect(matchActionKey({ ...optionL, isComposing: true }, { platform: 'mac' })).toBeUndefined();

    const optionF = { code: 'KeyF', altKey: true, shiftKey: false, metaKey: false, ctrlKey: false };
    expect(matchActionKey(optionF, { platform: 'mac' })?.id).toBe('suspend-tab');

    const bareSpace = {
      code: 'Space',
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    };
    expect(matchActionKey(bareSpace, { platform: 'mac' })?.id).toBe('peek');
    expect(matchActionKey(bareSpace, { platform: 'mac', fieldFocused: true })).toBeUndefined();

    const cmdE = { code: 'KeyE', altKey: false, shiftKey: false, metaKey: true, ctrlKey: false };
    expect(matchActionKey(cmdE, { platform: 'mac' })?.id).toBe('tag-tab');
    const cmdBack = {
      code: 'Backspace',
      altKey: false,
      shiftKey: false,
      metaKey: true,
      ctrlKey: false,
    };
    expect(matchActionKey(cmdBack, { platform: 'mac' })?.id).toBe('stash-tab');
    expect(matchActionKey(cmdBack, { platform: 'mac', fieldFocused: true })).toBeUndefined();
    expect(
      matchActionKey(cmdBack, { platform: 'mac', fieldFocused: true, hasSelection: true })?.id
    ).toBe('stash-tab');

    const cmdZ = { code: 'KeyZ', altKey: false, shiftKey: false, metaKey: true, ctrlKey: false };
    expect(matchActionKey(cmdZ, { platform: 'mac', fieldFocused: true })).toBeUndefined();
    expect(
      matchActionKey(cmdZ, { platform: 'mac', fieldFocused: true, fieldEmpty: true })?.id
    ).toBe('undo-last');
  });
});
