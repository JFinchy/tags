# Tagged UI-0: Worker Tab List, Visibility Filter & Live Signal

Branch: `feat/tagged-ui`
Ticket: `tags-qgz7`
Prototype reference: **App map → Tabs** (dialog & full page), **App map → Presenting**

## Manual checks
- [ ] Open the extension with `ui.next` enabled and compare the Tabs list order, counts, and open-first behavior against **App map → Tabs**.
- [ ] Add a private site rule while the list is open and confirm tabs/saved pages from that site vanish immediately after the live refresh signal.
- [ ] Confirm a tab in an incognito window never appears in `tabs.list`, `palette.query`, `reading.list`, `snooze.list`, or `history.list`.
- [ ] With many tabs open, trigger a burst of tab switches/updates and verify the worker emits coalesced `tagged:changed` signals (at most ~4/s) without sluggishness.
