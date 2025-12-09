import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ExtensionWorkspaceModal from '../ExtensionWorkspaceModal';
import { ExtensionService } from '../../../services/extension-service';

// Mock ExtensionService
vi.mock('../../../services/extension-service', () => ({
  ExtensionService: {
    getAllTabs: vi.fn(),
    activateTab: vi.fn(),
    closeTabs: vi.fn(),
    suspendTab: vi.fn(),
    pinTab: vi.fn(),
    getTags: vi.fn(), // Added getTags mock for ExtensionService in WorkspaceContent
    getTabGroups: vi.fn(),
    groupTabs: vi.fn(),
    updateGroup: vi.fn(),
  }
}));

// Mock Heroicons
vi.mock('@heroicons/react/24/outline', () => ({
  XMarkIcon: () => <span data-testid="icon-close">X</span>,
  PlusIcon: () => <span>+</span>,
  FolderPlusIcon: () => <span>Group</span>, // Add FolderPlusIcon mock
  Cog6ToothIcon: () => <span>Settings</span>,
  TrashIcon: () => <span>Trash</span>,
  PencilIcon: () => <span>Edit</span>,
  PauseIcon: () => <span>Pause</span>,
  PlayIcon: () => <span>Play</span>,
  ArrowsRightLeftIcon: () => <span>Switch</span>,
  EyeIcon: () => <span>View</span>,
  ClipboardDocumentIcon: () => <span>Copy</span>,
  MagnifyingGlassIcon: () => <span>Search</span>,
  ChevronDownIcon: () => <span>Down</span>,
  ChevronUpIcon: () => <span>Up</span>,
  FunnelIcon: () => <span>Filter</span>,
  TagIcon: () => <span>Tag</span>,
  Squares2X2Icon: () => <span>Grid</span>,
  ListBulletIcon: () => <span>ListBullet</span>, // Add ListBulletIcon mock
  HandRaisedIcon: () => <span>HandRaised</span>, // Add HandRaisedIcon mock
}));

// No longer mocking 'webextension-polyfill' directly, as ExtensionService handles it.

describe('ExtensionWorkspaceModal', () => {
  const mockOnClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (ExtensionService.getAllTabs as any).mockResolvedValue([
      { id: 1, title: 'Tab 1', url: 'https://example.com', active: false, pinned: false, windowId: 1, index: 0, favIconUrl: 'icon1.png', tags: [], status: 'active', lastAccessed: new Date().toISOString(), groupId: 1 },
      { id: 2, title: 'Tab 2', url: 'https://google.com', active: true, pinned: true, windowId: 1, index: 1, favIconUrl: 'icon2.png', tags: [], status: 'active', lastAccessed: new Date().toISOString(), groupId: 1 },
    ]);
    (ExtensionService.getTags as any).mockResolvedValue([]); // Mock getTags for workspace content
    (ExtensionService.getTabGroups as any).mockResolvedValue([
      { id: 1, title: 'Test Group', color: 'blue', collapsed: false }
    ]);
    (ExtensionService.groupTabs as any).mockResolvedValue({ success: true, data: 1 });
    (ExtensionService.updateGroup as any).mockResolvedValue({ success: true });
  });

  it('renders nothing when not open', () => {
    render(<ExtensionWorkspaceModal isOpen={false} onClose={mockOnClose} />);
    expect(screen.queryByText('Workspace Manager')).not.toBeInTheDocument();
  });

  it('renders tabs when open', async () => {
    render(<ExtensionWorkspaceModal isOpen={true} onClose={mockOnClose} />);
    
    await waitFor(() => {
      expect(screen.getByText('Tab 1')).toBeInTheDocument();
      expect(screen.getByText('Tab 2')).toBeInTheDocument();
    });
  });

  it('renders tab groups', async () => {
    render(<ExtensionWorkspaceModal isOpen={true} onClose={mockOnClose} />);
    
    await waitFor(() => {
      expect(screen.getByText('Test Group')).toBeInTheDocument();
      expect(screen.getByText('(2 tabs)')).toBeInTheDocument();
    });
  });

  it('filters tabs by search query', async () => {
    render(<ExtensionWorkspaceModal isOpen={true} onClose={mockOnClose} />);
    
    await waitFor(() => {
      expect(screen.getByText('Tab 1')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText('Search tabs...');
    fireEvent.change(searchInput, { target: { value: 'google' } });

    expect(screen.queryByText('Tab 1')).not.toBeInTheDocument();
    expect(screen.getByText('Tab 2')).toBeInTheDocument();
  });

  it('closes modal on close button click', async () => {
    render(<ExtensionWorkspaceModal isOpen={true} onClose={mockOnClose} />);
    
    const closeButton = screen.getByRole('button', { name: 'X' }); 
    fireEvent.click(closeButton);
    
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });
});