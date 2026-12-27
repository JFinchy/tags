# Tagged UI-0: History Adapters, Migration & Cross-Interface Undo

Branch: `feat/tagged-ui`
Ticket: `tags-2c32`
Prototype reference: **App map → History**

## Manual checks
- [ ] Perform actions from both the old and new interface (tag a page, stash a tab, delete a workspace, delete a non-private site rule) and confirm they appear in History and Undo cleanly.
- [ ] Close multiple tabs with a bulk close, wait or restart the browser, and confirm Undo still works via 7-day History.
- [ ] Mark a site private from the in-page dialog and confirm History in the in-page dialog never names the private site.
- [ ] Confirm pressing Undo in the old interface and then in the new interface (or vice versa) never duplicates tabs or corrupts state.
- [ ] Confirm `import.run`, `site.storage`, and `sites.private` History entries cannot be listed or undone from the in-page dialog.
