'use client';

import { 
  useState, 
  useRef, 
  useEffect, 
  useCallback, 
  DragEvent, 
  ChangeEvent, 
  KeyboardEvent as ReactKeyboardEvent 
} from 'react';
import { useDomainEmoji } from '../../hooks/useDomainEmoji';
import { 
  XMarkIcon,
  PlusIcon,
  Cog6ToothIcon,
  TrashIcon,
  PencilIcon,
  DocumentDuplicateIcon,
  PauseIcon,
  PlayIcon,
  ArrowsRightLeftIcon,
  EyeIcon,
  ClipboardDocumentIcon,
  MagnifyingGlassIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  FunnelIcon,
  Bars3Icon,
  Squares2X2Icon,
  AdjustmentsHorizontalIcon,
  CommandLineIcon,
  CheckIcon,
  TagIcon
} from '@heroicons/react/24/outline';
// No need for Modal import

interface Tab {
  id: string;
  name: string;
  url: string;
  icon: string;
  workspace: string;
  status: 'active' | 'suspended';
  lastAccessed: string;
  memoryUsage: string;
  tags: string[];
  isPinned: boolean;
  archiveTime?: string; // Time until archive (e.g., "2d", "5h", "expired")
}

interface Workspace {
  id: string;
  name: string;
  icon: string;
  color: string;
  tabCount: number;
  activeTabCount: number;
  suspendedTabCount: number;
  status: 'active' | 'mixed' | 'suspended';
  tabs: Tab[];
}

interface WorkspaceManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaces?: Workspace[];
  onWorkspaceAction?: (action: string, workspaceId: string) => void;
  onOpenTabSearch?: () => void;
}

const mockTabs: Tab[] = [
  {
    id: 'tab1',
    name: 'GitHub Issues',
    url: 'github.com/project/issues',
    icon: '🔧',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '2 min ago',
    memoryUsage: '45.2 MB',
    tags: ['Development', 'Issues'],
    isPinned: true,
    archiveTime: '5d'
  },
  {
    id: 'tab2',
    name: 'Figma Design System',
    url: 'figma.com/design/system',
    icon: '🎨',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '5 min ago',
    memoryUsage: '32.1 MB',
    tags: ['Design', 'UI'],
    isPinned: false,
    archiveTime: '3d'
  },
  {
    id: 'tab3',
    name: 'Slack Team Chat',
    url: 'slack.com/workspace',
    icon: '💬',
    workspace: 'Work',
    status: 'suspended',
    lastAccessed: '15 min ago',
    memoryUsage: '12.5 MB',
    tags: ['Communication', 'Team'],
    isPinned: false,
    archiveTime: '2h'
  },
  {
    id: 'tab4',
    name: 'Linear Project Issues',
    url: 'linear.app/team/issues',
    icon: '📋',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '8 min ago',
    memoryUsage: '28.3 MB',
    tags: ['Development', 'Planning', 'Issues'],
    isPinned: false,
    archiveTime: '4d'
  },
  {
    id: 'tab5',
    name: 'Notion Documentation',
    url: 'notion.so/docs',
    icon: '📝',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '12 min ago',
    memoryUsage: '21.7 MB',
    tags: ['Documentation', 'Notes'],
    isPinned: true,
    archiveTime: '7d'
  },
  {
    id: 'tab6',
    name: 'Chrome DevTools',
    url: 'devtools://devtools',
    icon: '🔧',
    workspace: 'Work',
    status: 'suspended',
    lastAccessed: '20 min ago',
    memoryUsage: '15.4 MB',
    tags: ['Development', 'Debug'],
    isPinned: false,
    archiveTime: '1h'
  },
  {
    id: 'tab7',
    name: 'VS Code Web',
    url: 'vscode.dev',
    icon: '💻',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '1 min ago',
    memoryUsage: '67.8 MB',
    tags: ['Development', 'Code'],
    isPinned: true,
    archiveTime: '10d'
  },
  {
    id: 'tab8',
    name: 'Stack Overflow',
    url: 'stackoverflow.com/questions',
    icon: '🤔',
    workspace: 'Work',
    status: 'suspended',
    lastAccessed: '25 min ago',
    memoryUsage: '18.9 MB',
    tags: ['Development', 'Help', 'Q&A'],
    isPinned: false,
    archiveTime: 'expired'
  },
  {
    id: 'tab9',
    name: 'Google Docs - Spec',
    url: 'docs.google.com/document',
    icon: '📄',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '18 min ago',
    memoryUsage: '24.1 MB',
    tags: ['Documentation', 'Specs'],
    isPinned: false,
    archiveTime: '6d'
  },
  {
    id: 'tab10',
    name: 'Vercel Dashboard',
    url: 'vercel.com/dashboard',
    icon: '▲',
    workspace: 'Work',
    status: 'suspended',
    lastAccessed: '35 min ago',
    memoryUsage: '19.3 MB',
    tags: ['Deployment', 'DevOps'],
    isPinned: false,
    archiveTime: '30m'
  },
  {
    id: 'tab11',
    name: 'Gmail - Work',
    url: 'gmail.com',
    icon: '📧',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '3 min ago',
    memoryUsage: '41.2 MB',
    tags: ['Communication', 'Email'],
    isPinned: true,
    archiveTime: '14d'
  },
  {
    id: 'tab12',
    name: 'Calendar',
    url: 'calendar.google.com',
    icon: '📅',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '10 min ago',
    memoryUsage: '16.7 MB',
    tags: ['Productivity', 'Schedule'],
    isPinned: false,
    archiveTime: '8d'
  }
];

const mockWorkspaces: Workspace[] = [
  {
    id: '1',
    name: 'Work',
    icon: '💼',
    color: 'border-blue-500',
    tabCount: 8,
    activeTabCount: 5,
    suspendedTabCount: 3,
    status: 'mixed',
    tabs: mockTabs
  },
  {
    id: '2', 
    name: 'Personal',
    icon: '🏠',
    color: 'border-green-500',
    tabCount: 5,
    activeTabCount: 4,
    suspendedTabCount: 1,
    status: 'mixed',
    tabs: [
      {
        id: 'p1',
        name: 'Netflix',
        url: 'netflix.com',
        icon: '🎬',
        workspace: 'Personal',
        status: 'active',
        lastAccessed: '5 min ago',
        memoryUsage: '78.2 MB',
        tags: ['Entertainment', 'Video'],
        isPinned: false,
        archiveTime: '2d'
      },
      {
        id: 'p2',
        name: 'Amazon Shopping',
        url: 'amazon.com',
        icon: '📦',
        workspace: 'Personal',
        status: 'active',
        lastAccessed: '1h ago',
        memoryUsage: '34.1 MB',
        tags: ['Shopping', 'Personal'],
        isPinned: false,
        archiveTime: '1d'
      },
      {
        id: 'p3',
        name: 'Spotify',
        url: 'spotify.com',
        icon: '🎵',
        workspace: 'Personal',
        status: 'active',
        lastAccessed: '10 min ago',
        memoryUsage: '45.7 MB',
        tags: ['Music', 'Entertainment'],
        isPinned: true,
        archiveTime: '7d'
      },
      {
        id: 'p4',
        name: 'Reddit',
        url: 'reddit.com',
        icon: '🔴',
        workspace: 'Personal',
        status: 'suspended',
        lastAccessed: '2h ago',
        memoryUsage: '28.3 MB',
        tags: ['Social', 'News'],
        isPinned: false,
        archiveTime: '4h'
      },
      {
        id: 'p5',
        name: 'Personal Gmail',
        url: 'gmail.com/personal',
        icon: '✉️',
        workspace: 'Personal',
        status: 'active',
        lastAccessed: '30 min ago',
        memoryUsage: '32.9 MB',
        tags: ['Email', 'Personal'],
        isPinned: true,
        archiveTime: '10d'
      }
    ]
  },
  {
    id: '3',
    name: 'Learning',
    icon: '📚',
    color: 'border-purple-500',
    tabCount: 4,
    activeTabCount: 2,
    suspendedTabCount: 2,
    status: 'mixed',
    tabs: [
      {
        id: 'l1',
        name: 'Coursera ML Course',
        url: 'coursera.org/learn/machine-learning',
        icon: '🎓',
        workspace: 'Learning',
        status: 'active',
        lastAccessed: '1h ago',
        memoryUsage: '42.1 MB',
        tags: ['Education', 'ML', 'Course'],
        isPinned: true,
        archiveTime: '5d'
      },
      {
        id: 'l2',
        name: 'MDN Web Docs',
        url: 'developer.mozilla.org',
        icon: '📖',
        workspace: 'Learning',
        status: 'active',
        lastAccessed: '45 min ago',
        memoryUsage: '18.7 MB',
        tags: ['Documentation', 'Web', 'Reference'],
        isPinned: false,
        archiveTime: '3d'
      },
      {
        id: 'l3',
        name: 'React Docs',
        url: 'react.dev',
        icon: '⚛️',
        workspace: 'Learning',
        status: 'suspended',
        lastAccessed: '3h ago',
        memoryUsage: '15.2 MB',
        tags: ['Documentation', 'React', 'Framework'],
        isPinned: false,
        archiveTime: '1d'
      },
      {
        id: 'l4',
        name: 'TypeScript Handbook',
        url: 'typescriptlang.org/docs',
        icon: '📘',
        workspace: 'Learning',
        status: 'suspended',
        lastAccessed: '4h ago',
        memoryUsage: '12.8 MB',
        tags: ['Documentation', 'TypeScript', 'Language'],
        isPinned: false,
        archiveTime: '2h'
      }
    ]
  }
];

const mockQuickAddSites = [
  { name: 'GitHub', icon: '', url: 'github.com' },
  { name: 'Gmail', icon: '', url: 'gmail.com' },
  { name: 'Calendar', icon: '', url: 'calendar.google.com' },
  { name: 'Notion', icon: '', url: 'notion.so' }
];

export default function WorkspaceManagerModal({ 
  isOpen, 
  onClose, 
  workspaces = mockWorkspaces,
  onWorkspaceAction,
  onOpenTabSearch
}: WorkspaceManagerModalProps) {
  const { getEmoji } = useDomainEmoji();
  const [expandedWorkspace, setExpandedWorkspace] = useState<string | null>(null);
  const [showTabMover, setShowTabMover] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTagDialog, setShowTagDialog] = useState(false);
  const [customTagName, setCustomTagName] = useState('');
  const [customTagColor, setCustomTagColor] = useState('#3B82F6'); // Default blue color
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  const [otherWorkspacesExpanded, setOtherWorkspacesExpanded] = useState(false);
  const [expandedOtherWorkspace, setExpandedOtherWorkspace] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'alphabetical' | 'memory' | 'status'>('recent');
  const [filterBy, setFilterBy] = useState<'all' | 'active' | 'suspended' | 'pinned'>('all');
  const [viewMode, setViewMode] = useState<'detailed' | 'compact'>('detailed');
  const [draggedTab, setDraggedTab] = useState<string | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  
  // Business Decision: Manual vs Automatic Sorting
  // When a user manually drags and drops tabs, we disable automatic sorting
  // to preserve their custom arrangement. This gives users full control over
  // tab order while still allowing them to use sorting features when needed.
  const [isManuallyArranged, setIsManuallyArranged] = useState(false);
  const [customTabOrder, setCustomTabOrder] = useState<string[]>([]);
  
  // Command System State
  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [commandSuggestions, setCommandSuggestions] = useState<CommandSuggestion[]>([]);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [selectedTabIds, setSelectedTabIds] = useState<string[]>([]);
  const [showCommandResults, setShowCommandResults] = useState(false);
  const commandInputRef = useRef<HTMLInputElement>(null);
  
  // Assume first workspace is current for demo
  const currentWorkspace = workspaces[0];
  const otherWorkspaces = workspaces.slice(1);
  
  // Command Definitions
  const commands = {
    workspace: {
      aliases: ['workspace', 'w', 'ws'],
      description: 'Manage workspaces',
      subcommands: {
        switch: 'Switch to workspace',
        new: 'Create new workspace', 
        list: 'List all workspaces',
        delete: 'Delete workspace'
      }
    },
    tag: {
      aliases: ['tag', 't'],
      description: 'Tag operations',
      subcommands: {
        assign: 'Assign tag to selected tabs',
        remove: 'Remove tag from selected tabs',
        search: 'Search tabs by tag',
        list: 'List all available tags'
      }
    },
    selected: {
      aliases: ['selected'],
      description: 'Operations on selected tabs',
      subcommands: {
        tag: 'Assign tag to selected tabs',
        close: 'Close selected tabs',
        suspend: 'Suspend selected tabs',
        move: 'Move selected tabs'
      }
    },
    search: {
      aliases: ['search', 's'],
      description: 'Search tabs',
      subcommands: {
        tag: 'Search by tag',
        url: 'Search by URL',
        name: 'Search by name'
      }
    },
    select: {
      aliases: ['select'],
      description: 'Select tabs for bulk operations',
      subcommands: {
        all: 'Select all tabs',
        tag: 'Select by tag',
        domain: 'Select by domain',
        status: 'Select by status',
        memory: 'Select by memory usage'
      }
    },
    action: {
      aliases: ['action', 'do'],
      description: 'Perform action on selected tabs',
      subcommands: {
        close: 'Close selected',
        suspend: 'Suspend selected',
        archive: 'Archive selected',
        pin: 'Pin selected'
      }
    }
  };
  
  // Quick tag shortcuts with descriptions
  const quickTags = [
    { name: 'startup', description: 'Daily startup tabs' },
    { name: 'morning', description: 'Morning routine tabs' },
    { name: 'work', description: 'Work-related tabs' },
    { name: 'research', description: 'Research and learning' },
    { name: 'dev', description: 'Development tools' },
    { name: 'personal', description: 'Personal browsing' },
    { name: 'meeting', description: 'Meeting preparation' },
    { name: 'urgent', description: 'High priority items' }
  ];
  
  // Get all available tags from tabs
  const availableTags = Array.from(new Set(
    currentWorkspace.tabs.flatMap(tab => tab.tags)
  )).sort();
  
  // Filter and sort tabs
  // Business Decision: Respect manual arrangement when user has dragged tabs
  const filteredAndSortedTabs = (() => {
    const filtered = currentWorkspace.tabs.filter(tab => {
      const matchesSearch = tab.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                           tab.url.toLowerCase().includes(searchQuery.toLowerCase()) ||
                           tab.tags.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()));
      
      const matchesFilter = filterBy === 'all' || 
                           (filterBy === 'active' && tab.status === 'active') ||
                           (filterBy === 'suspended' && tab.status === 'suspended') ||
                           (filterBy === 'pinned' && tab.isPinned);
      
      return matchesSearch && matchesFilter;
    });
    
    // If user has manually arranged tabs, preserve that order
    if (isManuallyArranged && customTabOrder.length > 0) {
      // Sort according to custom order, then append any new tabs
      const orderedTabs: Tab[] = [];
      const remainingTabs = [...filtered];
      
      // Add tabs in custom order
      customTabOrder.forEach(tabId => {
        const tabIndex = remainingTabs.findIndex(tab => tab.id === tabId);
        if (tabIndex !== -1) {
          orderedTabs.push(remainingTabs.splice(tabIndex, 1)[0]);
        }
      });
      
      // Add any remaining tabs that weren't in the custom order
      orderedTabs.push(...remainingTabs);
      return orderedTabs;
    }
    
    // Otherwise use automatic sorting
    return filtered.sort((a, b) => {
      switch (sortBy) {
        case 'alphabetical':
          return a.name.localeCompare(b.name);
        case 'memory':
          return parseFloat(b.memoryUsage) - parseFloat(a.memoryUsage);
        case 'status':
          if (a.isPinned !== b.isPinned) return b.isPinned ? 1 : -1;
          return a.status.localeCompare(b.status);
        case 'recent':
        default:
          // Simple mock sorting by lastAccessed
          return parseInt(a.lastAccessed) - parseInt(b.lastAccessed);
      }
    });
  })();

  const handleWorkspaceAction = (action: string, workspaceId: string) => {
    if (onWorkspaceAction) {
      onWorkspaceAction(action, workspaceId);
    } else {
      console.log(`${action} workspace:`, workspaceId);
    }
  };

  const handleDragStart = (e: DragEvent, tabId: string) => {
    setDraggedTab(tabId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tabId);
    
    // Create a custom drag image for better visual feedback
    const dragImage = e.currentTarget.cloneNode(true) as HTMLElement;
    dragImage.style.transform = 'rotate(5deg)';
    dragImage.style.opacity = '0.8';
    document.body.appendChild(dragImage);
    e.dataTransfer.setDragImage(dragImage, 0, 0);
    
    // Clean up the temporary drag image
    setTimeout(() => {
      document.body.removeChild(dragImage);
    }, 0);
  };

  // Reference to auto-scroll timer
  const autoScrollTimerRef = useRef<number | null>(null);

  // Function to handle auto-scrolling based on mouse position
  const handleAutoScroll = (e: DragEvent, container: HTMLElement | null) => {
    if (!container) return;
    
    // Get container dimensions and scroll position
    const rect = container.getBoundingClientRect();
    const scrollTop = container.scrollTop;
    const containerHeight = container.clientHeight;
    
    // Define scroll trigger zones (20% of container height)
    const scrollTriggerSize = Math.max(40, containerHeight * 0.2);
    const mouseY = e.clientY;
    
    // Cancel any existing auto-scroll timer
    if (autoScrollTimerRef.current !== null) {
      window.clearInterval(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
    
    // Check if mouse is in top or bottom scroll trigger zone
    if (mouseY < rect.top + scrollTriggerSize) {
      // Mouse is near top - scroll up
      const scrollSpeed = Math.max(5, (scrollTriggerSize - (mouseY - rect.top)) / 2);
      autoScrollTimerRef.current = window.setInterval(() => {
        container.scrollBy(0, -scrollSpeed);
      }, 16); // ~60fps
    } else if (mouseY > rect.bottom - scrollTriggerSize) {
      // Mouse is near bottom - scroll down
      const scrollSpeed = Math.max(5, (mouseY - (rect.bottom - scrollTriggerSize)) / 2);
      autoScrollTimerRef.current = window.setInterval(() => {
        container.scrollBy(0, scrollSpeed);
      }, 16); // ~60fps
    }
  };

  const handleDragOver = (e: DragEvent, index?: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (typeof index === 'number') {
      setDragOverIndex(index);
    }
    
    // Find the closest scrollable container
    const target = e.currentTarget;
    const scrollableParent = target.closest('.overflow-y-auto');
    
    // Initiate auto-scroll if within a scrollable container
    handleAutoScroll(e, scrollableParent as HTMLElement);
  };
  
  const handleDragLeave = () => {
    setDragOverIndex(null);
    
    // Stop any auto-scrolling when drag leaves
    if (autoScrollTimerRef.current !== null) {
      window.clearInterval(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
  };

  const handleDrop = (e: DragEvent, targetIndex: number) => {
    e.preventDefault();
    setDragOverIndex(null);
    
    if (!draggedTab) return;
    
    const draggedTabIndex = filteredAndSortedTabs.findIndex(tab => tab.id === draggedTab);
    if (draggedTabIndex === -1 || draggedTabIndex === targetIndex) {
      setDraggedTab(null);
      return;
    }
    
    // Business Decision: Enable manual arrangement mode
    // When user drops a tab, we switch to manual arrangement mode
    // This disables automatic sorting to preserve user's custom order
    const newOrder = [...filteredAndSortedTabs];
    const [movedTab] = newOrder.splice(draggedTabIndex, 1);
    newOrder.splice(targetIndex, 0, movedTab);
    
    const newCustomOrder = newOrder.map(tab => tab.id);
    setCustomTabOrder(newCustomOrder);
    setIsManuallyArranged(true);
    setDraggedTab(null);
    
    console.log(`Moved tab ${draggedTab} from position ${draggedTabIndex} to ${targetIndex}`);
    console.log('Manual arrangement enabled - automatic sorting disabled');
  };
  
  // Function to reset to automatic sorting
  const resetToAutomaticSorting = () => {
    setIsManuallyArranged(false);
    setCustomTabOrder([]);
    console.log('Reset to automatic sorting - manual arrangement disabled');
  };

  const handleTabAction = (action: string, tabId: string) => {
    console.log(`${action} tab:`, tabId);
  };

  const handleBulkAction = (action: string) => {
    // Get tabs to act on - either selected tabs or all tabs in current workspace
    const tabsToActOn = selectedTabIds.length > 0 
      ? currentWorkspace.tabs.filter(tab => selectedTabIds.includes(tab.id))
      : [];
    
    switch(action) {
      case 'select-all':
        // If all tabs are already selected, unselect all, otherwise select all
        const allTabIds = currentWorkspace.tabs.map(tab => tab.id);
        const allSelected = allTabIds.length === selectedTabIds.length && 
          allTabIds.every(id => selectedTabIds.includes(id));
        
        if (allSelected) {
          // Unselect all
          setSelectedTabIds([]);
        } else {
          // Select all
          setSelectedTabIds(allTabIds);
        }
        break;
      case 'suspend':
        if (selectedTabIds.length === 0) {
          // If no tabs are selected, show a message
          alert('Please select tabs to suspend');
          return;
        }
        console.log(`Suspending ${tabsToActOn.length} tabs:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would update the tabs' status
        break;
      case 'activate':
        if (selectedTabIds.length === 0) {
          // If no tabs are selected, show a message
          alert('Please select tabs to activate');
          return;
        }
        console.log(`Activating ${tabsToActOn.length} tabs:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would update the tabs' status
        break;
      case 'open-new-window':
        if (selectedTabIds.length === 0) {
          // If no tabs are selected, show a message
          alert('Please select tabs to open in new window');
          return;
        }
        console.log(`Opening ${tabsToActOn.length} tabs in new window:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would open the tabs in a new window
        break;
      case 'move-to-work':
        if (selectedTabIds.length === 0) {
          // If no tabs are selected, show a message
          alert('Please select tabs to move');
          return;
        }
        console.log(`Moving ${tabsToActOn.length} tabs to Work workspace:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would move the tabs to the Work workspace
        break;
      case 'assign-tag-development':
        if (selectedTabIds.length === 0) {
          alert('Please select tabs to tag');
          return;
        }
        console.log(`Assigning 'Development' tag to ${tabsToActOn.length} tabs:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would add the tag to the selected tabs
        break;
      case 'assign-tag-work':
        if (selectedTabIds.length === 0) {
          alert('Please select tabs to tag');
          return;
        }
        console.log(`Assigning 'Work' tag to ${tabsToActOn.length} tabs:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would add the tag to the selected tabs
        break;
      case 'assign-tag-personal':
        if (selectedTabIds.length === 0) {
          alert('Please select tabs to tag');
          return;
        }
        console.log(`Assigning 'Personal' tag to ${tabsToActOn.length} tabs:`, tabsToActOn.map(tab => tab.name));
        // In a real implementation, we would add the tag to the selected tabs
        break;
      case 'assign-tag-custom':
        // Always show the dialog, but provide feedback if no tabs are selected
        setCustomTagName('');
        setShowTagDialog(true);
        // If no tabs are selected, we'll show a message in the dialog
        if (selectedTabIds.length === 0) {
          // We'll handle this in the dialog UI
        }
        break;
      default:
        console.log(`Unknown bulk action: ${action}`);
    }
  };

  const getArchiveTimeColor = (archiveTime: string | undefined) => {
    if (!archiveTime) return 'text-base-content/50';
    if (archiveTime === 'expired') return 'text-error';
    if (archiveTime.includes('m') || archiveTime.includes('h')) return 'text-warning';
    return 'text-base-content/50';
  };

  const getArchiveTimeIcon = (archiveTime: string | undefined) => {
    if (!archiveTime) return '⏰';
    if (archiveTime === 'expired') return '🔴';
    if (archiveTime.includes('m') || archiveTime.includes('h')) return '⚠️';
    return '⏰';
  };

  // Command System Functions
  interface CommandSuggestion {
    command: string;
    description: string;
    type: 'quick-tag' | 'command' | 'subcommand' | 'context';
  }
  
  const generateSuggestions = (input: string): CommandSuggestion[] => {
    if (!input.startsWith('/')) return [];
    
    const command = input.slice(1).toLowerCase();
    const suggestions: CommandSuggestion[] = [];
    
    // Empty command - show helpful starters
    if (command === '') {
      suggestions.push(
        { command: '/tag', description: 'Work with tags', type: 'command' },
        { command: '/ws', description: 'Workspace operations', type: 'command' },
        { command: '/selected', description: 'Actions on selected tabs', type: 'command' },
        { command: '/select', description: 'Select tabs', type: 'command' },
        { command: '/startup', description: 'Quick tag: Daily startup tabs', type: 'quick-tag' },
        { command: '/work', description: 'Quick tag: Work-related tabs', type: 'quick-tag' }
      );
      return suggestions;
    }
    
    // Quick tag shortcuts
    quickTags.forEach(tag => {
      if (tag.name.startsWith(command)) {
        suggestions.push({
          command: `/${tag.name}`,
          description: tag.description,
          type: 'quick-tag'
        });
      }
    });
    
    // Available tags from workspace
    if (command.startsWith('tag ')) {
      const tagPart = command.slice(4);
      availableTags.forEach(tagName => {
        if (tagName.toLowerCase().includes(tagPart)) {
          suggestions.push({
            command: `/tag ${tagName}`,
            description: `Search for tabs with '${tagName}' tag`,
            type: 'context'
          });
        }
      });
    }
    
    // Command suggestions  
    Object.entries(commands).forEach(([cmdName, cmdData]) => {
      cmdData.aliases.forEach(alias => {
        if (alias.startsWith(command)) {
          suggestions.push({
            command: `/${alias}`,
            description: cmdData.description,
            type: 'command'
          });
          
          // Add subcommands if command matches exactly
          if (alias === command) {
            Object.entries(cmdData.subcommands).forEach(([sub, desc]) => {
              suggestions.push({
                command: `/${alias} ${sub}`,
                description: desc,
                type: 'subcommand'
              });
            });
          }
        }
      });
    });
    
    // Workspace names for workspace/ws commands
    if (command.startsWith('workspace ') || command.startsWith('ws ') || command.startsWith('w ')) {
      const parts = command.split(' ');
      const workspacePart = parts[1] || '';
      workspaces.forEach(ws => {
        if (ws.name.toLowerCase().includes(workspacePart)) {
          suggestions.push({
            command: `/${parts[0]} ${ws.name}`,
            description: `Switch to ${ws.name} workspace (${ws.tabCount} tabs)`,
            type: 'context'
          });
        }
      });
    }
    
    // Selected tab operations
    if (command.startsWith('selected ')) {
      const subCmd = command.slice(9);
      if ('tag'.startsWith(subCmd)) {
        availableTags.forEach(tagName => {
          if (tagName.toLowerCase().includes(subCmd.slice(4) || '')) {
            suggestions.push({
              command: `/selected tag ${tagName}`,
              description: `Assign '${tagName}' tag to ${selectedTabIds.length} selected tabs`,
              type: 'context'
            });
          }
        });
        
        // Also suggest new tag creation
        if (subCmd.startsWith('tag ') && subCmd.length > 4) {
          const newTagName = subCmd.slice(4);
          suggestions.push({
            command: `/selected tag ${newTagName}`,
            description: `Create and assign new tag '${newTagName}' to ${selectedTabIds.length} selected tabs`,
            type: 'context'
          });
        }
      }
    }
    
    return suggestions.slice(0, 8); // Limit suggestions
  };

  const executeCommand = (command: string) => {
    const cmd = command.slice(1).toLowerCase();
    const parts = cmd.split(' ');
    
    console.log('Executing command:', cmd, parts);
    
    // Quick tag shortcuts
    const quickTag = quickTags.find(tag => tag.name === cmd);
    if (quickTag) {
      // Search for tabs with this tag
      const matchingTabs = currentWorkspace.tabs.filter(tab => 
        tab.tags.some(tag => tag.toLowerCase().includes(cmd))
      );
      setSelectedTabIds(matchingTabs.map(tab => tab.id));
      setShowCommandResults(true);
      return `Selected ${matchingTabs.length} tabs with tag "${cmd}"`;
    }
    
    // Command processing
    switch (parts[0]) {
      case 'workspace':
      case 'ws':
      case 'w':
        if (parts[1] === 'list') {
          return `Workspaces: ${workspaces.map(w => w.name).join(', ')}`;
        }
        if (parts[1] && parts[1] !== 'list') {
          const wsName = parts.slice(1).join(' ');
          const workspace = workspaces.find(w => w.name.toLowerCase() === wsName.toLowerCase());
          if (workspace) {
            handleWorkspaceAction('switch', workspace.id);
            return `Switched to workspace: ${workspace.name}`;
          }
          return `Workspace "${wsName}" not found`;
        }
        break;
        
      case 'tag':
        if (parts[1] && parts[1] !== 'list') {
          const tagName = parts.slice(1).join(' ');
          const matchingTabs = currentWorkspace.tabs.filter(tab => 
            tab.tags.some(t => t.toLowerCase().includes(tagName.toLowerCase()))
          );
          setSelectedTabIds(matchingTabs.map(tab => tab.id));
          return `Selected ${matchingTabs.length} tabs with "${tagName}" tag`;
        }
        if (parts[1] === 'list') {
          return `Available tags: ${availableTags.join(', ')}`;
        }
        break;
        
      case 'selected':
        if (selectedTabIds.length === 0) {
          return 'No tabs selected. Select tabs first by clicking them or using /select commands.';
        }
        if (parts[1] === 'tag' && parts[2]) {
          const tagName = parts.slice(2).join(' ');
          // In a real implementation, we would assign this tag to selected tabs
          console.log(`Assigning tag '${tagName}' to ${selectedTabIds.length} selected tabs`);
          return `Assigned "${tagName}" tag to ${selectedTabIds.length} selected tabs`;
        }
        if (parts[1] === 'close') {
          const count = selectedTabIds.length;
          setSelectedTabIds([]);
          return `Closed ${count} selected tabs`;
        }
        if (parts[1] === 'suspend') {
          return `Suspended ${selectedTabIds.length} selected tabs`;
        }
        break;
        
      case 'select':
        if (parts[1] === 'all') {
          setSelectedTabIds(currentWorkspace.tabs.map(tab => tab.id));
          return `Selected all ${currentWorkspace.tabs.length} tabs`;
        }
        if (parts[1] === 'tag' && parts[2]) {
          const tag = parts[2];
          const matchingTabs = currentWorkspace.tabs.filter(tab => 
            tab.tags.some(t => t.toLowerCase().includes(tag.toLowerCase()))
          );
          setSelectedTabIds(matchingTabs.map(tab => tab.id));
          return `Selected ${matchingTabs.length} tabs with tag "${tag}"`;
        }
        if (parts[1] === 'domain' && parts[2]) {
          const domain = parts[2];
          const matchingTabs = currentWorkspace.tabs.filter(tab => 
            tab.url.includes(domain)
          );
          setSelectedTabIds(matchingTabs.map(tab => tab.id));
          return `Selected ${matchingTabs.length} tabs from domain "${domain}"`;
        }
        break;
        
      case 'action':
      case 'do':
        if (selectedTabIds.length === 0) {
          return 'No tabs selected. Use /select command first.';
        }
        if (parts[1] === 'close') {
          const count = selectedTabIds.length;
          setSelectedTabIds([]);
          return `Closed ${count} selected tabs`;
        }
        if (parts[1] === 'suspend') {
          return `Suspended ${selectedTabIds.length} selected tabs`;
        }
        break;
        
      case 'search':
      case 's':
        const searchTerm = parts.slice(1).join(' ');
        if (searchTerm) {
          setSearchQuery(searchTerm);
          return `Searching for: "${searchTerm}"`;
        }
        break;
    }
    
    return `Unknown command: ${cmd}`;
  };

  const handleCommandInput = (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setCommandInput(value);
    
    if (value.startsWith('/')) {
      const suggestions = generateSuggestions(value);
      setCommandSuggestions(suggestions);
      setSelectedSuggestion(0);
      setShowCommandResults(false);
    } else {
      setCommandSuggestions([]);
      setShowCommandResults(false);
    }
  };

  const handleCommandKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter') {
      if (commandSuggestions.length > 0 && selectedSuggestion < commandSuggestions.length) {
        // Use selected suggestion
        setCommandInput(commandSuggestions[selectedSuggestion].command);
        setCommandSuggestions([]);
      } else if (commandInput.startsWith('/')) {
        // Execute command
        const result = executeCommand(commandInput);
        setCommandHistory(prev => [commandInput, ...prev.slice(0, 9)]); // Keep last 10
        setCommandInput('');
        setCommandSuggestions([]);
        console.log('Command result:', result);
      }
    } else if (e.key === 'Escape') {
      // Clear command input and exit command mode
      setCommandInput('');
      setCommandSuggestions([]);
      setCommandFocused(false);
      setShowCommandResults(false);
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedSuggestion(prev => 
        prev < commandSuggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedSuggestion(prev => 
        prev > 0 ? prev - 1 : commandSuggestions.length - 1
      );
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (commandSuggestions.length > 0) {
        setCommandInput(commandSuggestions[selectedSuggestion].command);
        setCommandSuggestions([]);
      }
    }
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Command+K or Ctrl+K to focus command bar
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        commandInputRef.current?.focus();
        setCommandFocused(true);
        return;
      }
    };
    
    const keydownHandler = (e: globalThis.KeyboardEvent) => handleKeyDown(e as unknown as ReactKeyboardEvent);
    document.addEventListener('keydown', keydownHandler);
    return () => document.removeEventListener('keydown', keydownHandler);
  }, [commandFocused, commandInput, onClose]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'border-success';
      case 'mixed': return 'border-warning';
      case 'suspended': return 'border-base-300';
      default: return 'border-base-300';
    }
  };

  const handleCreateCustomTag = () => {
    if (!customTagName.trim()) {
      return; // Don't create empty tags
    }
    
    // Get tabs to act on - selected tabs in current workspace
    const tabsToActOn = selectedTabIds.length > 0 
      ? currentWorkspace.tabs.filter(tab => selectedTabIds.includes(tab.id))
      : [];
      
    console.log(`Assigning custom tag '${customTagName}' (color: ${customTagColor}) to ${tabsToActOn.length} tabs:`, tabsToActOn.map(tab => tab.name));
    // In a real implementation, we would add the custom tag to the selected tabs
    
    // Close the dialog
    setShowTagDialog(false);
  };

  const getStatusBadge = (status: string, activeCount: number, suspendedCount: number) => {
    switch (status) {
      case 'active':
        return <span className="badge badge-success badge-sm">All Active</span>;
      case 'mixed':
        return (
          <div className="flex gap-1">
            <span className="badge badge-success badge-xs">{activeCount} active</span>
            <span className="badge badge-warning badge-xs">{suspendedCount} suspended</span>
          </div>
        );
      case 'suspended':
        return <span className="badge badge-outline badge-sm">All Suspended</span>;
      default:
        return null;
    }
  };

  const mainModalRef = useRef<HTMLDivElement>(null);
  const settingsModalRef = useRef<HTMLDivElement>(null);

  // Handle outside click for main modal
  const handleOutsideClick = useCallback((e: MouseEvent) => {
    // If settings modal is open, don't close the main modal
    if (showSettings) return;
    
    // If the click is on the modal backdrop (not on modal content)
    if (mainModalRef.current && e.target === mainModalRef.current) {
      onClose();
    }
  }, [onClose, showSettings]);

  // Handle outside click for settings modal
  const handleSettingsOutsideClick = useCallback((e: MouseEvent) => {
    // If the click is on the modal backdrop (not on modal content)
    if (settingsModalRef.current && e.target === settingsModalRef.current) {
      setShowSettings(false);
    }
  }, []);

  // Add event listeners on mount, remove on unmount
  useEffect(() => {
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      
      // Prevent body scrolling when modal is open
      document.body.style.overflow = 'hidden';
    }
    
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      
      // Restore body scrolling when modal is closed
      document.body.style.overflow = '';
    };
  }, [isOpen, handleOutsideClick]);

  // Add event listeners for settings modal
  useEffect(() => {
    if (showSettings) {
      document.addEventListener('mousedown', handleSettingsOutsideClick);
    }
    
    return () => {
      document.removeEventListener('mousedown', handleSettingsOutsideClick);
    };
  }, [showSettings, handleSettingsOutsideClick]);

  if (!isOpen) return null;

  return (
    <div ref={mainModalRef} className="modal modal-open">
      <div className="modal-box max-w-4xl max-h-[90vh]">
        {/* Command Bar */}
        <div className="mb-4">
          <div className="relative">
            <CommandLineIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-primary" />
            <input
              ref={commandInputRef}
              type="text"
              placeholder="Type / for commands • /tag to work with tags • /selected tag <name> to assign tags • Press / anywhere"
              className={`input input-bordered w-full pl-12 pr-4 ${commandFocused ? 'input-primary' : ''}`}
              value={commandInput}
              onChange={handleCommandInput}
              onKeyDown={handleCommandKeyDown}
              onFocus={() => setCommandFocused(true)}
              onBlur={() => setCommandFocused(false)}
            />
            
            {/* Command Suggestions */}
            {commandSuggestions.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-base-100 border border-base-300 rounded-lg shadow-lg z-50 max-h-64 overflow-y-auto">
                {commandSuggestions.map((suggestion, index) => (
                  <div
                    key={index}
                    className={`px-4 py-3 cursor-pointer flex items-center justify-between gap-2 ${
                      index === selectedSuggestion ? 'bg-primary/10' : 'hover:bg-base-200'
                    }`}
                    onClick={() => {
                      setCommandInput(suggestion.command);
                      setCommandSuggestions([]);
                      commandInputRef.current?.focus();
                    }}
                  >
                    <div className="flex items-center gap-3 flex-1">
                      <span className="font-mono text-sm font-medium">{suggestion.command}</span>
                      <span className="text-sm text-base-content/70">{suggestion.description}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {suggestion.type === 'quick-tag' && (
                        <span className="badge badge-primary badge-xs">quick</span>
                      )}
                      {suggestion.type === 'context' && selectedTabIds.length > 0 && (
                        <span className="badge badge-secondary badge-xs">{selectedTabIds.length}</span>
                      )}
                    </div>
                  </div>
                ))}
                
                {/* Command Help */}
                <div className="border-t border-base-300 p-3 bg-base-50">
                  <div className="text-xs text-base-content/70 space-y-1">
                    <div><kbd className="kbd kbd-xs">Enter</kbd> Execute command</div>
                    <div><kbd className="kbd kbd-xs">Tab</kbd> Complete suggestion</div>
                    <div><kbd className="kbd kbd-xs">↑↓</kbd> Navigate suggestions</div>
                    <div><kbd className="kbd kbd-xs">Esc</kbd> Close • <kbd className="kbd kbd-xs">/</kbd> Open anywhere</div>
                  </div>
                </div>
              </div>
            )}
          </div>
          
          {/* Selected Tabs Indicator */}
          {selectedTabIds.length > 0 && (
            <div className="mt-2 flex items-center gap-2">
              <span className="badge badge-primary">{selectedTabIds.length} selected</span>
              <button 
                className="btn btn-ghost btn-xs"
                onClick={() => setSelectedTabIds([])}
              >
                Clear selection
              </button>
              <div className="text-xs text-base-content/70">
                Use <span className="font-mono">/selected tag startup</span> to assign tags or <span className="font-mono">/action close</span> for bulk actions
              </div>
            </div>
          )}
        </div>

        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold">Workspace Manager</h1>
            <p className="text-sm text-base-content/70">
              Current: {currentWorkspace.name} • {currentWorkspace.tabCount} tabs
            </p>
          </div>
          
          <div className="flex items-center gap-2">
            <button 
              onClick={onOpenTabSearch}
              className="btn btn-primary btn-sm"
            >
              <MagnifyingGlassIcon className="h-4 w-4" />
              Tab Search
            </button>
            
            <button 
              onClick={() => setShowSettings(true)}
              className="btn btn-ghost btn-square btn-sm"
            >
              <Cog6ToothIcon className="h-4 w-4" />
            </button>
            
            <button 
              onClick={onClose}
              className="btn btn-ghost btn-square btn-sm"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content - Current-First Layout */}
        <div className="max-h-[calc(90vh-200px)] overflow-y-auto space-y-6">
          
          {/* CURRENT WORKSPACE SECTION (60% prominence) */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold flex items-center gap-2">
                <span className="text-2xl">{currentWorkspace.icon}</span>
                Current Workspace: {currentWorkspace.name}
                <span className="badge badge-outline">{filteredAndSortedTabs.length} / {currentWorkspace.tabs.length}</span>
              </h2>
              <div className="flex gap-2">
                <button 
                  onClick={() => setViewMode(viewMode === 'detailed' ? 'compact' : 'detailed')}
                  className="btn btn-ghost btn-sm"
                  title={`Switch to ${viewMode === 'detailed' ? 'compact' : 'detailed'} view`}
                >
                  {viewMode === 'detailed' ? <Bars3Icon className="h-4 w-4" /> : <Squares2X2Icon className="h-4 w-4" />}
                </button>
                <div className="dropdown dropdown-end">
                  <button tabIndex={0} className="btn btn-primary btn-sm gap-2">
                    <AdjustmentsHorizontalIcon className="h-4 w-4" />
                    Actions
                    <ChevronDownIcon className="h-3 w-3" />
                  </button>
                  <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-56">
                    <li><a onClick={() => handleBulkAction('select-all')}>
                      {currentWorkspace.tabs.length === selectedTabIds.length && 
                       currentWorkspace.tabs.every(tab => selectedTabIds.includes(tab.id)) ? (
                        <>
                          <XMarkIcon className="h-4 w-4" />
                          Unselect all
                        </>
                      ) : (
                        <>
                          <CheckIcon className="h-4 w-4" />
                          Select all
                        </>
                      )}
                    </a></li>
                    <li><a onClick={() => handleBulkAction('suspend')}>
                      <PauseIcon className="h-4 w-4" />
                      Suspend selected
                    </a></li>
                    <li><a onClick={() => handleBulkAction('activate')}>
                      <PlayIcon className="h-4 w-4" />
                      Activate selected
                    </a></li>
                    <li><a onClick={() => handleBulkAction('open-new-window')}>
                      <EyeIcon className="h-4 w-4" />
                      Open selected in new window
                    </a></li>
                    <li><a onClick={() => handleBulkAction('move-to-work')}>
                      <ArrowsRightLeftIcon className="h-4 w-4" />
                      Move selected to 'Work' workspace
                    </a></li>
                    <li className="menu-title">
                      <span>Assign Tags</span>
                    </li>
                    <li><a onClick={() => handleBulkAction('assign-tag-development')}>
                      <TagIcon className="h-4 w-4" />
                      Development
                    </a></li>
                    <li><a onClick={() => handleBulkAction('assign-tag-work')}>
                      <TagIcon className="h-4 w-4" />
                      Work
                    </a></li>
                    <li><a onClick={() => handleBulkAction('assign-tag-personal')}>
                      <TagIcon className="h-4 w-4" />
                      Personal
                    </a></li>
                    <li><a onClick={() => handleBulkAction('assign-tag-custom')}>
                      <PlusIcon className="h-4 w-4" />
                      Add custom tag...
                    </a></li>
                  </ul>
                </div>
              </div>
            </div>
            
            {/* Manual Arrangement Indicator */}
            {isManuallyArranged && (
              <div className="alert alert-info">
                <div className="flex items-center gap-2">
                  <span className="text-info">📋</span>
                  <div>
                    <div className="font-medium">Manual arrangement active</div>
                    <div className="text-sm opacity-70">
                      Tabs are arranged in your custom order. Drag to reorder or reset to automatic sorting.
                    </div>
                  </div>
                  <button 
                    onClick={resetToAutomaticSorting}
                    className="btn btn-ghost btn-xs"
                    title="Reset to automatic sorting"
                  >
                    Reset
                  </button>
                </div>
              </div>
            )}
            
            {/* Search and Filter Controls */}
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex-1">
                <div className="relative">
                  <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-base-content/50" />
                  <input
                    type="text"
                    placeholder="Search tabs by name, URL, or tags..."
                    className="input input-bordered w-full pl-10"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              
              <div className="flex gap-2">
                <div className="dropdown dropdown-end">
                  <button tabIndex={0} className="btn btn-outline btn-sm gap-2">
                    <FunnelIcon className="h-4 w-4" />
                    {filterBy === 'all' ? 'All' : filterBy === 'active' ? 'Active' : filterBy === 'suspended' ? 'Suspended' : 'Pinned'}
                  </button>
                  <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-32">
                    <li><a onClick={() => setFilterBy('all')} className={filterBy === 'all' ? 'active' : ''}>All</a></li>
                    <li><a onClick={() => setFilterBy('active')} className={filterBy === 'active' ? 'active' : ''}>Active</a></li>
                    <li><a onClick={() => setFilterBy('suspended')} className={filterBy === 'suspended' ? 'active' : ''}>Suspended</a></li>
                    <li><a onClick={() => setFilterBy('pinned')} className={filterBy === 'pinned' ? 'active' : ''}>Pinned</a></li>
                  </ul>
                </div>
                
                <div className="dropdown dropdown-end">
                  <button 
                    tabIndex={0} 
                    className={`btn btn-outline btn-sm gap-2 ${
                      isManuallyArranged ? 'btn-warning' : ''
                    }`}
                    title={isManuallyArranged ? 'Manual arrangement active - drag & drop to reorder' : 'Automatic sorting active'}
                  >
                    <AdjustmentsHorizontalIcon className="h-4 w-4" />
                    {isManuallyArranged ? 'Manual' : 'Sort'}
                  </button>
                  <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-40">
                    {isManuallyArranged && (
                      <li>
                        <a onClick={resetToAutomaticSorting} className="text-warning">
                          ↻ Reset to Auto Sort
                        </a>
                      </li>
                    )}
                    {isManuallyArranged && <li><hr /></li>}
                    <li><a onClick={() => { setSortBy('recent'); resetToAutomaticSorting(); }} className={sortBy === 'recent' && !isManuallyArranged ? 'active' : ''}>Recent</a></li>
                    <li><a onClick={() => { setSortBy('alphabetical'); resetToAutomaticSorting(); }} className={sortBy === 'alphabetical' && !isManuallyArranged ? 'active' : ''}>Alphabetical</a></li>
                    <li><a onClick={() => { setSortBy('memory'); resetToAutomaticSorting(); }} className={sortBy === 'memory' && !isManuallyArranged ? 'active' : ''}>Memory Usage</a></li>
                    <li><a onClick={() => { setSortBy('status'); resetToAutomaticSorting(); }} className={sortBy === 'status' && !isManuallyArranged ? 'active' : ''}>Status</a></li>
                  </ul>
                </div>
              </div>
            </div>
            
            {/* Current Workspace Tab Management */}
            <div className="card bg-base-100 border border-primary/20">
              <div className="card-body p-4">
                {filteredAndSortedTabs.length === 0 ? (
                  <div className="text-center py-8 text-base-content/50">
                    {searchQuery || filterBy !== 'all' ? 'No tabs match your filters' : 'No tabs in this workspace'}
                  </div>
                ) : (
                  <div className={`space-y-2 max-h-96 overflow-y-auto`}>
                    {filteredAndSortedTabs.map((tab, index) => (
                      <div key={tab.id}>
                        {/* Drop zone above tab - larger and easier to target */}
                        <div
                          className={`transition-all duration-200 flex items-center justify-center ${
                            dragOverIndex === index && draggedTab !== tab.id
                              ? 'h-8 bg-primary/20 border-2 border-dashed border-primary rounded-lg mx-2'
                              : 'h-2 hover:h-4'
                          } ${
                            draggedTab && draggedTab !== tab.id ? 'opacity-100' : 'opacity-0'
                          }`}
                          onDragOver={(e) => handleDragOver(e, index)}
                          onDragLeave={handleDragLeave}
                          onDrop={(e) => handleDrop(e, index)}
                        >
                          {dragOverIndex === index && draggedTab !== tab.id && (
                            <span className="text-primary text-xs font-medium">Drop here</span>
                          )}
                        </div>
                        
                        {/* Tab item with improved spacing and drag feedback */}
                        <div 
                          className={`flex items-center justify-between ${viewMode === 'detailed' ? 'p-4' : 'p-3'} rounded-lg transition-all duration-200 cursor-move mx-1 ${
                            draggedTab === tab.id 
                              ? 'opacity-50 scale-95 shadow-lg rotate-2 bg-base-300' 
                              : 'hover:bg-base-300 hover:shadow-md'
                          } ${
                            selectedTabIds.includes(tab.id) 
                              ? 'bg-primary/10 border border-primary/30 shadow-sm' 
                              : 'bg-base-200'
                          } ${
                            draggedTab && draggedTab !== tab.id 
                              ? 'border-2 border-dashed border-base-300' 
                              : ''
                          }`}
                          draggable
                          onDragStart={(e) => handleDragStart(e, tab.id)}
                          onClick={() => {
                            // Prevent click during drag
                            if (draggedTab) return;
                            
                            if (selectedTabIds.includes(tab.id)) {
                              setSelectedTabIds(prev => prev.filter(id => id !== tab.id));
                            } else {
                              setSelectedTabIds(prev => [...prev, tab.id]);
                            }
                          }}
                        >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          {selectedTabIds.includes(tab.id) && (
                            <CheckIcon className="h-4 w-4 text-primary flex-shrink-0" />
                          )}
                          <div className={`${viewMode === 'detailed' ? 'text-lg' : 'text-base'}`}>
                            {tab.icon || getEmoji(tab.url)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className={`font-medium truncate ${viewMode === 'compact' ? 'text-sm' : ''}`}>{tab.name}</div>
                            {viewMode === 'detailed' && (
                              <div className="text-sm text-base-content/70 truncate">{tab.url}</div>
                            )}
                            {viewMode === 'detailed' && tab.tags.length > 0 && (
                              <div className="flex gap-1 mt-1 flex-wrap">
                                {tab.tags.slice(0, 3).map((tag, i) => (
                                  <span key={i} className="badge badge-outline badge-xs">{tag}</span>
                                ))}
                                {tab.tags.length > 3 && (
                                  <span className="badge badge-outline badge-xs">+{tab.tags.length - 3}</span>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {tab.isPinned && <span className="badge badge-primary badge-xs">📌</span>}
                            <span className={`badge badge-xs ${tab.status === 'active' ? 'badge-success' : 'badge-warning'}`}>
                              {tab.status}
                            </span>
                            {viewMode === 'detailed' && tab.archiveTime && (
                              <div className="flex items-center gap-1">
                                <span className={`text-xs ${getArchiveTimeColor(tab.archiveTime)}`}>
                                  {getArchiveTimeIcon(tab.archiveTime)} {tab.archiveTime}
                                </span>
                              </div>
                            )}
                            {viewMode === 'detailed' && (
                              <span className="text-xs text-base-content/50 hidden sm:inline">{tab.memoryUsage}</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 ml-2 flex-shrink-0">
                          <button 
                            className="btn btn-ghost btn-xs btn-square"
                            onClick={() => handleTabAction('pin', tab.id)}
                            title={tab.isPinned ? 'Unpin tab' : 'Pin tab'}
                          >
                            {tab.isPinned ? '📌' : '📍'}
                          </button>
                          <button 
                            className="btn btn-ghost btn-xs btn-square"
                            onClick={() => handleTabAction('suspend', tab.id)}
                            title={tab.status === 'active' ? 'Suspend tab' : 'Activate tab'}
                          >
                            {tab.status === 'active' ? <PauseIcon className="h-3 w-3" /> : <PlayIcon className="h-3 w-3" />}
                          </button>
                          <button 
                            className="btn btn-ghost btn-xs btn-square text-error"
                            onClick={() => handleTabAction('close', tab.id)}
                            title="Close tab"
                          >
                            <XMarkIcon className="h-3 w-3" />
                          </button>
                        </div>
                        </div>
                        
                        {/* Drop zone after last tab - larger and easier to target */}
                        {index === filteredAndSortedTabs.length - 1 && (
                          <div
                            className={`transition-all duration-200 flex items-center justify-center ${
                              dragOverIndex === filteredAndSortedTabs.length && draggedTab
                                ? 'h-8 bg-primary/20 border-2 border-dashed border-primary rounded-lg mx-2'
                                : 'h-2 hover:h-4'
                            } ${
                              draggedTab ? 'opacity-100' : 'opacity-0'
                            }`}
                            onDragOver={(e) => handleDragOver(e, filteredAndSortedTabs.length)}
                            onDragLeave={handleDragLeave}
                            onDrop={(e) => handleDrop(e, filteredAndSortedTabs.length)}
                          >
                            {dragOverIndex === filteredAndSortedTabs.length && draggedTab && (
                              <span className="text-primary text-xs font-medium">Drop at end</span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                    
                    {/* Drop zone for empty list - large and prominent */}
                    {filteredAndSortedTabs.length === 0 && draggedTab && (
                      <div
                        className="h-16 bg-primary/20 border-2 border-dashed border-primary rounded-lg flex items-center justify-center transition-all duration-200 mx-2"
                        onDragOver={(e) => handleDragOver(e, 0)}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => handleDrop(e, 0)}
                      >
                        <div className="text-center">
                          <span className="text-primary text-sm font-medium block">Drop tab here</span>
                          <span className="text-primary text-xs opacity-70">Start arranging your tabs</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* OTHER WORKSPACES SECTION (25% prominence) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-medium">Other Workspaces</h3>
              <button 
                onClick={() => setOtherWorkspacesExpanded(!otherWorkspacesExpanded)}
                className="btn btn-ghost btn-sm"
              >
                {otherWorkspacesExpanded ? (
                  <>
                    <ChevronUpIcon className="h-4 w-4" />
                    Collapse
                  </>
                ) : (
                  <>
                    <ChevronDownIcon className="h-4 w-4" />
                    Expand
                  </>
                )}
              </button>
            </div>
            
            <div className={`grid gap-3 transition-all duration-200 ${
              otherWorkspacesExpanded ? 'grid-cols-1' : 'grid-cols-2'
            }`}>
              {otherWorkspaces.map((workspace) => (
                <div 
                  key={workspace.id} 
                  className={`card bg-base-200 border-l-4 ${workspace.color} hover:shadow-md transition-shadow`}
                >
                  <div className="card-body p-3">
                    <div className="flex items-center justify-between">
                      <div 
                        className="flex items-center gap-2 cursor-pointer flex-1"
                        onClick={() => setExpandedOtherWorkspace(
                          expandedOtherWorkspace === workspace.id ? null : workspace.id
                        )}
                      >
                        <span className="text-lg">{workspace.icon}</span>
                        <div>
                          <h4 className="font-medium flex items-center gap-2">
                            {workspace.name}
                            {expandedOtherWorkspace === workspace.id ? 
                              <ChevronUpIcon className="h-3 w-3" /> : 
                              <ChevronDownIcon className="h-3 w-3" />
                            }
                          </h4>
                          <div className="text-sm text-base-content/70">
                            {workspace.tabCount} tabs
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        {getStatusBadge(workspace.status, workspace.activeTabCount, workspace.suspendedTabCount)}
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleWorkspaceAction('switch', workspace.id);
                          }}
                          className="btn btn-outline btn-xs mt-2"
                        >
                          Switch
                        </button>
                      </div>
                    </div>
                    
                    {/* Expanded Tabs View */}
                    {expandedOtherWorkspace === workspace.id && (
                      <div className="mt-3 pt-3 border-t border-base-300">
                        <div className="space-y-2 max-h-48 overflow-y-auto">
                          {workspace.tabs.map((tab) => (
                            <div 
                              key={tab.id} 
                              className="flex items-center justify-between p-2 bg-base-300 rounded-lg hover:bg-base-100 transition-colors"
                            >
                              <div className="flex items-center gap-2 flex-1 min-w-0">
                                <div className="text-sm">{tab.icon || getEmoji(tab.url)}</div>
                                <div className="flex-1 min-w-0">
                                  <div className="font-medium text-sm truncate">{tab.name}</div>
                                  <div className="text-xs text-base-content/70 truncate">{tab.url}</div>
                                  {tab.tags.length > 0 && (
                                    <div className="flex gap-1 mt-1">
                                      {tab.tags.slice(0, 2).map((tag, i) => (
                                        <span key={i} className="badge badge-outline badge-xs">{tag}</span>
                                      ))}
                                      {tab.tags.length > 2 && (
                                        <span className="badge badge-outline badge-xs">+{tab.tags.length - 2}</span>
                                      )}
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 flex-shrink-0">
                                  {tab.isPinned && <span className="text-xs">📌</span>}
                                  <span className={`badge badge-xs ${tab.status === 'active' ? 'badge-success' : 'badge-warning'}`}>
                                    {tab.status}
                                  </span>
                                  {tab.archiveTime && (
                                    <span className={`text-xs ${getArchiveTimeColor(tab.archiveTime)}`}>
                                      {getArchiveTimeIcon(tab.archiveTime)} {tab.archiveTime}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 ml-2">
                                <button 
                                  className="btn btn-ghost btn-xs btn-square"
                                  onClick={() => handleTabAction('moveToCurrentWorkspace', tab.id)}
                                  title="Move to current workspace"
                                >
                                  ⬆️
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 text-center">
                          <button 
                            className="btn btn-ghost btn-xs"
                            onClick={() => handleWorkspaceAction('switch', workspace.id)}
                          >
                            Switch to {workspace.name}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* QUICK ADD SECTION (15% prominence) */}
          <div className="space-y-3">
            <h3 className="text-lg font-medium">Quick Add to {currentWorkspace.name}</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {mockQuickAddSites.map((site, index) => (
                <button 
                  key={index}
                  className="btn btn-outline btn-sm justify-start"
                  onClick={() => console.log(`Add ${site.name} to current workspace`)}
                >
                  <span className="text-base">{site.icon || getEmoji(site.url)}</span>
                  {site.name}
                </button>
              ))}
            </div>
            <div className="text-center">
              <button className="btn btn-ghost btn-sm">
                <PlusIcon className="h-4 w-4" />
                Add Custom Site
              </button>
            </div>
          </div>
        </div>

        {/* Settings Modal */}
        {showSettings && (
          <div ref={settingsModalRef} className="modal modal-open">
            <div className="modal-box max-w-4xl max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-6">
                <h3 className="font-bold text-xl">Workspace Settings</h3>
                <button 
                  onClick={() => setShowSettings(false)}
                  className="btn btn-ghost btn-square btn-sm"
                >
                  <XMarkIcon className="h-4 w-4" />
                </button>
              </div>
              
              <div className="tabs tabs-bordered mb-6">
                <a className="tab tab-active">Tab Management</a>
                <a className="tab">General</a>
                <a className="tab">Archive Rules</a>
              </div>

              <div className="space-y-6">
                {/* Tab Management Rules */}
                <div className="card bg-base-200">
                  <div className="card-body">
                    <h4 className="font-semibold mb-4 flex items-center gap-2">
                      <Cog6ToothIcon className="h-5 w-5" />
                      Smart Tab Organization
                    </h4>
                    
                    {/* Auto-Grouping Rules */}
                    <div className="space-y-4">
                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Auto-group tabs by domain</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                        <div className="label">
                          <span className="label-text-alt">Automatically group tabs from the same domain together</span>
                        </div>
                      </div>

                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Auto-sort by domain alphabetically</span>
                          <input type="checkbox" className="toggle toggle-primary" />
                        </label>
                      </div>

                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Group by tags</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                        <div className="label">
                          <span className="label-text-alt">Group tabs with similar tags together</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Duplicate Prevention */}
                <div className="card bg-base-200">
                  <div className="card-body">
                    <h4 className="font-semibold mb-4 flex items-center gap-2">
                      <DocumentDuplicateIcon className="h-5 w-5" />
                      Duplicate Tab Prevention
                    </h4>
                    
                    <div className="space-y-4">
                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Prevent duplicate domains</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                        <div className="label">
                          <span className="label-text-alt">Only allow one tab per domain (e.g., one github.com tab)</span>
                        </div>
                      </div>

                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Prevent duplicate exact URLs</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                        <div className="label">
                          <span className="label-text-alt">Only allow one tab per exact URL path</span>
                        </div>
                      </div>

                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Switch to existing tab when duplicate opened</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                        <div className="label">
                          <span className="label-text-alt">Focus existing tab instead of creating duplicate</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Domain-Specific Rules */}
                <div className="card bg-base-200">
                  <div className="card-body">
                    <h4 className="font-semibold mb-4 flex items-center gap-2">
                      <AdjustmentsHorizontalIcon className="h-5 w-5" />
                      Domain-Specific Rules
                    </h4>
                    
                    <div className="space-y-4">
                      <div className="overflow-x-auto">
                        <table className="table table-sm">
                          <thead>
                            <tr>
                              <th>Domain/Pattern</th>
                              <th>Allow Multiple</th>
                              <th>Auto-Group</th>
                              <th>Tags</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td>
                                <div className="flex items-center gap-2">
                                  <span className="text-lg">🔧</span>
                                  <span className="font-medium">github.com</span>
                                </div>
                              </td>
                              <td>
                                <input type="checkbox" className="toggle toggle-xs" />
                              </td>
                              <td>
                                <input type="checkbox" className="toggle toggle-xs" defaultChecked />
                              </td>
                              <td>
                                <div className="flex gap-1">
                                  <span className="badge badge-outline badge-xs">Development</span>
                                  <span className="badge badge-outline badge-xs">Code</span>
                                </div>
                              </td>
                              <td>
                                <button className="btn btn-ghost btn-xs">Edit</button>
                              </td>
                            </tr>
                            <tr>
                              <td>
                                <div className="flex items-center gap-2">
                                  <span className="text-lg">📧</span>
                                  <span className="font-medium">gmail.com</span>
                                </div>
                              </td>
                              <td>
                                <input type="checkbox" className="toggle toggle-xs" defaultChecked />
                              </td>
                              <td>
                                <input type="checkbox" className="toggle toggle-xs" defaultChecked />
                              </td>
                              <td>
                                <div className="flex gap-1">
                                  <span className="badge badge-outline badge-xs">Email</span>
                                  <span className="badge badge-outline badge-xs">Communication</span>
                                </div>
                              </td>
                              <td>
                                <button className="btn btn-ghost btn-xs">Edit</button>
                              </td>
                            </tr>
                            <tr>
                              <td>
                                <div className="flex items-center gap-2">
                                  <span className="text-lg">📝</span>
                                  <span className="font-medium">notion.so</span>
                                </div>
                              </td>
                              <td>
                                <input type="checkbox" className="toggle toggle-xs" />
                              </td>
                              <td>
                                <input type="checkbox" className="toggle toggle-xs" defaultChecked />
                              </td>
                              <td>
                                <div className="flex gap-1">
                                  <span className="badge badge-outline badge-xs">Documentation</span>
                                  <span className="badge badge-outline badge-xs">Notes</span>
                                </div>
                              </td>
                              <td>
                                <button className="btn btn-ghost btn-xs">Edit</button>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      
                      <div className="flex justify-between items-center">
                        <button className="btn btn-outline btn-sm gap-2">
                          <PlusIcon className="h-4 w-4" />
                          Add Domain Rule
                        </button>
                        <div className="text-sm text-base-content/70">
                          Rules apply to current workspace only
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sorting Preferences */}
                <div className="card bg-base-200">
                  <div className="card-body">
                    <h4 className="font-semibold mb-4 flex items-center gap-2">
                      <Bars3Icon className="h-5 w-5" />
                      Auto-Sorting Preferences
                    </h4>
                    
                    <div className="space-y-4">
                      <div className="form-control">
                        <label className="label">
                          <span className="label-text">Primary sorting method</span>
                        </label>
                        <select className="select select-bordered">
                          <option>Manual (no auto-sort)</option>
                          <option selected>Domain grouping</option>
                          <option>Alphabetical by title</option>
                          <option>Last accessed</option>
                          <option>By tags</option>
                          <option>Memory usage</option>
                        </select>
                      </div>

                      <div className="form-control">
                        <label className="label">
                          <span className="label-text">Secondary sorting (within groups)</span>
                        </label>
                        <select className="select select-bordered">
                          <option>None</option>
                          <option selected>Alphabetical</option>
                          <option>Last accessed</option>
                          <option>Memory usage</option>
                        </select>
                      </div>

                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Keep pinned tabs at top</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                {/* General Settings */}
                <div className="card bg-base-200">
                  <div className="card-body">
                    <h4 className="font-semibold mb-4">General Workspace Settings</h4>
                    
                    <div className="space-y-4">
                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Auto-suspend inactive tabs</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                      </div>
                      
                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Show memory usage</span>
                          <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                        </label>
                      </div>
                      
                      <div className="form-control">
                        <label className="label cursor-pointer">
                          <span className="label-text">Sync settings across devices</span>
                          <input type="checkbox" className="toggle toggle-primary" />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              
              <div className="modal-action flex justify-between">
                <div className="flex gap-2">
                  <button className="btn btn-outline">Apply to All Workspaces</button>
                  <button className="btn btn-ghost">Reset to Defaults</button>
                </div>
                <div className="flex gap-2">
                  <button className="btn btn-primary">Save Settings</button>
                  <button 
                    onClick={() => setShowSettings(false)}
                    className="btn"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Custom Tag Dialog */}
      {showTagDialog && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-base-100 rounded-lg shadow-xl p-6 w-96 max-w-full">
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <TagIcon className="h-5 w-5" />
              Create Custom Tag
            </h3>
            
            {selectedTabIds.length === 0 && (
              <div className="alert alert-warning mb-4 text-sm">
                <div>
                  <svg xmlns="http://www.w3.org/2000/svg" className="stroke-current shrink-0 h-4 w-4" fill="none" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                  <span>No tabs selected. Select tabs first or create a tag for future use.</span>
                </div>
              </div>
            )}
            
            <div className="space-y-4">
              <div className="form-control">
                <label className="label">
                  <span className="label-text">Tag Name</span>
                </label>
                <input 
                  type="text" 
                  className="input input-bordered w-full" 
                  value={customTagName}
                  onChange={(e) => setCustomTagName(e.target.value)}
                  placeholder="Enter tag name"
                  autoFocus
                />
              </div>
              
              <div className="form-control">
                <label className="label">
                  <span className="label-text">Tag Color</span>
                </label>
                <div className="flex items-center gap-3">
                  <input 
                    type="color" 
                    className="w-10 h-10 rounded cursor-pointer" 
                    value={customTagColor}
                    onChange={(e) => setCustomTagColor(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    {['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899'].map(color => (
                      <div 
                        key={color}
                        className={`w-6 h-6 rounded-full cursor-pointer ${customTagColor === color ? 'ring-2 ring-primary ring-offset-2' : ''}`}
                        style={{ backgroundColor: color }}
                        onClick={() => setCustomTagColor(color)}
                      />
                    ))}
                  </div>
                </div>
              </div>
              
              <div className="mt-2">
                <div className="badge" style={{ backgroundColor: customTagColor, color: '#fff' }}>
                  {customTagName || 'Tag Preview'}
                </div>
              </div>
            </div>
            
            <div className="modal-action">
              <button 
                className="btn btn-ghost"
                onClick={() => setShowTagDialog(false)}
              >
                Cancel
              </button>
              <button 
                className="btn btn-primary"
                onClick={handleCreateCustomTag}
                disabled={!customTagName.trim()}
              >
                Create Tag
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}