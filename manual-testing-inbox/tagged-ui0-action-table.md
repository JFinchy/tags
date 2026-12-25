# Tagged UI-0: one action table for keys, menus and commands

Branch: `feat/ui0-actions`
Files changed: `apps/tagged/src/domain/commands/catalog.ts`, `apps/tagged/src/domain/commands/actions.test.ts`

## What to verify

`ACTION_TABLE` extends `commands/catalog.ts` as the single source for keyboard shortcuts, row menu,
selection menu, `>` command list, and shortcuts screen. Prototype reference: `Tabs: > commands`,
`What to try: Commands`, `No mouse needed`, and `One key to the first screen` in
`docs/reset/mockups/2026-12-ui-v2.html`.

## Steps

1. Confirm `ACTION_TABLE` covers every static command in `STATIC_COMMAND_IDS` and every manifest
   command in `wxt.config.ts`.
2. Confirm Mac Option (`⌥L`, `⌥S`, `⌥E`) and legacy secondary keys (`⌘E`, `⌘⌫`) match by physical
   `event.code`, and Windows/Linux formats them as `Alt+...` / `Ctrl+...`.
3. Confirm shortcuts are suppressed while a menu or suggestion list is open, and bare keys (`Space`)
   are suppressed while typing in a field.

## Pass criteria

- Automated checks in `apps/tagged/src/domain/commands/actions.test.ts` pass with zero duplicate
  keys and full command coverage.
