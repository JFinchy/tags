# Tagged M4-3a: local AI, Tidy my tabs, tag suggestions, summaries

Branch: `feat/tagged-m4-3a`
Files changed: see `git log` on the branch.

## What to verify

Automated tests use a fake model server and a pre-granted host permission. A person has to check
Chrome's real permission prompt, a real Ollama or LM Studio, and whether the suggestions are useful.

## Steps

1. `pnpm --filter @tag-manager/tagged build`, load `apps/tagged/.output/chrome-mv3` unpacked.
2. Settings > Local AI, choose Ollama. Copy the `OLLAMA_ORIGINS=...` value shown and restart Ollama with it.
3. Click Connect, accept Chrome's prompt, choose an installed model. Repeat with LM Studio (server on, port 1234).
4. Optional: `pnpm check:local-ai` (and `--url http://localhost:1234/v1`) to compare installed models.
5. Tag editor on a saved page: check "From similar pages" (Meaning search on) and "From your model".
   Nothing is added until clicked.
6. With Meaning search on, stash a page with its tab focused, open its tag editor, click "Summarise this page".
7. Tidy tab (or `>tidy my tabs`) with about 15 loose tabs, one pinned and one already grouped. Preview,
   rename a group, "Make tab groups", Undo. Preview again, "Stash and close", Undo.
8. Stop Ollama mid-suggestion, then in Settings revoke Tagged's localhost access (or turn off
   "index every page" after granting all sites) and reopen the card.

9. With Ollama signed in, pull a cloud model (`ollama pull gpt-oss:120b-cloud`) and reopen Settings.
10. With a cold, large model, use "Summarise this page" and wait more than 30 seconds.
11. Stash with Tidy, rename one of the new bookmarks, then Undo.
12. With Ollama, choose a thinking model (`qwen3.5:4b`) and use "From your model" and "Summarise this
    page". Both must answer; no reasoning text appears anywhere. Repeat in LM Studio if you have one.

## Pass criteria

- Connect lists the installed models; no 403 once `OLLAMA_ORIGINS` is set.
- Names and tags are sensible; pinned and grouped tabs never move; Undo brings everything back.
- A stopped server shows a short message; removed access shows "Reconnect".
- The cloud model is not offered, and the card says how many were hidden and why.
- The slow summary arrives. Every result says where it came from.
- Undo removes the other new bookmarks and tags, and keeps the renamed one, saying so.
