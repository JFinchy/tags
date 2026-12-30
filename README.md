<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.webp">
    <img src="docs/images/hero-light.webp" width="100%" alt="Tagged. Close the tab. Keep the page. Find, tag, save and reopen everything you have open in Chrome.">
  </picture>
</h1>

<p align="center">
  <a href="#install">Install</a> &nbsp;&nbsp;
  <a href="docs/guide/README.md">Guide</a> &nbsp;&nbsp;
  <a href="#bring-your-own-local-ai">Local AI</a> &nbsp;&nbsp;
  <a href="#keys">Keys</a> &nbsp;&nbsp;
  <a href="#what-leaves-your-computer">Privacy</a> &nbsp;&nbsp;
  <a href="#no-twins">No Twins</a> &nbsp;&nbsp;
  <a href="#develop">Develop</a>
</p>

Tagged is a Chrome extension for people with too many tabs. Press <kbd>⌥</kbd> <kbd>T</kbd> on any page to see your open tabs, saved pages and bookmarks in one list. There is no account and no server.

It is in testing: you can install it from [Releases](../../releases), and it is not in the Chrome Web Store yet.

## Tag a page once

A tag stays with a page when you close it. A **workspace** is every page with certain tags, so one page can be in two workspaces, and new pages join by themselves.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.webp">
  <img src="docs/images/flow-light.webp" width="100%" alt="Seven pages, some open and some closed, flow through the tags auth, design, lisbon and recipes into three workspaces. Sign-in screens has two tags, so it is in both Login fix and Design. Custard tarts is tagged lisbon and recipes, so Lisbon in May, which leaves out recipes, does not get it.">
</picture>

Switch to a workspace and its tabs come into your window, while the rest are saved and closed. [More about workspaces](docs/guide/workspaces.md)

## Find it, open or closed

Type a word from the title, website, tag or note. Closed pages are in the same list as open ones. Add `-word` to leave something out, `#tag` for a tag, or `>` for a command.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.webp">
  <img src="docs/images/search-light.webp" width="100%" alt="Searching for lisbon shows three open tabs and two saved pages, each with its tags.">
</picture>

## Say what you want done

Write `close duplicates` or `suspend everything except github`. Tagged shows exactly which tabs it means, and nothing happens before you press **Do it**. [All the words it knows](docs/guide/own-words.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/ask-dark.webp">
  <img src="docs/images/ask-light.webp" width="100%" alt="Typing save the Lisbon tabs lists the three tabs that would be saved, each with a Leave out button, above a Do it button.">
</picture>

## Bring your own local AI

Connect [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai) or another app that runs models on your computer, and choose a model. Where Chrome has its own built-in model, Tagged can use that with no setup.

It suggests tags, names tab groups, sums up saved pages, and helps when Tagged doesn't understand what you typed. It never closes or changes anything by itself, private sites are never sent to it, and only addresses on your own computer work, so there is no cloud key to paste.

Everything also works without AI. [Set it up](docs/guide/ai-and-search.md)

## See everything at once

Press <kbd>⌥</kbd> <kbd>E</kbd> for the full page, with your filters, workspaces and tags down the side.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/page-dark.webp">
  <img src="docs/images/page-light.webp" width="100%" alt="The full page: filters, workspaces and tags on the left, and open tabs with their tags on the right.">
</picture>

## And also

- **[Rules for a website](docs/guide/site.md):** add tags when you save, stop duplicates, close idle tabs, or keep a site private.
- **[Snooze](docs/guide/snooze-until.md)** a tab until a time, or until something happens.
- **[Paste a pile of links](docs/guide/pile-of-links.md)** and sort them in one go.
- **[Save a quote](docs/guide/quotes.md)** from a page, and find the page by it later.
- **[End of day](docs/guide/end-of-day.md)** saves and closes your tabs, and keeps a note for the next morning.
- **[Pull requests](docs/guide/github.md):** see which are approved, merged or waiting for you.
- **[History](docs/guide/history.md)** lists what Tagged changed, with undo.

## Fourteen themes

<img src="docs/images/themes.webp" width="100%" alt="One Tagged window cut into fourteen strips, each in a different theme.">

Graphite, Porcelain, Forest, Nord, Night, Lemonade, Dracula, Cupcake, Synthwave, Valentine, Coffee, Caramel latte, Sunset and Paper. By default Tagged follows your system's light or dark setting.

## Install

You need Chrome 135 or newer.

1. Download `tagged-<version>-chrome.zip` from [Releases](../../releases) and unzip it into a folder you will keep, such as `~/Extensions/tagged`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick that folder.
4. Press <kbd>⌥</kbd> <kbd>T</kbd> (<kbd>Alt</kbd> <kbd>T</kbd> on Windows and Linux).

> [!IMPORTANT]
> Keep the folder where it is. Chrome ties your data to its location, and removing the extension erases that data.

**To update,** replace what is in that same folder with the new version, then press the reload arrow on Tagged in `chrome://extensions`. Versions before 1.0 are for testing, so save a copy first in Settings, **Back up, import and reset**.

## Keys

| Key | What it does |
| --- | --- |
| <kbd>⌥</kbd> <kbd>T</kbd> | Open Tagged |
| <kbd>Space</kbd> | Peek at a page, when the search box is empty |
| <kbd>⌥</kbd> <kbd>1</kbd> to <kbd>9</kbd> | Add or remove a tag |
| <kbd>⌥</kbd> <kbd>S</kbd> | Save and close |
| <kbd>⌥</kbd> <kbd>Z</kbd> | Snooze |
| <kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>1</kbd> to <kbd>9</kbd> | Switch workspace |
| <kbd>⌘</kbd> <kbd>K</kbd> | All actions |

[Every key in the Tabs view](docs/guide/tabs.md#keys)

## What leaves your computer

Nothing, unless you turn on one of these:

| If you | Then |
| --- | --- |
| Connect GitHub | Tagged asks GitHub about your pull requests, with a read-only key you make |
| Turn on search by meaning | A search model is downloaded once, and runs on your computer |
| Check saved pages | Each saved link is visited once, to see if it still opens |

AI is not in this list because it [runs on your computer](#bring-your-own-local-ai).

Saved pages are ordinary Chrome bookmarks. If you have Chrome sync on, Google syncs them like your other bookmarks.

## No Twins

<img src="apps/no-twins/store-assets/icon-512.png" width="72" align="left" alt="">

The smaller sibling, for when all you want is no duplicate tabs. Choose what counts as the same page, everywhere or for one site.

**[Get it in the Chrome Web Store](https://chromewebstore.google.com/detail/no-twins-stop-duplicate-t/eoaeamkgdgnmfgfdkkmffhmpncfjidfo)** or [read how it decides](apps/no-twins).

<br clear="left">

## Develop

Node 24 and pnpm (see `.nvmrc` and `package.json`).

```bash
pnpm install
pnpm dev:tagged        # or dev:no-twins
pnpm turbo run type-check lint test build
pnpm e2e:install       # once
pnpm test:e2e
```

| Folder | What it is |
| --- | --- |
| `apps/tagged`, `apps/no-twins` | The extensions, built with [WXT](https://wxt.dev/) |
| `packages/url` | Comparing addresses and matching site rules |
| `packages/core`, `packages/ui` | Shared by No Twins |
| `docs/guide` | How to use Tagged |
| `docs/reset/mockups` | The prototype the tests compare against |

[RELEASING.md](RELEASING.md) says how a version is made. The history was tidied before the code became public, so older commits may not build or pass every check.

## License

[PolyForm Shield 1.0.0](LICENSE.md). You may use, change and share this code, also at work, but not to make a product that competes with Tagged or No Twins. This makes it source available, not open source. The license text is what counts, not this summary.

The Instrument Sans font has [its own license](apps/tagged/src/ui/next/fonts/OFL.txt).
