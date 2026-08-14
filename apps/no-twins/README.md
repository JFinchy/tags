# No Twins

Stops duplicate tabs before they clutter your browser. Prevent duplicates everywhere with per-site exceptions, or only watch specific sites, your choice. Match by full URL, by path, by query string, or any combination, globally or per site.

Chrome Web Store: https://chromewebstore.google.com/detail/no-twins-stop-duplicate-t/eoaeamkgdgnmfgfdkkmffhmpncfjidfo

## Development

```
pnpm dev:no-twins
```

Loads an unpacked build in Chrome via WXT, with a handful of tabs opened automatically for testing duplicate detection (see `webExt.startUrls` in `wxt.config.ts`).

## Build and package

```
pnpm --filter @tag-manager/no-twins build
pnpm --filter @tag-manager/no-twins zip
```

The zip lands in `.output/no-twins-<version>-chrome.zip`, ready to upload to the Chrome Web Store developer dashboard.
