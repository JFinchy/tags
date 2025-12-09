import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExtensionTabSearchContent } from '../ExtensionTabSearchContent';
import { ExtensionService } from '../../../../services/extension-service';

// Mock ExtensionService
vi.mock('../../../../services/extension-service', () => ({
  ExtensionService: {
    getAllTabs: vi.fn(),
    getTags: vi.fn(),
    activateTab: vi.fn(),
    closeTabs: vi.fn(),
    suspendTab: vi.fn(),
    pinTab: vi.fn(),
    reloadTab: vi.fn(),
    addTagToTab: vi.fn(),
    createTag: vi.fn(),
    reorderTabs: vi.fn(),
  }
}));

// Mock data
let mockTabsState = [ // Make it mutable
  { id: 1, title: 'Google', url: 'https://google.com', favIconUrl: 'http://icon.com/g.png', pinned: false, active: true, windowId: 1, index: 0, tags: [], status: 'active', lastAccessed: new Date('2025-01-01T12:00:00Z').toISOString() },
  { id: 2, title: 'GitHub', url: 'https://github.com', favIconUrl: 'http://icon.com/gh.png', pinned: false, active: false, windowId: 1, index: 1, tags: ['dev'], status: 'suspended', lastAccessed: new Date('2025-01-01T12:05:00Z').toISOString() },
  { id: 3, title: 'React', url: 'https://react.dev', favIconUrl: 'http://icon.com/r.png', pinned: true, active: false, windowId: 1, index: 2, tags: [], status: 'pinned', lastAccessed: new Date('2025-01-01T12:10:00Z').toISOString() },
  { id: 4, title: 'Apple', url: 'https://apple.com', favIconUrl: 'http://icon.com/a.png', pinned: false, active: false, windowId: 2, index: 0, tags: ['tech'], status: 'active', lastAccessed: new Date('2025-01-01T12:15:00Z').toISOString() },
  { id: 5, title: 'Zebra', url: 'https://zebra.com', favIconUrl: 'http://icon.com/z.png', pinned: false, active: false, windowId: 2, index: 1, tags: [], status: 'suspended', lastAccessed: new Date('2025-01-01T11:55:00Z').toISOString() },
];
const initialMockTabsState = [...mockTabsState]; // To reset in beforeEach

let mockTagsState = [ // Use a mutable array for createTag mock
  { id: 'tag-1', name: 'dev', color: '#FF0000' },
  { id: 'tag-2', name: 'work', color: '#00FF00' },
  { id: 'tag-3', name: 'tech', color: '#0000FF' },
];
const initialMockTagsState = [...mockTagsState]; // To reset in beforeEach

describe('ExtensionTabSearchContent Features', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTagsState = [...initialMockTagsState]; // Reset mockTagsState for each test
    mockTabsState = initialMockTabsState.map(tab => ({ ...tab, tags: [...tab.tags] })); // Deep copy and reset mockTabsState

    (ExtensionService.getAllTabs as any).mockImplementation(() => Promise.resolve(mockTabsState)); // Return current mutable state
    (ExtensionService.getTags as any).mockImplementation(() => Promise.resolve(mockTagsState)); // Return current mutable state
    (ExtensionService.activateTab as any).mockResolvedValue({ success: true });
    (ExtensionService.closeTabs as any).mockResolvedValue({ success: true });
    (ExtensionService.suspendTab as any).mockResolvedValue({ success: true });
    (ExtensionService.pinTab as any).mockResolvedValue({ success: true });
    (ExtensionService.reloadTab as any).mockResolvedValue({ success: true });
    (ExtensionService.addTagToTab as any).mockImplementation(async (tabId: number, tagName: string) => {
        const tab = mockTabsState.find(t => t.id === tabId);
        if (tab && !tab.tags.includes(tagName)) {
            tab.tags.push(tagName);
        }
        return { success: true };
    });
    (ExtensionService.createTag as any).mockImplementation(async (name: string) => {
        const newTag = { id: `tag-${Date.now()}`, name, color: '#CCCCCC' };
        mockTagsState.push(newTag); // Add to mock for subsequent getTags calls
        return { success: true, data: newTag };
    });
  });

  describe('Rendering', () => {
    it('renders loading state initially', async () => {
        let resolveMockPromise: (value: any) => void;
        const mockPromise = new Promise(resolve => { resolveMockPromise = resolve; });
        (ExtensionService.getAllTabs as any).mockImplementationOnce(() => mockPromise);

        render(<ExtensionTabSearchContent />);
        
        expect(screen.getByRole('status')).toBeInTheDocument(); // Spinner is visible

        // Resolve the mock promise to simulate data loading completion
        resolveMockPromise!(mockTabsState); 
        await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument()); // Spinner disappears
        
        expect(screen.getByText('Google')).toBeInTheDocument(); // Tabs are rendered
    });

    it('renders list of tabs after loading', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => {
        expect(screen.getByText('Google')).toBeInTheDocument();
        expect(screen.getByText('GitHub')).toBeInTheDocument();
        expect(screen.getByText('React')).toBeInTheDocument();
      });
    });

    it('renders empty state when no tabs found', async () => {
      (ExtensionService.getAllTabs as any).mockResolvedValue([]);
      render(<ExtensionTabSearchContent />);
      await waitFor(() => {
        expect(screen.getByText('No tabs found.')).toBeInTheDocument();
      });
    });
  });

  describe('Filtering', () => {
    it('filters tabs by text search (title)', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));
      
      const input = screen.getByPlaceholderText(/Type term/i);
      fireEvent.change(input, { target: { value: 'Git' } });
      fireEvent.submit(input.closest('form')!);

      await waitFor(() => {
        expect(screen.getByText('GitHub')).toBeInTheDocument();
        expect(screen.queryByText('Google')).not.toBeInTheDocument();
        expect(screen.queryByText('React')).not.toBeInTheDocument();
      });
    });

    it('supports exclude terms (-term)', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));
      
      const input = screen.getByPlaceholderText(/Type term/i);
      fireEvent.change(input, { target: { value: '-Google' } });
      fireEvent.submit(input.closest('form')!);

      await waitFor(() => {
        // Check for URL to avoid matching the search term badge "Google"
        expect(screen.queryByText('https://google.com')).not.toBeInTheDocument();
        expect(screen.getByText('GitHub')).toBeInTheDocument();
      });
    });

    it('filters tabs by status', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));
      
      const statusSelect = screen.getAllByRole('combobox')[0];
      fireEvent.change(statusSelect, { target: { value: 'suspended' } });

      await waitFor(() => {
        expect(screen.getByText('GitHub')).toBeInTheDocument(); // Status: suspended
        expect(screen.getByText('Zebra')).toBeInTheDocument(); // Status: suspended
        expect(screen.queryByText('Google')).not.toBeInTheDocument(); // Status: active
        expect(screen.queryByText('React')).not.toBeInTheDocument(); // Status: pinned
      });
    });
  });

  describe('Sorting', () => {
    it('sorts by tab order (default)', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const tabTitles = screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent);
      // Expected order based on mockTabs: Google (w1,i0), GitHub (w1,i1), React (w1,i2), Apple (w2,i0), Zebra (w2,i1)
      expect(tabTitles).toEqual(['Google', 'GitHub', 'React', 'Apple', 'Zebra']);
    });

    it('sorts by recent access', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const sortBySelect = screen.getAllByRole('combobox')[1];
      fireEvent.change(sortBySelect, { target: { value: 'recent' } });

      const tabTitles = screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent);
      expect(tabTitles).toEqual(['Apple', 'React', 'GitHub', 'Google', 'Zebra']);
    });

    it('sorts by name (A-Z)', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const sortBySelect = screen.getAllByRole('combobox')[1]; // Sort By is the second select
      fireEvent.change(sortBySelect, { target: { value: 'name' } });

      const tabTitles = screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent);
      expect(tabTitles).toEqual(['Apple', 'GitHub', 'Google', 'React', 'Zebra']);
    });

    it('sorts by order (window/index) when drag mode is enabled', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      // Click the Hand icon to enable drag mode
      const dragModeButton = screen.getByTitle('Manual Reordering (Drag & Drop)');
      fireEvent.click(dragModeButton);

      // Verify sort dropdown is disabled
      const sortBySelect = screen.getAllByRole('combobox')[1]; // Sort By is the second select
      expect(sortBySelect).toBeDisabled();

      const tabTitles = screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent);
      // Expected order based on mockTabs: Google (w1,i0), GitHub (w1,i1), React (w1,i2), Apple (w2,i0), Zebra (w2,i1)
      expect(tabTitles).toEqual(['Google', 'GitHub', 'React', 'Apple', 'Zebra']);
    });
  });

  describe('Selection', () => {
    it('selects a single tab on card click', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleTabCard = screen.getByText('Google').closest('.card-compact') || screen.getByText('Google').closest('.flex.items-center.gap-3') ;
      fireEvent.click(googleTabCard!);

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      expect(googleCheckbox).toBeChecked();
      expect(screen.getByText('1 selected')).toBeInTheDocument();
    });

    it('toggles selection on subsequent card clicks', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleTabCard = screen.getByText('Google').closest('.card-compact') || screen.getByText('Google').closest('.flex.items.center.gap-3');
      fireEvent.click(googleTabCard!); // Select
      expect(screen.getByRole('checkbox', { name: 'Google' })).toBeChecked();

      fireEvent.click(googleTabCard!); // Deselect
      expect(screen.getByRole('checkbox', { name: 'Google' })).not.toBeChecked();
      expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
    });

    it('selects multiple tabs via checkboxes', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      const githubCheckbox = screen.getByRole('checkbox', { name: 'GitHub' });

      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());
      fireEvent.click(githubCheckbox);
      await waitFor(() => expect(screen.getByText('2 selected')).toBeInTheDocument());

      expect(googleCheckbox).toBeChecked();
      expect(githubCheckbox).toBeChecked();
      expect(screen.getByText('2 selected')).toBeInTheDocument();
    });

    it('clears selection via "Clear All" button', async () => {
        render(<ExtensionTabSearchContent />);
        await waitFor(() => screen.getByText('Google'));

        const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
        fireEvent.click(googleCheckbox);
        await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());

        const clearButton = screen.getByRole('button', { name: 'Clear Selected Tabs' });
        fireEvent.click(clearButton);

        await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
        expect(googleCheckbox).not.toBeChecked();
    });
  });

  describe('Tab Actions', () => {
    it('activates a tab on "Focus Tab" button click', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleTabCard = screen.getByText('Google').closest('.card')!;
      const focusButton = within(googleTabCard).getByRole('button', { name: 'Focus Tab' });
      fireEvent.click(focusButton);

      expect(ExtensionService.activateTab).toHaveBeenCalledWith(1); // Google's ID is 1
    });

    it('suspends an active tab on "Suspend" button click', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleTabCard = screen.getByText('Google').closest('.card')!;
      const suspendButton = within(googleTabCard).getByRole('button', { name: 'Suspend Tab' });
      fireEvent.click(suspendButton);

      expect(ExtensionService.suspendTab).toHaveBeenCalledWith(1); // Google's ID is 1
    });

    it('unsuspends a suspended tab on "Unsuspend" button click', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('GitHub'));

      const githubTabCard = screen.getByText('GitHub').closest('.card')!;
      const unsuspendButton = within(githubTabCard).getByRole('button', { name: 'Unsuspend Tab' });
      fireEvent.click(unsuspendButton);

      expect(ExtensionService.activateTab).toHaveBeenCalledWith(2); // GitHub's ID is 2, activate is used to unsuspend
    });

    it('closes a tab on "Close" button click', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleTabCard = screen.getByText('Google').closest('.card')!;
      const closeButton = within(googleTabCard).getByRole('button', { name: 'Close Tab' });
      fireEvent.click(closeButton);

      expect(ExtensionService.closeTabs).toHaveBeenCalledWith([1]);
    });
  });

  describe('Bulk Actions', () => {
    it('shows bulk action bar when tabs are selected', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      expect(screen.queryByText('selected')).not.toBeInTheDocument(); // Bar not visible initially

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());

      expect(screen.getByText('1 selected')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    });

    it('closes multiple selected tabs', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      const githubCheckbox = screen.getByRole('checkbox', { name: 'GitHub' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());
      fireEvent.click(githubCheckbox);
      await waitFor(() => expect(screen.getByText('2 selected')).toBeInTheDocument());

      const closeButton = screen.getByRole('button', { name: 'Close' });
      fireEvent.click(closeButton);
      await waitFor(() => {}); // Wait for the async actions to complete

      expect(ExtensionService.closeTabs).toHaveBeenCalledWith([1, 2]); // Google and GitHub IDs
      expect(ExtensionService.closeTabs).toHaveBeenCalledTimes(1);
      await waitFor(() => {
          expect(ExtensionService.getAllTabs).toHaveBeenCalledTimes(2); // Initial load + after close
          expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
      });
    });

    it('suspends multiple selected tabs', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      const reactCheckbox = screen.getByRole('checkbox', { name: 'React' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());
      fireEvent.click(reactCheckbox);
      await waitFor(() => expect(screen.getByText('2 selected')).toBeInTheDocument());

      const suspendButton = screen.getByRole('button', { name: 'Suspend' });
      fireEvent.click(suspendButton);
      await waitFor(() => {}); // Wait for the async actions to complete

      expect(ExtensionService.suspendTab).toHaveBeenCalledWith(1);
      expect(ExtensionService.suspendTab).toHaveBeenCalledWith(3);
      expect(ExtensionService.suspendTab).toHaveBeenCalledTimes(2);
      await waitFor(() => {
          expect(ExtensionService.getAllTabs).toHaveBeenCalledTimes(2);
          expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
      });
    });

    it('pins/unpins multiple selected tabs', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      const githubCheckbox = screen.getByRole('checkbox', { name: 'GitHub' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());
      fireEvent.click(githubCheckbox);
      await waitFor(() => expect(screen.getByText('2 selected')).toBeInTheDocument());

      const pinButton = screen.getByRole('button', { name: 'Pin/Unpin' });
      fireEvent.click(pinButton);
      await waitFor(() => {}); // Wait for the async actions to complete

      expect(ExtensionService.pinTab).toHaveBeenCalledWith(1, !mockTabsState[0].pinned); // Google ID, toggled pinned
      expect(ExtensionService.pinTab).toHaveBeenCalledWith(2, !mockTabsState[1].pinned); // GitHub ID, toggled pinned
      expect(ExtensionService.pinTab).toHaveBeenCalledTimes(2);
      await waitFor(() => {
          expect(ExtensionService.getAllTabs).toHaveBeenCalledTimes(2);
          expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
      });
    });
  });

  describe('Tagging', () => {
    it('displays tags on tab cards', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('GitHub')); // Wait for tabs to load

      // GitHub tab has 'dev' tag
      const githubCard = screen.getByText('GitHub').closest('.card')!;
      expect(within(githubCard).getByText('dev')).toBeInTheDocument();

      // Apple tab has 'tech' tag
      const appleCard = screen.getByText('Apple').closest('.card')!;
      expect(within(appleCard).getByText('tech')).toBeInTheDocument();
    });

    it('opens tag assignment popover on "Add Tag" click', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());

      const addTagButton = screen.getByRole('button', { name: '+ Add Tag' });
      fireEvent.click(addTagButton);

      await waitFor(() => {
        const popover = screen.getByRole('dialog', { name: 'Tag Assignment Popover' });
        expect(within(popover).getByPlaceholderText('Search or create tag...')).toBeInTheDocument();
        expect(within(popover).getByRole('button', { name: 'dev' })).toBeInTheDocument(); // Existing tag
      });
    });

    it('filters available tags in popover', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());

      const addTagButton = screen.getByRole('button', { name: '+ Add Tag' });
      fireEvent.click(addTagButton);

      const popover = screen.getByRole('dialog', { name: 'Tag Assignment Popover' });
      const searchInput = within(popover).getByPlaceholderText('Search or create tag...');
      fireEvent.change(searchInput, { target: { value: 'dev' } });

      expect(within(popover).getByRole('button', { name: 'dev' })).toBeInTheDocument();
      expect(within(popover).queryByRole('button', { name: 'work' })).not.toBeInTheDocument();
      expect(within(popover).queryByRole('button', { name: 'tech' })).not.toBeInTheDocument();
    });

    it('assigns an existing tag to selected tabs', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());

      const addTagButton = screen.getByRole('button', { name: '+ Add Tag' });
      fireEvent.click(addTagButton);

      const popover = screen.getByRole('dialog', { name: 'Tag Assignment Popover' });
      const devTagOption = within(popover).getByRole('button', { name: 'dev' }); 
      fireEvent.click(devTagOption);
      await waitFor(() => {}); // Wait for async tag assignment

      expect(ExtensionService.addTagToTab).toHaveBeenCalledWith(1, 'dev');
      await waitFor(() => {
        expect(ExtensionService.getAllTabs).toHaveBeenCalledTimes(2); // Initial load + after tag add
      });
    });

    it('creates a new tag if it does not exist', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const googleCheckbox = screen.getByRole('checkbox', { name: 'Google' });
      fireEvent.click(googleCheckbox);
      await waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument());

      const addTagButton = screen.getByRole('button', { name: '+ Add Tag' });
      fireEvent.click(addTagButton);

      // Popover is open
      const popover = screen.getByRole('dialog', { name: 'Tag Assignment Popover' });
      const searchInput = within(popover).getByPlaceholderText('Search or create tag...');
      fireEvent.change(searchInput, { target: { value: 'newTag' } });

      const createButton = within(popover).getByRole('button', { name: 'Create "newTag"' });
      fireEvent.click(createButton);
      await waitFor(() => {}); // Wait for async tag creation and assignment

      expect(ExtensionService.createTag).toHaveBeenCalledWith('newTag');
      expect(ExtensionService.addTagToTab).toHaveBeenCalledWith(1, 'newTag');
      
      await waitFor(() => {
        expect(ExtensionService.getAllTabs).toHaveBeenCalledTimes(2); // Initial load + after tag add
        expect(ExtensionService.getTags).toHaveBeenCalledTimes(2); // Initial load + after createTag -> loadTags
      });

      // Assert that the popover is gone because handleSelect closes it
      expect(screen.queryByRole('dialog', { name: 'Tag Assignment Popover' })).not.toBeInTheDocument();

      // Verify the new tag appears on the Google tab
      const googleTabCard = screen.getByText('Google').closest('.card')!;
      expect(within(googleTabCard).getByText('newTag')).toBeInTheDocument();
    });
  });

  describe('Modal Interaction', () => {
    it.todo('closes modal when clicking outside the dialog content (backdrop)');
  });

  describe('Drag and Drop', () => {
    it('drag handle is not visible initially', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));
      
      const dragHandle = screen.queryByTestId('drag-handle'); 
      expect(dragHandle).not.toBeInTheDocument();
    });

    it('drag handle becomes visible when drag mode is enabled', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const dragModeButton = screen.getByTitle('Manual Reordering (Drag & Drop)');
      fireEvent.click(dragModeButton);
      
      const googleTabCard = screen.getByText('Google').closest('.card') || screen.getByText('Google').closest('.flex.items-center.gap-3') ; // More robust selector
      const dragHandle = within(googleTabCard!).getByTestId('drag-handle'); 
      expect(dragHandle).toBeInTheDocument();
    });

    it('drag handle becomes invisible when a search term is applied while drag mode is enabled', async () => {
      render(<ExtensionTabSearchContent />);
      await waitFor(() => screen.getByText('Google'));

      const dragModeButton = screen.getByTitle('Manual Reordering (Drag & Drop)');
      fireEvent.click(dragModeButton);

      const googleTabCard = screen.getByText('Google').closest('.card') || screen.getByText('Google').closest('.flex.items-center.gap-3');
      const dragHandle = within(googleTabCard!).getByTestId('drag-handle'); 
      expect(dragHandle).toBeInTheDocument();

      const input = screen.getByPlaceholderText(/Type term/i);
      fireEvent.change(input, { target: { value: 'Git' } });
      fireEvent.submit(input.closest('form')!);

      // After applying a filter, drag should be disabled, so handle should disappear
      await waitFor(() => {
        expect(dragHandle).not.toBeInTheDocument(); // Drag handle should be gone
      });
    });

    it.todo('reorders tabs in the list on drag end');
    it.todo('persists new order to extension service');
  });
});