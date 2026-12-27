# Memory experiment (MEM-2)

Branch: `feat/ui-wave1-b`
Files changed: `docs/reset/experiments/memory/`

## What to verify

Whether Tagged can guess which tabs are heavy. The answer decides if four planned features are built. It needs a quiet computer for about an hour, so an agent cannot run it while others are working.

## Steps

1. Plug the computer in, restart it, and open only a terminal.
2. `cd` to the repository, on the branch above.
3. Run `node docs/reset/experiments/memory/run.mts`. If it says "Not started", do what it names.
4. Leave the computer alone for about an hour.

## Pass criteria

It ends with GO or NO GO, and `docs/reset/experiments/memory/results.md` exists. "Decides nothing" means it stopped early: the reason is beside it.
