# Tagged monorepo

pnpm + Turborepo. `docs/reset/mockups/2026-12-ui-v2.html` is the reference for how each screen of
Tagged looks and reads, and the shared tests compare against it. Notes such as "§7.16" and ids such
as `tags-1k0r` in comments point to planning documents and tickets that are not in this repository.

- `apps/no-twins`: shipped duplicate-tab extension (WXT). Gated in CI.
- `packages/core`, `packages/ui`: shared code. Gated in CI.
- `packages/url`: URL normalisation and rule matching, consumed as source (no build). Gated in CI.
- `apps/tagged`: the rebuild (WXT + React 19 + Tailwind 4 + DaisyUI 5). Gated in CI. Domain code in
  `src/domain/**` takes a `ChromeApi` (`src/platform/chrome-api.ts`) and never imports `browser`
  (Biome enforces it); tests use the in-memory fake, held to Chrome's behaviour by the contract suite.

The first extension and web app were removed in December 2026; they are in the history.
How a version is made: `RELEASING.md`.

## Commands

Use Node 24 (`.nvmrc`; `mise` provides it; `/usr/local/bin/node` is too old).

- `pnpm turbo run type-check lint test build --filter=@tag-manager/core --filter=@tag-manager/ui --filter=@tag-manager/no-twins --filter=@tag-manager/url --filter=@tag-manager/tagged`
  is what CI runs, followed by `pnpm turbo run test:manifest --filter=@tag-manager/tagged` (the built
  manifest's permission snapshot, plus the guard that the production output has no test hooks or
  `harness.html`; it builds the production and `--mode e2e` outputs first and reuses turbo's cache).
- `pnpm vitest run` at the root runs the unit tests of `packages/core`, `packages/url`, `apps/no-twins` and `apps/tagged`.
- `pnpm lint:root` lints `tests/` and the configs.
- `pnpm e2e:install` once, then `pnpm test:e2e` (No Twins and Tagged in one Playwright run;
  headless, `HEADED=1` to watch, `PW_TRACE=1` for traces; `E2E_NO_AUDIO=1` skips the one test that needs
  an audible tab, on hosts with no audio device). `pnpm test:e2e:no-twins` and
  `pnpm test:e2e:tagged` run one extension.
- Tagged e2e uses `wxt build --mode e2e` (`apps/tagged/.output/chrome-mv3-e2e`, `pnpm build:e2e`),
  which adds `harness.html` and the worker's test hooks (`window.__taggedTest`: `runCommand`,
  `seed`, `dump`, `setNow`, `replay`, `status`). Both are compiled out of the production build
  (`apps/tagged/tests/build-artefacts.test.ts` guards it; it runs in `test:manifest`). The shared
  fixture is `tests/support/extension-fixture.ts`; drive Tagged through the harness, not
  `worker.evaluate`. After `stopServiceWorker` or a profile relaunch Playwright's Worker handle is
  stale, so check the worker through `harness.status()` (`waitForWorker`).
- `apps/tagged/src/platform/chrome-api.contract.ts` runs against the fake in Vitest and against real
  Chrome in `tests/tagged-chrome-api-contract.spec.ts`. Change the fake when real Chrome disagrees.

Biome 2 config is the root `biome.json`, which extends
`packages/config/src/biome.json`. Run Biome through `node_modules/.bin/biome`.

## Pre-commit hook

`.githooks/pre-commit` (installed by `pnpm install` via `prepare`) refuses files over 10 MB, then,
only if staged `.ts/.tsx/.js/.json` files exist, runs Biome on
them and `turbo type-check` for each staged gated package (core, ui, url, no-twins, tagged), plus
`lint:root` when `tests/` or a root config is staged. Doc-only commits skip all of it. It adds the
mise shims to PATH when they exist (GUI git clients) and checks the working-tree files, so stage what
you tested. Bypass with `git commit --no-verify` only on purpose.

## Manual testing inbox

When a branch is implementation-complete but not yet exercised by a human, add
a detail file to `manual-testing-inbox/` and a line to
`manual-testing-inbox/PRIORITIES.md` in the same commit. See
`manual-testing-inbox/README.md`.

## Rules

- Never read `.env` files; `.env.example` is fine.
- Don't change `pnpm-lock.yaml` without saying so in the PR.
