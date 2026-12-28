# Tabs

The **Tabs** view is the first screen of the new interface (`ui.next`). It lists your open tabs and saved pages together with filters, sorting, three layouts, search, Peek, To read, Snooze, Earlier sessions, bulk actions, drag-and-drop reordering, and the 1–9 tag rack.

## How to use it

- **Search:** Type words to filter by title, website, tags, group, or note. Prefix with `-word` to exclude, `#tag` to filter by tag, `is:` / `-is:` for states, `>` for commands, `@` for workspaces, and `!` for developer actions.
- **Create from search:** Typing a non-prefix word offers to create and add a `#tag`, create a tab group, or create a workspace.
- **Filters, sorting & layouts:** Switch filter pills (`All`, `To read`, `Untagged`, `Duplicates`, `Idle`, `Saved`, and `Snoozed` when active), five sort orders, and three layouts (`Compact`, `Detailed`, `Grid`). Dialog and full-page preferences are saved separately.
- **Peek:** Press `Space` (when the search box is empty) to peek at a page's note, summary/description, tags, and related pages.
- **To read:** Groups unread pages into *Read next*, *Under 5 minutes*, *5 to 15 minutes*, *Longer*, *Unknown length*, and *Still want these?* (unread over 30 days). Use *Add links* to paste multiple URLs.
- **Selection & bulk actions:** Click selects, `Enter` or double-click opens, `Shift`-click extends, and `⌥A` selects all visible. The floating bar offers Open, Tag, Group, Save and close, and *More* (`⌘K`).
- **Tag rack:** Press `⌥1`–`⌥9` or click a tag button to toggle it on the highlighted or selected pages. Drag a row onto a tag button to apply it.
- **Snooze & Earlier sessions:** `⌥Z` opens the Snooze picker (`1`–`5` or custom future time). *Earlier sessions* restores snapshots per window or tab (asking above 50 tabs) and shows other-device tabs when allowed.
- **Full page:** Open as a full page (`⌥E`) for the two-column layout with *Show*, *Workspaces*, and *Tags* facets and window headings. Filters persist in the URL hash.

## Keys

| Key | Action |
| --- | --- |
| `↑` / `↓` | Move highlight |
| `Space` | Toggle Peek (when search is empty) |
| `Enter` | Open highlighted page or run command |
| `⌥↵` | Toggle selection and move down |
| `⌥1`–`⌥9` | Toggle tag slot |
| `⌥L` / `⌥G` / `⌥S` | Tag / Group / Save and close |
| `⌥R` / `⌥Z` / `⌥F` | Read later / Snooze / Suspend |
| `⌥N` / `⌥P` / `⌥B` | Rename or note / Pin / Open beside |
| `⌥Y` | [Why is this open](why-open.md) |
| `⌥O` / `⌥V` / `⌥A` | Next sort / Next layout / Select all |
| `⌥↑` / `⌥↓` | Reorder open tab in tab order |
| `⌘K` | More actions menu |
| `Esc` | Close menu, Peek, clear selection, or close dialog |

## Limits

- Private sites and private windows are never stored, peeked, or listed.
- Pinned and audible tabs are protected from bulk close.
- Closing more than 10 tabs without saving asks for confirmation first.
- Restoring more than 50 tabs from an earlier session asks for confirmation first.
- Peek is text-only; Chrome does not expose screenshots of background tabs.

**Tag the page you are on from anywhere:** give “Tag current tab” a key at `chrome://extensions/shortcuts`. It opens Tagged at **Add tags** for that page.
