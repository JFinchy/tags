# UI-6: Accessibility of the finished screens (`tags-9oao`)

Branch: `fix/ui6-a11y`
Files changed: `apps/tagged/src/ui/next/{use-kept-focus.ts,Screen.tsx,FullPageGate.tsx,ShortcutsScreen.tsx,next.tsx}`, `parts/`, `frame.css`, `screen.css`; checks in `tests/parity/accessibility.spec.ts`

Tests check names, focus, contrast and narrow windows. Only a person can hear whether VoiceOver makes sense. Covers History, Settings, Site, Ask and News; not Tabs, Tags or Workspaces.

Turn the new interface on (`ui.next`), open the full page, then turn VoiceOver on with **Cmd+F5**. Move with **Tab** and **Ctrl+Option+Right arrow**; press with **Ctrl+Option+Space**.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Settings: All settings**. With VoiceOver off, the screens should look the same.

## Checks
- [ ] Open **Settings**, then **Closing idle tabs**: you hear each screen's title when it opens.
- [ ] There, press **Save and close** on a tab you can lose: the message is said once, and Tab goes on from the next row, not from the top.
- [ ] Press **Undo** in the message: you hear what came back, once.
- [ ] **Site**, **Rules**: delete a rule. Where the button asks again, you hear the changed words before you press it a second time.
- [ ] **Settings**, **AI** over a website: you hear the title of the "only in the full page" screen. **Esc** goes back to Settings.
- [ ] Press **Alt+H** for History: each **Undo** says what it undoes.
- [ ] VoiceOver off, press **Cmd+plus** to 200%, then make the window as narrow as it goes: every button can still be reached.
- [ ] Windows, if you have one: turn on a contrast theme. Checkboxes, fields and the chosen button are easy to tell apart.

## Pass criteria

You can do each step with your eyes closed, nothing is said twice, and you never have to start again from the top of the page.
