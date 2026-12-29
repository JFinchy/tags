# Tagged and No Twins

Two Chrome extensions for people with too many tabs.

- **[Tagged](apps/tagged)** finds, tags, saves and reopens your tabs, bookmarks and saved pages from one place. It is in testing and not in the Chrome Web Store yet. [Guide](docs/guide/README.md)
- **[No Twins](apps/no-twins)** stops duplicate tabs. It is in the [Chrome Web Store](https://chromewebstore.google.com/detail/no-twins-stop-duplicate-t/eoaeamkgdgnmfgfdkkmffhmpncfjidfo).

Your tabs, tags and notes stay on your computer. There is no account and no server.

## Install Tagged

You need Chrome 135 or newer.

1. Download `tagged-<version>-chrome.zip` from [Releases](../../releases) and unzip it into a folder you will keep, such as `~/Extensions/tagged`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick that folder.
4. Press ⌥T (Alt+T).

**To update:** replace what is in that same folder with the new version, then press the reload arrow on Tagged in `chrome://extensions`. Keep the folder where it is: Chrome ties your data to its location. Before an update, save a copy in Settings, **Back up, import and reset**.

Versions before 1.0 are for testing. Anything can change between them.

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

[RELEASING.md](RELEASING.md) says how a version is made.

## License

[PolyForm Shield 1.0.0](LICENSE.md). You may use, change and share this code, also at work, but not to make a product that competes with Tagged or No Twins. This makes it source available, not open source. The license text is what counts, not this summary.

The Instrument Sans font has [its own license](apps/tagged/src/ui/next/fonts/OFL.txt).

## History

This history was tidied before the code became public: each commit stands for a pull request or a larger step, and planning notes were left out. Commits before the last few may therefore not build or pass every check.
