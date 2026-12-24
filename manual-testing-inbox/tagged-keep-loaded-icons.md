# Keep loaded sites are skipped by group suspends; site icons in Reading

Branch: `feat/tagged-keep-loaded-icons`
Files changed: see `git log` on the branch

## What to verify

"Suspend other tabs in window" and the command box's suspend leave tabs on a Keep loaded site
loaded and say so. A tab you pick yourself is still suspended. Real Chrome memory behaviour and
your own sites need a person.

## Steps

1. In Tagged, open Sites, add a rule for a site you use (for example your music site) with
   Memory "Keep loaded".
2. Open that site and two or three other sites in one window.
3. Open the palette, type `>` and choose "Suspend other tabs in window".
4. Reload nothing. Open the palette, type `suspend tabs from <that site>` and choose "Do this".
5. Type `suspend everything in this window`, choose "Do this", read the list, then "Do it".
6. In the palette, pick the kept tab itself and choose Suspend.

## Pass criteria

- Step 3: the kept tab stays loaded; the message counts it as "kept loaded by a Sites rule".
- Step 4: nothing is suspended and the box says why.
- Step 5: the kept tab is listed under "Kept", the summary counts it, and it stays loaded.
- Step 6: it is suspended.

## Site icons in Reading

Reading shows Chrome's cached icon (new `favicon` permission), and the letter when Chrome has none.
Real sites' icons, and how they look, need a person.

1. Load the new build over your existing install. Note whether Chrome asks you to accept anything
   or disables the extension.
2. Add to Reading: a few sites you visit often (one with a dark mark, such as GitHub), and an
   address you have never opened (paste it with "Add links").
3. Look at Reading in Tiles and List, in the light and the dark theme.

Pass: no permission prompt; visited sites show their icon, sharp, and can be seen in both themes
(a white icon sits on a dark square); a never-opened article on a site whose front page you have
visited shows that site's icon; a never-visited site shows its letter, not a grey globe; nothing
jumps as icons arrive. After visiting a new site, its icon appears when Reading is reloaded.
