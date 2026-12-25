# Tagged UI-0: the new interface in the test loop

Branch: `feat/ui0-loop`
Files changed: `apps/tagged/src/testing/parity-host.ts`, `apps/tagged/entrypoints/parity/`, `apps/tagged/wxt.config.ts`, `tests/parity/extension-driver.ts`, `tests/parity/extension-loop.spec.ts`

## What to verify

A test-only parity host page (`parity.html`, excluded from production builds) mounts the new
interface over a fake Chrome API, fresh IndexedDB, fixed clock, sample data, and the real message
router. `createExtensionDriver()` drives it across `dialog` (720), `page` (1440), and `narrow`
(480) in dark and light themes.

## Steps

1. Run `pnpm --filter @tag-manager/tagged build` (production) and confirm `parity.html` is absent.
2. Run `pnpm --filter @tag-manager/tagged build:e2e && pnpm test:parity`.
3. Confirm `extension-loop.spec.ts` passes and detects the planted 2px/copy mistake.

## Pass criteria

- Production build contains no `parity.html`.
- All parity tests pass on both dark and light across all three widths.
