# Tag Manager Extension - Setup Guide

## Overview

This is a WXT-based browser extension for the Tag Manager system. The extension provides smart tab management with intelligent grouping, tagging, and organization features.

## Prerequisites

- **Node.js**: >= 22.x
- **pnpm**: 10.12.1 or higher
- **Chrome/Chromium**: For development and testing

## Project Structure

```
apps/extension/
├── entrypoints/          # Extension entry points
│   ├── popup.html       # Popup UI (400px width)
│   └── background.ts    # Background service worker
├── components/          # React components
├── contexts/            # React contexts
├── hooks/              # Custom React hooks
├── services/           # Extension services
├── styles/             # CSS/Tailwind styles
├── wxt.config.ts       # WXT configuration
├── package.json        # Dependencies
└── tsconfig.json       # TypeScript config
```

## Installation & Setup

### 1. Install Dependencies

From the **root** of the monorepo:

```bash
pnpm install
```

This will install all dependencies for the entire monorepo, including the extension.

### 2. Build the Extension

From the **root** of the monorepo:

```bash
# Build all packages (required first time)
pnpm build

# Or build just the extension
pnpm --filter=@tag-manager/extension build
```

From the **extension directory**:

```bash
cd apps/extension
pnpm build
```

**Build Output:**
- Location: `.output/chrome-mv3/`
- Size: ~337 kB
- Files:
  - `manifest.json` - Extension manifest
  - `popup.html` - Popup entry point
  - `background.js` - Background service worker
  - `chunks/popup-*.js` - Popup bundle

### 3. Development Mode

#### Option A: From Root (Recommended)

```bash
# Start extension in development mode
pnpm ext:dev

# Start extension with Chrome auto-launch
pnpm ext:dev:chrome
```

#### Option B: From Extension Directory

```bash
cd apps/extension

# Development mode (watches for changes)
pnpm dev

# Development mode with Chrome auto-launch
pnpm dev:chrome

# Development mode with Firefox
pnpm dev:firefox
```

**Development Features:**
- ✅ Hot reloading for code changes
- ✅ Auto Chrome launch with extension loaded
- ✅ Persistent Chrome profile (`.wxt/chrome-data`)
- ✅ Pre-configured test URLs (example.com, espn.com, google.com, youtube.com)
- ✅ TypeScript type checking
- ✅ Tailwind CSS with hot reload

### 4. Load Extension Manually in Chrome

If you prefer to load the extension manually:

1. Build the extension: `pnpm build`
2. Open Chrome and navigate to: `chrome://extensions/`
3. Enable **Developer mode** (toggle in top-right)
4. Click **Load unpacked**
5. Select: `apps/extension/.output/chrome-mv3/`

The extension icon should appear in your toolbar.

## Development Workflow

### Making Changes

1. **Edit files** in `apps/extension/`
2. **Save** - WXT will automatically rebuild
3. **Reload** - Extension auto-reloads in Chrome (if using dev mode)
4. **Test** - Click extension icon to open popup

### Common Commands

```bash
# Type checking
pnpm type-check

# Linting
pnpm lint

# Build for production
pnpm build

# Create distributable ZIP
pnpm zip
```

## Extension Features

### Current Implementation (Task 2.1a - COMPLETED)

- ✅ Basic WXT framework setup
- ✅ Manifest V3 configuration
- ✅ Popup entry point with React
- ✅ Background service worker
- ✅ Message passing between popup and background
- ✅ Tailwind CSS integration
- ✅ Hot reloading development mode
- ✅ Cross-browser compatibility (webextension-polyfill)

### Planned Features (Next Tasks)

- 🔜 **Task 2.1b**: Background service worker with tab event handling
- 🔜 **Task 2.1c**: Storage integration and data sync
- 🔜 **Task 2.2**: Extension UI components (popup, sidepanel)
- 🔜 **Task 2.3**: Advanced features (auto-tagging, tab suspension)

## Architecture

### Entry Points

1. **Popup** (`entrypoints/popup.html`)
   - Main user interface (400px width)
   - Quick workspace switching
   - Tab search and filtering
   - Settings access

2. **Background** (`entrypoints/background.ts`)
   - Service worker for tab management
   - Event listeners (tab created, removed, updated)
   - Message handling
   - Workspace state management

### Shared Packages

The extension uses shared packages from the monorepo:

- **@tag-manager/core**: Business logic, types, services
- **@tag-manager/ui**: Shared React components
- **@repo/tailwind-config**: Shared Tailwind configuration

### Browser APIs

Uses `webextension-polyfill` for cross-browser compatibility:

- `browser.tabs` - Tab management
- `browser.storage` - Data persistence
- `browser.runtime` - Messaging and lifecycle
- `browser.windows` - Window management
- `browser.bookmarks` - Bookmark integration
- `browser.sessions` - Session management

## Configuration

### WXT Config (`wxt.config.ts`)

```typescript
{
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: "Tag Manager",
    version: "0.1.0",
    permissions: [
      "tabs", "storage", "activeTab", 
      "scripting", "bookmarks", "sessions"
    ],
    host_permissions: ["<all_urls>"]
  },
  runner: {
    startUrls: [...],        // Test URLs
    keepProfileChanges: true, // Persist Chrome profile
    chromiumArgs: [...],     // Chrome launch args
    openDevtools: false      // Auto-open devtools
  }
}
```

### Manifest V3 Features

- **Service Worker**: Background script runs as service worker
- **Permissions**: Minimal required permissions
- **Host Permissions**: Access to all URLs for tab management
- **Content Security Policy**: Configured for development

## Troubleshooting

### Extension Won't Load

1. Check build output: `ls -la .output/chrome-mv3/`
2. Rebuild: `pnpm build`
3. Check for errors in Chrome: `chrome://extensions/` → Details → Errors

### Hot Reload Not Working

1. Ensure dev mode is running: `pnpm dev`
2. Check WXT output for errors
3. Try manual reload in `chrome://extensions/`

### TypeScript Errors

1. Run type check: `pnpm type-check`
2. Ensure all packages are built: `pnpm build` (from root)
3. Check `tsconfig.json` paths

### Build Errors

1. Clean build cache: `rm -rf .output .wxt node_modules/.vite`
2. Reinstall dependencies: `pnpm install`
3. Rebuild: `pnpm build`

### Chrome Profile Issues

If Chrome profile gets corrupted:

```bash
# Remove Chrome profile data
rm -rf .wxt/chrome-data

# Restart dev mode
pnpm dev:chrome
```

## Testing

### Manual Testing

1. **Popup Test**:
   - Click extension icon
   - Verify popup opens (320px width)
   - Test "Test Background" button
   - Should show alert with background response

2. **Background Script Test**:
   - Open Chrome DevTools for background script:
     - `chrome://extensions/` → Details → Service Worker → Inspect
   - Check console for: "Hello background!"
   - Verify message handling works

### Automated Testing (Future)

- Unit tests: React Testing Library
- Integration tests: WXT test utilities
- E2E tests: Playwright

## Resources

- **WXT Documentation**: https://wxt.dev/
- **Chrome Extensions**: https://developer.chrome.com/docs/extensions/
- **Manifest V3**: https://developer.chrome.com/docs/extensions/mv3/intro/
- **webextension-polyfill**: https://github.com/mozilla/webextension-polyfill

## Next Steps

1. ✅ **Task 2.1a COMPLETED**: Basic WXT setup working
2. 🔜 **Task 2.1b**: Implement background service worker foundation
3. 🔜 **Task 2.1c**: Add storage integration and data sync
4. 🔜 **Task 2.2**: Build extension UI components

## Support

For issues or questions:
- Check `TASKS.md` for current development status
- Review `.windsurfrules` for development guidelines
- Check `coordination.md` for team coordination
