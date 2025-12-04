# Quick Start Guide - Tag Manager Extension

## 🚀 Get Running in 3 Steps

### Step 1: Install Dependencies

```bash
# From the root of the monorepo
pnpm install
```

### Step 2: Start Development Mode

```bash
# Option A: From root (recommended)
pnpm ext:dev:chrome

# Option B: From extension directory
cd apps/extension
pnpm dev:chrome
```

This will:
- ✅ Build the extension automatically
- ✅ Launch Chrome with extension loaded
- ✅ Open test URLs for development
- ✅ Enable hot reloading

### Step 3: Test the Extension

1. **Click the extension icon** in Chrome toolbar
2. **Popup should open** with "Tag Manager" heading
3. **Click "Test Background"** button
4. **Alert should show**: "Response: Background script is working!"

## 🎯 That's It!

You now have a working development environment.

## 📝 Common Commands

```bash
# Development with auto Chrome launch
pnpm ext:dev:chrome

# Build for production
pnpm build

# Type checking
pnpm type-check

# Linting
pnpm lint
```

## 🔧 Manual Chrome Loading (Alternative)

If you prefer to load manually:

1. Build: `pnpm build`
2. Open: `chrome://extensions/`
3. Enable: **Developer mode**
4. Click: **Load unpacked**
5. Select: `apps/extension/.output/chrome-mv3/`

## 📚 Need More Details?

See [SETUP.md](./SETUP.md) for comprehensive documentation.

## 🐛 Issues?

### Extension won't load?
```bash
pnpm build
```

### Hot reload not working?
```bash
# Restart dev mode
pnpm dev:chrome
```

### Chrome profile issues?
```bash
rm -rf .wxt/chrome-data
pnpm dev:chrome
```

## 🎨 Current Status

**Task 2.1a - COMPLETED** ✅
- Basic WXT setup working
- Popup and background script functional
- Hot reloading operational
- Message passing verified

**Next: Task 2.1b** 🔜
- Background service worker with tab events
- Core service integration
- Workspace switching logic

See [TASKS.md](../../TASKS.md) for full roadmap.
