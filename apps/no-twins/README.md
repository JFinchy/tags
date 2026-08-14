# No Twins

Stops duplicate tabs before they clutter your browser. Prevent duplicates everywhere with per-site exceptions, or only watch specific sites, your choice. Match by full URL, by path, by query string, or any combination, globally or per site.

Chrome Web Store: https://chromewebstore.google.com/detail/no-twins-stop-duplicate-t/eoaeamkgdgnmfgfdkkmffhmpncfjidfo

## How duplicate resolution works

When a tab's URL matches one you already have open, No Twins closes one of them per the configured action (which tab survives, and whether focus follows). What actually happens depends on a couple of things beyond the basic action:

**Keeping a tab always consolidates its position, not just its focus.** When the action keeps the old tab (closing the new one), No Twins moves the old tab into the exact spot the new tab was just sitting in, whether that's the same window or a different one, so it ends up next to whatever else you just opened alongside it. Focus only follows into a different window when it doesn't have to leave the one you're in; crossing windows would be the disruptive jump this is meant to avoid, so that part stays silent. This matters most when you open several related links at once (three PR links from Slack, say) and one of them happens to already be open somewhere else: without this, resolving that one duplicate would either strand it far from the others in the same window, or yank your focus into a different window mid-batch and scatter the rest.

**Tab groups can't be repositioned, but duplicates still get resolved.** Moving a grouped tab, especially across windows, would silently pull it out of its group, so No Twins never does that. But the goal is still fewer tabs open overall, not more exceptions:
- If the tab you already had open is in a group, the new duplicate closes and you're switched to the existing grouped tab instead, wherever it is. Nothing about the group's position or membership changes. Any other tabs you opened alongside it stay put in their original window, easy to find at the end of your tab strip if you need them.
- If the new tab lands in a group and the existing duplicate isn't grouped, the new tab wins: the stray ungrouped duplicate closes, the grouped tab stays exactly where it is, no focus change.

## Development

```
pnpm dev:no-twins
```

Loads an unpacked build in Chrome via WXT, with a handful of tabs opened automatically for testing duplicate detection (see `webExt.startUrls` in `wxt.config.ts`).

## Build and package

```
pnpm --filter @tag-manager/no-twins build
pnpm --filter @tag-manager/no-twins zip
```

The zip lands in `.output/no-twins-<version>-chrome.zip`, ready to upload to the Chrome Web Store developer dashboard.
