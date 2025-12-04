# Getting Started with Tag Manager Extension Development

**Welcome!** This guide will get you from zero to developing the Tag Manager extension in under 5 minutes.

---

## 🎯 What You're Building

A browser extension that helps users organize their tabs using:
- **Tags**: Label tabs for easy categorization
- **Workspaces**: Group related tabs together
- **Smart Suggestions**: AI-powered tag recommendations
- **Search**: Find tabs instantly across all workspaces

---

## ⚡ Quick Setup (5 Minutes)

### Step 1: Prerequisites Check (1 min)

```bash
# Check Node.js version (need >= 22)
node --version

# Check pnpm (need >= 10.12.1)
pnpm --version

# If pnpm not installed:
npm install -g pnpm
```

### Step 2: Install & Build (2 min)

```bash
# Navigate to project root
cd /path/to/tags

# Install all dependencies
pnpm install

# Build the extension
pnpm build
```

**Expected Output:**
```
✔ Built extension in 1.268 s
  ├─ .output/chrome-mv3/manifest.json             602 B    
  ├─ .output/chrome-mv3/popup.html                299 B    
  ├─ .output/chrome-mv3/background.js             10.52 kB 
  └─ .output/chrome-mv3/chunks/popup-D0VXupDJ.js  325.35 kB
Σ Total size: 336.78 kB
```

### Step 3: Start Development Mode (2 min)

```bash
# Start with auto Chrome launch
pnpm ext:dev:chrome
```

**What Happens:**
1. ✅ Extension builds automatically
2. ✅ Chrome launches with extension loaded
3. ✅ Test URLs open (example.com, espn.com, etc.)
4. ✅ Hot reloading enabled (changes auto-reload)

**You should see:**
- Chrome opens with extension icon in toolbar
- Multiple test tabs open
- Console shows "Hello background!" message

---

## 🎮 Try It Out (2 Minutes)

### Test 1: Open the Popup

1. **Click the extension icon** in Chrome toolbar (puzzle piece icon)
2. **Popup opens** (400px width)
3. **You see**: "🏷️ Tag Manager" with 4 quick action buttons

### Test 2: Tag Manager (Most Feature-Complete)

1. **Click "Tag Manager"** button
2. **Modal opens** showing all your current tabs
3. **Try these actions**:
   - Create a new tag (type name, click "Create")
   - See "Untagged Tabs" section with smart suggestions
   - Click a suggestion badge to auto-tag a tab
   - Expand a tag to see associated tabs
   - Multi-select tabs and bulk assign tags

### Test 3: Background Communication

1. **Click "Dev Mode"** button
2. **Click "Test Background"** in the developer modal
3. **Alert shows**: "Response: Background script is working!"

**✅ If all 3 tests work, you're ready to develop!**

---

## 📁 Project Structure (Know Your Way Around)

```
apps/extension/
├── entrypoints/              # Extension entry points
│   ├── popup.html           # Main UI entry (loads PopupApp)
│   └── background.ts        # Service worker (tab events, messaging)
│
├── components/              # React components
│   ├── popup-app.tsx       # Main popup interface ⭐ START HERE
│   ├── modals/             # Feature modals
│   │   ├── ExtensionTagManagerModal.tsx      ⭐ MOST COMPLETE
│   │   ├── ExtensionWorkspaceModal.tsx       (To implement)
│   │   ├── ExtensionTabSearchModal.tsx       (To implement)
│   │   └── ExtensionDeveloperModal.tsx       (Basic)
│   └── auth/               # Auth components
│
├── services/               # Business logic
│   └── extension-service.ts
│
├── contexts/               # React contexts
│   └── ExtensionAuthContext.tsx
│
├── hooks/                  # Custom React hooks
│   └── useExtensionAuth.ts
│
├── styles/                 # CSS/Tailwind
│   └── globals.css
│
├── wxt.config.ts          # WXT configuration ⚙️
├── package.json           # Dependencies
└── tsconfig.json          # TypeScript config
```

**🎯 Key Files to Know:**
- **`components/popup-app.tsx`**: Main UI, start here for UI changes
- **`components/modals/ExtensionTagManagerModal.tsx`**: Best example of complete feature
- **`entrypoints/background.ts`**: Service worker, add tab listeners here (Task 2.1b)
- **`wxt.config.ts`**: Extension configuration, permissions, manifest

---

## 🛠️ Development Commands

### Essential Commands

```bash
# Development mode (hot reload)
pnpm dev                    # Basic dev mode
pnpm dev:chrome            # Dev mode + auto Chrome launch (recommended)
pnpm dev:firefox           # Dev mode + Firefox

# Building
pnpm build                 # Production build
pnpm zip                   # Create distributable ZIP

# Quality Checks
pnpm type-check           # TypeScript validation
pnpm lint                 # Code linting (Biome)

# From Root Directory
pnpm ext:dev              # Run extension dev mode
pnpm ext:dev:chrome       # Run with Chrome auto-launch
```

### Development Workflow

```bash
# 1. Start dev mode
pnpm dev:chrome

# 2. Make changes to files
# 3. Save (Cmd+S / Ctrl+S)
# 4. Extension auto-reloads
# 5. Test in Chrome
# 6. Repeat!
```

---

## 🎨 Making Your First Change

### Example 1: Change Popup Title

**File**: `apps/extension/components/popup-app.tsx`

```typescript
// Find this line (around line 59):
<h1 className="text-xl font-bold text-base-content">🏷️ Tag Manager</h1>

// Change to:
<h1 className="text-xl font-bold text-base-content">🚀 My Awesome Extension</h1>

// Save file → Extension auto-reloads → Click icon → See change!
```

### Example 2: Add a New Quick Action Button

**File**: `apps/extension/components/popup-app.tsx`

```typescript
// Add after the existing buttons (around line 98):
<button
  onClick={() => alert('Hello from my new button!')}
  className="btn btn-success btn-sm flex flex-col gap-1 h-16"
>
  <SparklesIcon className="w-5 h-5" />
  <span className="text-xs">My Feature</span>
</button>
```

### Example 3: Customize Tag Colors

**File**: `apps/extension/components/modals/ExtensionTagManagerModal.tsx`

```typescript
// Find createTag function (around line 140):
color: color || `#${Math.floor(Math.random()*16777215).toString(16)}`,

// Change to use predefined colors:
const colors = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6'];
color: color || colors[Math.floor(Math.random() * colors.length)],
```

**Save → Auto-reload → Test!**

---

## 🔍 Understanding the Codebase

### How the Extension Works

```
1. User clicks extension icon
   ↓
2. popup.html loads
   ↓
3. PopupApp component renders
   ↓
4. User clicks "Tag Manager" button
   ↓
5. ExtensionTagManagerModal opens
   ↓
6. Modal loads tabs from browser.tabs.query()
   ↓
7. Modal loads tags from browser.storage.local
   ↓
8. User creates/assigns tags
   ↓
9. Changes saved to browser.storage.local
   ↓
10. UI updates to reflect changes
```

### Key Technologies

- **WXT**: Extension framework (handles build, hot reload, manifest)
- **React**: UI components (functional components + hooks)
- **TypeScript**: Type safety (strict mode, no `any`)
- **Tailwind CSS**: Styling (utility classes)
- **DaisyUI**: Component library (buttons, modals, cards)
- **webextension-polyfill**: Browser APIs (cross-browser compatible)

### Browser APIs Used

```typescript
// Tab Management
browser.tabs.query({})              // Get all tabs
browser.tabs.update(id, {active: true})  // Switch to tab
browser.tabs.remove(id)             // Close tab

// Storage
browser.storage.local.get(['tags'])  // Read from storage
browser.storage.local.set({tags: []}) // Write to storage

// Messaging
browser.runtime.sendMessage({type: 'TEST'})  // Send to background
browser.runtime.onMessage.addListener(...)   // Receive messages
```

---

## 🐛 Debugging Tips

### View Extension Logs

**Popup Logs:**
1. Right-click extension icon → "Inspect popup"
2. DevTools opens → Console tab
3. See `console.log()` output

**Background Logs:**
1. Go to `chrome://extensions/`
2. Find "Tag Manager"
3. Click "Service worker" link
4. DevTools opens → Console tab
5. See background script logs

### Common Issues

**Extension won't load?**
```bash
# Rebuild
pnpm build

# Check output exists
ls -la .output/chrome-mv3/
```

**Hot reload not working?**
```bash
# Restart dev mode
# Press Ctrl+C to stop
pnpm dev:chrome
```

**TypeScript errors?**
```bash
# Check types
pnpm type-check

# Rebuild packages
cd ../..  # Go to root
pnpm build
```

**Chrome profile issues?**
```bash
# Delete Chrome profile
rm -rf .wxt/chrome-data

# Restart
pnpm dev:chrome
```

---

## 📚 Learning Resources

### Internal Documentation
- **[STATUS.md](./STATUS.md)**: Current implementation status
- **[ARCHITECTURE.md](./ARCHITECTURE.md)**: System architecture diagrams
- **[SETUP.md](./SETUP.md)**: Comprehensive setup guide
- **[../../TASKS.md](../../TASKS.md)**: Full project roadmap

### External Resources
- **WXT Docs**: https://wxt.dev/guide/
- **Chrome Extension Docs**: https://developer.chrome.com/docs/extensions/
- **webextension-polyfill**: https://github.com/mozilla/webextension-polyfill
- **React Docs**: https://react.dev/
- **Tailwind CSS**: https://tailwindcss.com/docs
- **DaisyUI**: https://daisyui.com/components/

---

## 🎯 Next Steps

### For New Developers

1. **Explore the Code**:
   - Read `components/popup-app.tsx`
   - Study `components/modals/ExtensionTagManagerModal.tsx` (best example)
   - Check `entrypoints/background.ts`

2. **Make Small Changes**:
   - Change button colors
   - Add console.log statements
   - Modify text labels

3. **Understand the Flow**:
   - How does popup communicate with background?
   - How are tags stored?
   - How do smart suggestions work?

4. **Check Current Tasks**:
   - Read `../../TASKS.md`
   - See what's next (Task 2.1b)
   - Understand the roadmap

### For Task 2.1b (Next Task)

**Goal**: Implement background service worker with tab event handling

**What to do**:
1. Open `entrypoints/background.ts`
2. Add tab event listeners:
   ```typescript
   browser.tabs.onCreated.addListener((tab) => {
     console.log('Tab created:', tab);
   });
   
   browser.tabs.onRemoved.addListener((tabId) => {
     console.log('Tab removed:', tabId);
   });
   ```
3. Integrate with `@tag-manager/core` services
4. Test tab lifecycle management

**See**: `../../TASKS.md` → Task 2.1b for full details

---

## 💡 Pro Tips

### 1. Use the Developer Modal
- Click "Dev Mode" button in popup
- Test background communication
- View extension state
- Debug issues

### 2. Keep DevTools Open
- Inspect popup while developing
- Watch console for errors
- Use React DevTools extension

### 3. Test with Real Tabs
- Open multiple tabs with different domains
- Test smart suggestions (github.com, figma.com, etc.)
- Try bulk operations

### 4. Use TypeScript
- Hover over variables to see types
- Let IntelliSense guide you
- Fix type errors before testing

### 5. Read Existing Code
- `ExtensionTagManagerModal.tsx` is the best example
- See how storage works
- Learn the patterns

---

## 🤝 Getting Help

### Stuck on Something?

1. **Check Documentation**:
   - STATUS.md for current state
   - ARCHITECTURE.md for system design
   - SETUP.md for troubleshooting

2. **Check Console**:
   - Popup DevTools for UI errors
   - Background DevTools for service worker errors

3. **Check TASKS.md**:
   - See what's been completed
   - Understand current progress
   - Check acceptance criteria

4. **Review Code**:
   - Look at similar implementations
   - Check how other modals work
   - Study the patterns

---

## ✅ You're Ready!

You now have:
- ✅ Extension running in development mode
- ✅ Understanding of project structure
- ✅ Knowledge of key files and commands
- ✅ Ability to make changes and test
- ✅ Resources for learning more

**Start coding!** 🚀

---

**Quick Reference Card:**

```bash
# Start developing
pnpm dev:chrome

# Make changes → Save → Auto-reload → Test

# Check types
pnpm type-check

# Build for production
pnpm build

# View logs
Right-click icon → Inspect popup
chrome://extensions/ → Service worker
```

**Happy coding!** 🎉
