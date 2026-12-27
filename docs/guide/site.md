# Site: rules, pages, paths and test users

The **Site** tab has everything about one website. It opens on the website in front of you; pick another from the list at the top.

## Rules

Each rule is a sentence: which tags to add when you save a page, what to do when a page is already open, when to close a tab you stopped using, whether to keep it in memory, where new pages open, and its home page. **More for this rule** has how alike two pages must be, opening links beside the page, work tags, a name and a note.

- Choose **all of** the site or **only** the first part of the address you are on. For anything else, type the address under **All your rules**: `*.example.com` (all its subdomains), `site.com/docs` (that part and below).
- Changes save as you make them, and **Undo** takes back the last one. Under each line is where it comes from.
- When two rules disagree, the more exact address wins, line by line. A more exact rule can also switch off what a wider one does: choose one of the lines that start with **Always**.
- `*.*` is built in. It adds your work tags; it can be changed but not deleted.

**Private** makes Tagged ignore a site. Pages saved before are hidden, not deleted. Private sites are named in the full page and the toolbar popup, never over a website.

**Clear this site’s data** removes the files and values the exact address has stored. It asks twice and cannot be undone. Cookies stay, because Chrome would clear them for the whole domain. Full page only.

## Pages

What is open or saved from that exact address. A rule for `example.com` also covers `docs.example.com`, but this list does not mix them.

## Paths

For sites you build. Keep the pages you open often, each with its link options (the part after `?`), tags, and a test user.

- **Add path** takes `/dashboard` or a whole pasted link; the link is taken apart for you. An option that is there more than once stays in the path, so none is lost.
- Add the site’s other addresses, such as `localhost:4000` or `staging.site.com`, and choose which one to use. Every path opens there, except one you kept on a single address.
- **Open** opens up to 20 at once, adds their tags, and switches to their test user when Tagged has access to that address. The page is then loaded again so it sees the values.
- **Compare side by side** opens the page in front, or the one path you selected, on the chosen address and the next one: in split view where Chrome has it, else in two windows.
- **Link options to turn on and off** adds one such as `?debug=1` to the page in front.

Over a website you can use, add and edit paths. Changing addresses and link options, and test users, are in the full page and the toolbar popup.

## Test users

A test user is a set of stored values, such as a sign-in, for a site you build. It holds `localStorage` values, cookies, or both.

- **New test user**: give it a name, where it works (`localhost:3000`, or `localhost:3000/admin` for that part only) and its values. Chrome asks for access to that one address when you save.
- **Save what is stored now as one** reads an open page of the site and fills the form for you. Full page only.
- **Use now** writes the values into the page you were last on there, and loads it again so the site sees them.
- **Apply by itself** does that whenever a matching page opens. It is off until you tick it, needs the exact address and port, and never runs on private sites or in private windows. If two match, the more exact address wins. The page is loaded a second time only the first time in each tab.
- **Show values** reads them on your click and puts them away when you leave the page. While you edit, a blank value keeps the saved one.
- Deleting has an Undo.

A test user adds to what is stored and never clears the rest. If a site refuses a value, **Use now** says which; one that applies by itself says nothing. It holds up to 32 `localStorage` values of 16 KB and 50 cookies of 4 KB. Its values are not in backups. For Undo, History on this computer keeps them for 7 days after a change.

## Limits

- A rule cannot be made for a part with `@` or `*` in it.
- Only the newest 500 saved pages are looked through.
