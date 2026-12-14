# Tagged monorepo

pnpm + Turborepo. The spec for the current rebuild is
`docs/reset/2026-12-reset-proposal.md` (milestones in §7.3, testing in §7.8,
data-safety rules in §7.16). `docs/reset/mockups/` is the UI reference.

- `apps/no-twins`: shipped duplicate-tab extension (WXT). Gated in CI.
- `packages/core`, `packages/ui`: shared code. Gated in CI.
- `apps/extension`, `apps/web`: legacy v0 prototypes (tag `legacy-v0`), not gated.

## Commands

Use Node 24 (`.nvmrc`; `mise` provides it; `/usr/local/bin/node` is too old).

- `pnpm turbo run type-check lint test build --filter=@tag-manager/core --filter=@tag-manager/ui --filter=@tag-manager/no-twins`
  is what CI runs.
- `pnpm lint:root` lints `tests/` and the configs.
- `pnpm e2e:install` once, then `pnpm test:e2e` (headless; `HEADED=1` to watch,
  `PW_TRACE=1` for traces).

Biome 2 config is the root `biome.json`, which extends
`packages/config/src/biome.json`. Run Biome through `node_modules/.bin/biome`.

## Manual testing inbox

When a branch is implementation-complete but not yet exercised by a human, add
a detail file to `manual-testing-inbox/` and a line to
`manual-testing-inbox/PRIORITIES.md` in the same commit. See
`manual-testing-inbox/README.md`.

## Rules

- Never read `.env` files; `.env.example` is fine.
- Don't change `pnpm-lock.yaml` without saying so in the PR.
