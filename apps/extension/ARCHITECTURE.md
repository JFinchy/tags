# Tag Manager Extension - Architecture Overview

## System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Chrome Browser                            │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌─────────────────┐         ┌──────────────────────┐          │
│  │   Popup UI      │◄────────┤  Background Worker   │          │
│  │   (popup.html)  │ Message │  (background.ts)     │          │
│  │                 │ Passing │                      │          │
│  │  ┌───────────┐  │         │  ┌────────────────┐ │          │
│  │  │ PopupApp  │  │         │  │ Tab Listeners  │ │          │
│  │  │ Component │  │         │  │ (Coming 2.1b)  │ │          │
│  │  └─────┬─────┘  │         │  └────────────────┘ │          │
│  │        │        │         │                      │          │
│  │  ┌─────▼──────┐ │         │  ┌────────────────┐ │          │
│  │  │   Modals   │ │         │  │ Message Handler│ │          │
│  │  │            │ │         │  │                │ │          │
│  │  │ • Workspace│ │         │  └────────────────┘ │          │
│  │  │ • Tags ⭐  │ │         │                      │          │
│  │  │ • Search   │ │         │  ┌────────────────┐ │          │
│  │  │ • Developer│ │         │  │ Storage Access │ │          │
│  │  └────────────┘ │         │  └────────────────┘ │          │
│  └─────────────────┘         └──────────────────────┘          │
│           │                            │                        │
│           └────────────┬───────────────┘                        │
│                        │                                        │
│                ┌───────▼────────┐                               │
│                │ Browser Storage│                               │
│                │  • Tags        │                               │
│                │  • Tab Tags    │                               │
│                │  • Workspaces  │                               │
│                └────────────────┘                               │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    Shared Packages (Monorepo)                    │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  @tag-manager/core          @tag-manager/ui                      │
│  ┌──────────────────┐      ┌──────────────────┐                │
│  │ • Types          │      │ • Button         │                │
│  │ • Services       │      │ • Input          │                │
│  │ • Utils          │      │ • Card           │                │
│  │ • TabManager     │      │ • Badge          │                │
│  │ • WorkspaceServ. │      │ • Modal          │                │
│  │ • TagService     │      │ • Dialog         │                │
│  │ • SearchService  │      └──────────────────┘                │
│  │ • EventEmitter   │                                            │
│  │ • BrowserAPI     │      @repo/tailwind-config                │
│  └──────────────────┘      ┌──────────────────┐                │
│                             │ • Design Tokens  │                │
│                             │ • Theme Config   │                │
│                             │ • DaisyUI Setup  │                │
│                             └──────────────────┘                │
└─────────────────────────────────────────────────────────────────┘
```

## Data Flow

### 1. Tag Creation Flow

```
User Action (Popup)
    │
    ▼
PopupApp → ExtensionTagManagerModal
    │
    ▼
createTag() function
    │
    ├─► Generate Tag ID (tag-{timestamp})
    ├─► Generate Random Color
    ├─► Create Tag Object
    │
    ▼
Browser Storage (local)
    │
    ▼
Update UI State
    │
    ▼
Trigger onTagAction callback
```

### 2. Smart Tag Suggestion Flow

```
Tab Loaded
    │
    ▼
ExtensionTagManagerModal.generateSmartSuggestions()
    │
    ├─► Parse URL (domain extraction)
    ├─► Analyze Title (keyword matching)
    │
    ▼
Pattern Matching
    │
    ├─► github.com → ["Development", "Code", "Repository"]
    ├─► figma.com → ["Design", "UI/UX", "Prototype"]
    ├─► youtube.com → ["Learning", "Video", "Tutorial"]
    │
    ▼
Display Suggestions (max 3)
    │
    ▼
User Clicks Suggestion
    │
    ▼
addTagToTab() → Storage → Update UI
```

### 3. Message Passing (Popup ↔ Background)

```
Popup (Frontend)                Background (Service Worker)
    │                                    │
    │  browser.runtime.sendMessage()    │
    ├───────────────────────────────────►│
    │  { type: 'TEST_MESSAGE' }          │
    │                                    │
    │                                    ▼
    │                          onMessage.addListener()
    │                                    │
    │                                    ▼
    │                          Process Message
    │                                    │
    │                                    ▼
    │                          Create Response
    │                                    │
    │  sendResponse()                   │
    │◄───────────────────────────────────┤
    │  { success: true, ... }            │
    │                                    │
    ▼                                    ▼
Handle Response                    Continue Listening
```

## Component Hierarchy

```
PopupApp (Root)
│
├─► Header
│   ├─► Title: "🏷️ Tag Manager"
│   └─► Version: "v0.2.0"
│
├─► Quick Actions Grid (2x2)
│   ├─► Workspaces Button → ExtensionWorkspaceModal
│   ├─► Search Button → ExtensionTabSearchModal
│   ├─► Tags Button → ExtensionTagManagerModal ⭐
│   └─► Developer Button → ExtensionDeveloperModal
│
├─► Status Message Display
│
└─► Modals (Conditional Rendering)
    │
    ├─► ExtensionWorkspaceModal
    │   └─► (To be implemented - Task 2.2)
    │
    ├─► ExtensionTabSearchModal
    │   └─► (To be implemented - Task 2.2)
    │
    ├─► ExtensionTagManagerModal ⭐ (Most Complete)
    │   ├─► Header
    │   │   ├─► Title
    │   │   └─► Close Button
    │   │
    │   ├─► Controls Section
    │   │   ├─► Search Input
    │   │   ├─► New Tag Input + Create Button
    │   │   └─► Bulk Actions Bar (conditional)
    │   │
    │   ├─► Content Section (Scrollable)
    │   │   ├─► Untagged Tabs Warning Card
    │   │   │   ├─► Tab List
    │   │   │   │   ├─► Checkbox (multi-select)
    │   │   │   │   ├─► Favicon + Title + URL
    │   │   │   │   ├─► Smart Suggestions (max 3)
    │   │   │   │   └─► Open Button
    │   │   │   │
    │   │   │   └─► Collapse/Expand Toggle
    │   │   │
    │   │   └─► Tag Cards (Expandable)
    │   │       ├─► Tag Header
    │   │       │   ├─► Expand/Collapse Button
    │   │       │   ├─► Color Indicator
    │   │       │   ├─► Tag Name + Stats
    │   │       │   ├─► Edit Button
    │   │       │   └─► Delete Button
    │   │       │
    │   │       └─► Tab List (when expanded)
    │   │           ├─► Checkbox (multi-select)
    │   │           ├─► Favicon + Title + URL
    │   │           ├─► Other Tags (badges)
    │   │           ├─► Open Button
    │   │           └─► Remove Tag Button
    │   │
    │   └─► Footer
    │       ├─► Statistics (tags count, tabs count)
    │       └─► Refresh Button
    │
    └─► ExtensionDeveloperModal
        └─► (Basic structure exists)
```

## Storage Schema

### Browser Local Storage

```typescript
// Tags Collection
{
  "tags": [
    {
      "id": "tag-1234567890",
      "name": "Development",
      "color": "#3b82f6",
      "category": "General",
      "description": "Development related tabs",
      "count": 5,
      "lastUsed": "2025-09-30T07:00:00.000Z"
    },
    // ... more tags
  ]
}

// Tab-to-Tag Mappings
{
  "tabTags": {
    "123": ["Development", "Code", "React"],  // Tab ID → Tag Names
    "456": ["Design", "UI/UX"],
    "789": ["Learning", "Tutorial"]
  }
}

// Workspaces (Coming in Task 2.1b)
{
  "workspaces": [
    {
      "id": "workspace-1234567890",
      "name": "Work",
      "tabs": [123, 456, 789],
      "tags": ["Development", "Design"],
      "active": true
    }
  ]
}
```

## Browser API Usage

### Current Implementation

```typescript
// Tab Management
browser.tabs.query({})           // Get all tabs
browser.tabs.update(id, props)   // Activate/update tab
browser.tabs.remove(id)          // Close tab

// Storage
browser.storage.local.get(['tags', 'tabTags'])
browser.storage.local.set({ tags: [...] })

// Messaging
browser.runtime.sendMessage({ type: 'TEST_MESSAGE' })
browser.runtime.onMessage.addListener((msg, sender, respond) => {})
```

### Planned (Task 2.1b)

```typescript
// Tab Event Listeners
browser.tabs.onCreated.addListener((tab) => {})
browser.tabs.onRemoved.addListener((tabId) => {})
browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {})
browser.tabs.onActivated.addListener((activeInfo) => {})

// Window Management
browser.windows.getCurrent()
browser.windows.getAll()
```

## State Management

### Component State (React useState)

```typescript
// ExtensionTagManagerModal
const [tags, setTags] = useState<Tag[]>([])
const [tabs, setTabs] = useState<TaggedTab[]>([])
const [selectedTabs, setSelectedTabs] = useState<Set<number>>(new Set())
const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set())
const [searchQuery, setSearchQuery] = useState('')
const [newTagName, setNewTagName] = useState('')
const [isLoading, setIsLoading] = useState(false)
const [showUntagged, setShowUntagged] = useState(true)
```

### Persistent State (Browser Storage)

```typescript
// Loaded on component mount
useEffect(() => {
  if (isOpen) {
    loadTags()    // From browser.storage.local
    loadTabs()    // From browser.tabs.query + storage
  }
}, [isOpen])
```

### Future State Management (Task 2.1b)

```typescript
// Background Service Worker will maintain:
- Active workspace state
- Tab lifecycle tracking
- Event history
- Sync queue (for Task 2.1c)
```

## Build Process

```
Source Files (TypeScript + React)
    │
    ▼
WXT Framework
    │
    ├─► TypeScript Compilation (tsc)
    ├─► React JSX Transform
    ├─► Tailwind CSS Processing
    │   └─► PostCSS + Autoprefixer
    │
    ▼
Vite Bundling
    │
    ├─► Code Splitting
    ├─► Tree Shaking
    ├─► Minification
    │
    ▼
Output (.output/chrome-mv3/)
    │
    ├─► manifest.json (602 B)
    ├─► popup.html (299 B)
    ├─► background.js (10.52 kB)
    └─► chunks/popup-*.js (325.35 kB)
    
Total: ~337 kB
```

## Development Workflow

```
1. Code Change (Save File)
    │
    ▼
2. WXT Detects Change
    │
    ▼
3. Rebuild Affected Files
    │   (Fast: ~500ms for popup changes)
    │   (Slower: ~1.3s for full rebuild)
    │
    ▼
4. Extension Auto-Reload
    │   (Background script restarts)
    │   (Popup refreshes on next open)
    │
    ▼
5. Test in Chrome
```

## Security Model

### Content Security Policy

```typescript
// wxt.config.ts
content_security_policy: {
  extension_pages: "script-src 'self' http://localhost:3000; object-src 'self';",
  sandbox: "sandbox allow-scripts;"
}
```

### Permissions

```typescript
permissions: [
  "tabs",        // Read/manage tabs
  "storage",     // Local storage access
  "activeTab",   // Access active tab
  "scripting",   // Execute scripts
  "bookmarks",   // Bookmark integration
  "sessions"     // Session management
]

host_permissions: ["<all_urls>"]  // Access all URLs for tab management
```

## Performance Considerations

### Bundle Size Optimization
- **Code Splitting**: Popup chunk separate from background
- **Tree Shaking**: Unused code eliminated
- **Lazy Loading**: Modals loaded on demand (React lazy)

### Runtime Performance
- **Debounced Search**: 300ms delay on search input
- **Virtual Scrolling**: For large tab lists (future)
- **Memoization**: React.memo for expensive components
- **Storage Batching**: Batch storage writes to reduce I/O

### Memory Management
- **Tab Suspension**: Unload inactive tabs (Task 2.3)
- **Storage Limits**: Monitor local storage usage
- **Event Cleanup**: Remove listeners on unmount

## Testing Strategy

### Current Testing
- ✅ Manual testing in development mode
- ✅ Build verification (pnpm build)
- ✅ Type checking (pnpm type-check)

### Planned Testing (Task 5.1)
- [ ] Unit tests (React Testing Library)
- [ ] Integration tests (WXT test utilities)
- [ ] E2E tests (Playwright)
- [ ] Cross-browser testing (Chrome, Firefox, Edge)

## Deployment Pipeline

### Current (Manual)
```bash
pnpm build           # Build extension
pnpm zip             # Create distributable ZIP
# Manual upload to Chrome Web Store
```

### Planned (Task 6.1)
```bash
# Automated CI/CD
- GitHub Actions on push to main
- Automated testing
- Build and sign extension
- Auto-submit to stores (Chrome, Firefox)
```

---

## Key Design Decisions

### 1. **WXT Framework**
- **Why**: Modern, type-safe, great DX with hot reload
- **Alternative**: Plasmo (being evaluated in `apps/extension-plasmo`)

### 2. **React for UI**
- **Why**: Component reusability, rich ecosystem
- **Alternative**: Vanilla JS (lighter but less maintainable)

### 3. **Tailwind + DaisyUI**
- **Why**: Rapid development, consistent design
- **Alternative**: CSS Modules (more control but slower)

### 4. **Monorepo Structure**
- **Why**: Share code between extension and web app
- **Alternative**: Separate repos (harder to maintain)

### 5. **webextension-polyfill**
- **Why**: Cross-browser compatibility, better types
- **Alternative**: Native chrome.* APIs (Chrome-only)

---

**Last Updated**: 2025-09-30  
**Next Review**: After Task 2.1b completion
