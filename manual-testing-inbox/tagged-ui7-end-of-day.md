# UI-7: End of day and the next morning (`tags-lf75`)

Branch: `feat/r2-day`
Files changed: `domain/day/`, `domain/settings/day-settings.ts`, `background/messages.day.ts`, `background/messages.news.ts`, `ui/next/day/`

## What to verify

It closes real tabs in real Chrome, and must give all of them back. Automated tests use a stand-in for Chrome: they cannot show a real restart, a real "Leave site?" question, or the clipboard over a real website.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Your day: End of day**, **Your day: The next morning** and **What to try: End of day**.

## Steps
- [ ] With a pinned tab, a tab playing music, a tab group and some other tabs, type `>end of day` over a website. The number to close and the sentence about what stays are right.
- [ ] Write a note and press **Wrap up**. The tabs close, the pinned and the playing one stay, and a Tagged page says what was done. Paste into a document: it is your day.
- [ ] Press **Undo**. All tabs are back, the group too.
- [ ] Wrap up again with half-written text in a form. Chrome asks; choose to stay. That tab is still open and its text is there.
- [ ] Wrap up, quit Chrome, and open Tagged the next morning. One line shows your note. Press **Bring back**: the tabs open, only one of them loads.
- [ ] Undo that from History: the line is back. Press **Start fresh**: nothing opens.
- [ ] Wrap up with many tabs and quit Chrome at once while they close. Start Chrome: every tab is either open or comes back by Undo in History, none twice.
- [ ] Set **Remind me** to a time that has passed. Open the dialog: one line, no notification. **Not now** puts it away for today.

## Pass criteria

You never lose a tab, and one Undo is always enough.
