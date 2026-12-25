# Tagged UI-0: History log and undo

Branch: `feat/ui0-history`
Files changed: `docs/reset/2026-12-history-design.md`, `apps/tagged/src/domain/history/{types,store,tags-adapter}.ts`, `apps/tagged/src/domain/history/history.test.ts`, `apps/tagged/src/background/{access,messages}.ts`

## What to verify

Persistent 7-day History log (`db.history`) with write-ahead entries, partial-failure idempotent
retry, place-permission checks, lock serialization across concurrent windows, and the first
adapter (`tags.change`). No dedicated History screen yet (that is `tags-v9tj`).

## Steps

1. Run `pnpm vitest run apps/tagged/src/domain/history/history.test.ts` and
   `apps/tagged/src/background/access.test.ts`.
2. Verify `history.list`, `history.undo`, and `history.redo` enforce `ACCESS` (available in
   `dialog`/`popup`/`page` when `ui.next` is on, and `page` only when off).
3. Verify private pages are never logged, `purgePrivateHistory` drops entries when a site turns
   private, and Reset clears `db.history`.

## Pass criteria

- Tag changes can be undone and redone one by one across a simulated restart, preserving later
  changes and reporting deleted tags as skipped.
