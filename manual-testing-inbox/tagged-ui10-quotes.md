# UI-10: Save a quote (`tags-6hbg`)

Branch: `feat/r2-memory`
Files changed: `domain/quotes/`, `background/messages.quotes.ts`, `ui/next/quotes/`, `domain/tabs/list.ts`

## What to verify

The selection is read when you open Tagged with its key or button. No test can give that access, so only you can check it.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: Save a quote** and **Tabs: Pages with quotes**.

## Steps
- [ ] Select a sentence in an article and press `⌥T`: a line says **You selected “…”**. Press **Save this quote**.
- [ ] Do the same with the toolbar button.
- [ ] Search for two words of the sentence: the page is found and says **1 quote**. The **Quotes** filter shows it.
- [ ] Press space on it, then **Go to it**: the page is open at that sentence, marked by Chrome.
- [ ] Press **Remove** in Peek, then `⌘Z`: the quote is back.
- [ ] Select text in a password field, a search field and an unsent message, opening Tagged each time: no line.
- [ ] Open Tagged on a PDF and on `chrome://extensions` with text selected: no line, and nothing looks broken.
- [ ] Select a whole long article: the line says that only the start is kept, and saving works.
- [ ] Select text on a private site: no line.
- [ ] Start presenting with a quote saved: no quote in Peek, no **Quotes** filter, and search does not find its words.

## Pass criteria

Only what you selected on the page itself is offered, and it is found again by its words.
