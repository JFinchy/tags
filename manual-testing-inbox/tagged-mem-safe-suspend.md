# Suspending never costs a call or typed text (MEM-1)

Branch: `feat/mem-safe-suspend`
Files changed: `apps/tagged/src/domain/suspend/`, `domain/performance/`, `domain/shelf/`, `domain/groups/collapsed.ts`; see `git log` on the branch.

## What to verify

Automatic suspending now leaves tabs that may be in a call, sharing the screen or holding a draft.
A headless browser cannot join a real call, so a person has to.

## Steps

1. `pnpm --filter @tag-manager/tagged build`, then load `apps/tagged/.output/chrome-mv3` unpacked.
2. Settings, Performance & low power: "Suspend background tabs idle for" 5 minutes, Low power mode "Always on".
3. Silent call: join a Google Meet (or Zoom or Teams in the browser) with microphone and camera off and nobody speaking. Switch to another tab.
4. Silent screen share: in a second call, share your screen with no sound. Switch to another tab.
5. Draft: type, without sending, into a form in a chat app on the list (Slack, Discord, WhatsApp Web). Switch away.
6. Keep one ordinary article open in the background as a control.
7. Wait 20 minutes. Run `>low power` or wait for the next check.
8. Also try the draft on a site that is NOT listed (a plain contact form) to see the limit for yourself.

## Pass criteria

- The calls are still connected, still sharing, and you can still hear others (the tab is not muted).
- The draft in the chat app is still there.
- The control article is suspended.
- Performance view says how many tabs were left loaded and why.
- With the call still on, run `>suspend other tabs`: the call tab stays and the message says why.
- Chat and mail sites are held only for 2 hours after you leave them; after that they may be suspended.
- A page whose title keeps changing (a news ticker) is also freed once unused for 2 hours.
- Step 8 may lose the draft: that is the stated limit, not a failure.
