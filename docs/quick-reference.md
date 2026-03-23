# Tag Manager - Quick Reference Guide

## 🚀 **Getting Started**

### **Core Concepts** (30 seconds)
- **Workspaces** = WHERE you work (Work, Personal, Learning)
- **Tags** = WHAT content is about (React, Design, Tutorial)
- **Categories** = HOW to organize tags (Development, Research, etc.)

### **Navigation** (30 seconds)
```
Workspace Manager → Main hub for workspace organization
Tab Search → Find and filter tabs across all workspaces  
Tag Manager → Organize tags and see which tabs they contain
Developer Mode → Manage localhost paths and browser storage
```

---

## 🗂️ **Workspace Manager**

### **Quick Actions**
| Action | How To |
|--------|--------|
| **View workspace tabs** | Click workspace card |
| **Suspend all tabs** | Card menu → Suspend All Tabs |
| **Move tabs between workspaces** | Click "Tab Mover" button |
| **Bulk move tabs** | Tab Mover → Select tabs → Choose destination |
| **Access settings** | Click gear icon → Modal opens |

### **Visual Indicators**
- 🟢 **Green border** = All tabs active
- 🟡 **Yellow border** = Mixed active/suspended  
- ⚪ **Gray border** = All tabs suspended

---

## 🔍 **Tab Search**

### **Search Syntax**
```bash
react                    # Include tabs with "react"
-work                   # Exclude tabs with "work"  
react -work tutorial    # Include "react" AND "tutorial", exclude "work"
```

### **Search Workflow**
1. **Type term** → Press Enter → **Adds include chip**
2. **Type -term** → Press Enter → **Adds exclude chip**
3. **Click +/- on chip** → **Toggle include/exclude**
4. **Click X on chip** → **Remove term**

### **Quick Filters**
- **All Tabs** | **Active** | **Suspended** | **Pinned**
- **Workspace dropdown** → Filter by specific workspace
- **Sort by** → Recent | Name | Memory | Workspace

---

## 🏷️ **Tag Manager**

### **Unified View**
| Element | Action |
|---------|--------|
| **Tag card** | Click chevron to expand/collapse |
| **Tab in tag** | Hover for quick actions (open/remove) |
| **Drag tab** | Drag from one tag to another |
| **Smart suggestions** | Click "Smart Tags" for AI help |

### **Bulk Operations**
1. **Select tabs** → Check multiple checkboxes
2. **Bulk Tag button** → Choose tag to apply
3. **Clear** → Deselect all

### **Smart Features**
- **Auto-suggestions** → Based on URL patterns (github.com → Development)
- **Untagged section** → Tabs without tags highlighted in yellow
- **Cross-references** → See all tags on each tab

---

## 💻 **Developer Mode**

### **Development Paths**
```bash
# Add localhost path
Name: Dashboard
Path: http://localhost:3000/dashboard
Query: id=123&view=list

# Quick actions
Copy URL → One-click copy to clipboard
Open → Launch in new browser tab
```

### **Storage Management**
| Storage Type | Purpose |
|--------------|---------|
| **localStorage** | Persistent browser storage |
| **sessionStorage** | Session-only storage |
| **cookies** | HTTP cookies (planned) |

---

## ⌨️ **Keyboard Shortcuts**

### **Global**
- `Ctrl/Cmd + Shift + Y` → **Toggle Overlay** (open/close Tag Manager)
- `Ctrl/Cmd + K` → **Quick search** (planned)
- `Escape` → **Close modals**
- `Tab` → **Navigate interface**

### **Search**
- `Enter` → **Add search term**
- `Backspace` (empty field) → **Remove last term**
- `Ctrl/Cmd + A` → **Select all results** (planned)

### **Tag Manager**
- `Space` → **Toggle tag expansion**
- `Ctrl/Cmd + Click` → **Multi-select tabs**
- `Delete` → **Remove selected items** (planned)

---

## 🎯 **Common Workflows**

### **Daily Organization** (2 minutes)
1. **Workspace Manager** → Check workspace status
2. **Tab Search** → Find specific tabs (`project -personal`)
3. **Tag Manager** → Organize untagged tabs
4. **Bulk tag** → Select similar tabs → Apply tags

### **Project Setup** (5 minutes)
1. **Workspace Manager** → Create new workspace
2. **Developer Mode** → Add localhost paths
3. **Tag Manager** → Create project-specific tags
4. **Tab Search** → Move relevant tabs to new workspace

### **Weekly Cleanup** (10 minutes)
1. **Tab Search** → Filter suspended tabs
2. **Tag Manager** → Review untagged section
3. **Bulk operations** → Tag or close unused tabs
4. **Workspace Manager** → Reorganize workspaces

### **Research Session** (ongoing)
1. **Create "Research" tags** → In Tag Manager
2. **Use exclude search** → `tutorial -basic -intro`
3. **Drag tabs to tags** → As you find good content
4. **Expand tags** → Review collected resources

---

## 🔧 **Troubleshooting**

### **Common Issues**

#### **Tags not appearing**
- ✅ Check if tag is expanded (click chevron)
- ✅ Verify search filters aren't excluding it
- ✅ Refresh page if data seems stale

#### **Search not working**
- ✅ Clear all filters with "Clear All" button
- ✅ Check for exclude terms (red chips)
- ✅ Try broader search terms

#### **Drag & drop not working**
- ✅ Ensure you're dragging tab TO tag area
- ✅ Look for visual feedback (border highlight)
- ✅ Try bulk operations instead

#### **Workspace cards not updating**
- ✅ Check if tabs were moved vs copied
- ✅ Refresh workspace view
- ✅ Verify tab status in Tab Search

### **Performance Tips**
- **Large tab counts** → Use search filters to narrow results
- **Slow loading** → Close unused browser tabs
- **Memory usage** → Suspend unused workspaces

---

## 📱 **Mobile/Touch**

### **Touch Gestures**
- **Tap** → Select/expand
- **Long press** → Context menu (planned)
- **Swipe** → Navigate between sections (planned)
- **Pinch** → Zoom interface (planned)

### **Mobile Limitations**
- **Drag & drop** → Use bulk operations instead
- **Hover states** → Tap to reveal actions
- **Small screens** → Stack layout automatically adjusts

---

## 🎨 **Customization**

### **Themes**
- **Light/Dark mode** → Automatic system preference
- **Color coding** → Workspaces and tags have custom colors
- **Layout density** → Compact/comfortable views (planned)

### **Personalization**
- **Default workspace** → Set in settings (planned)
- **Favorite tags** → Pin frequently used tags (planned)
- **Quick actions** → Customize toolbar buttons (planned)

---

## 📚 **Advanced Features**

### **Smart Suggestions**
```javascript
// Auto-detected patterns
github.com     → Development, Code, Repository
figma.com      → Design, UI/UX, Prototype  
youtube.com    → Learning, Video, Tutorial
notion.so      → Productivity, Notes, Planning
```

### **Bulk Operations**
- **Cross-workspace** → Select tabs from multiple workspaces
- **Tag inheritance** → Copy tags when duplicating tabs
- **Batch actions** → Suspend, activate, move, tag multiple items

### **Developer Features**
- **Query builder** → Visual URL parameter construction
- **Storage sync** → Backup/restore development state
- **Path templates** → Reusable development URL patterns

---

## 🔗 **Integration**

### **Browser Extension** (planned)
- **Right-click context** → Quick tag/workspace actions
- **Keyboard shortcuts** → Global hotkeys
- **Popup interface** → Quick access to common features

### **External Tools** (planned)
- **Bookmark sync** → Import from browser bookmarks
- **Note apps** → Notion, Obsidian integration
- **Project management** → Link with GitHub projects

---

## 💡 **Tips & Tricks**

### **Power User Shortcuts**
1. **Exclude pattern** → `-social -entertainment` for focus mode
2. **Project tags** → Use project name + feature tags
3. **Workspace themes** → Color-code by urgency/priority
4. **Development setup** → One workspace per major project

### **Organization Strategies**
- **GTD Method** → Workspaces for contexts, tags for projects
- **PARA Method** → Projects/Areas/Resources/Archive as workspaces
- **Time-based** → Morning/Afternoon/Evening workspaces
- **Role-based** → Developer/Designer/Manager workspaces

### **Maintenance Habits**
- **Daily** → Tag new tabs as you open them
- **Weekly** → Review untagged section
- **Monthly** → Reorganize workspace structure
- **Quarterly** → Archive old projects/tags

---

*Last Updated: December 17, 2024*
*Need help? Create an issue on GitHub or check the full documentation*