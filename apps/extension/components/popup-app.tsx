import React, { useState } from "react";
import { 
  ExtensionWorkspaceModal, 
  ExtensionTabSearchModal, 
  ExtensionTagManagerModal, 
  ExtensionDeveloperModal 
} from './modals';
import { ThemeSelector } from './theme-selector';
import { 
  Squares2X2Icon,
  MagnifyingGlassIcon,
  TagIcon,
  CommandLineIcon,
  Cog6ToothIcon
} from '@heroicons/react/24/outline';
import { ExtensionService } from '../services/extension-service';

export function PopupApp() {
        const [activeModal, setActiveModal] = useState<string | null>(null);
        const [message, setMessage] = useState("Tag Manager Extension Ready!");

        const openModal = (modalName: string) => {
                setActiveModal(modalName);
        };

        const closeModal = () => {
                setActiveModal(null);
        };

        const handleAction = (action: string, id: string) => {
                console.log(`Action: ${action}, ID: ${id}`);
                setMessage(`${action} performed on ${id}`);
        };

        const handleBulkAction = (action: string, ids: number[]) => {
                console.log(`Bulk Action: ${action}, IDs:`, ids);
                setMessage(`Bulk ${action} performed on ${ids.length} items`);
        };

        // Test message passing with background script using ExtensionService
        const testBackgroundCommunication = async () => {
                try {
                        const response = await ExtensionService.testBackgroundCommunication();
                        console.log('Response from background:', response);
                        if (response.success) {
                                setMessage('✅ Communication with background script successful!');
                        } else {
                                setMessage('❌ Communication failed - check background script');
                        }
                } catch (error) {
                        console.error('Error communicating with background:', error);
                        setMessage('❌ Communication failed - check background script');
                }
        };

        return (
                <div className="w-[400px] min-h-[500px] bg-base-100 p-4">
                        {/* Header */}
                        <div className="border-b border-base-300 pb-4 mb-4 flex justify-between items-start">
                                <div>
                                        <h1 className="text-xl font-bold text-base-content">🏷️ Tag Manager</h1>
                                        <p className="text-sm text-base-content/70">Browser Extension v0.2.0</p>
                                </div>
                                <ThemeSelector />
                        </div>

                        {/* Quick Actions */}
                        <div className="space-y-3 mb-6">
                                <h2 className="text-lg font-semibold text-base-content">Quick Actions</h2>

                                <div className="grid grid-cols-2 gap-2">
                                        <button
                                                onClick={() => openModal('workspace')}
                                                className="btn btn-primary btn-sm flex flex-col gap-1 h-16"
                                        >
                                                <Squares2X2Icon className="w-5 h-5" />
                                                <span className="text-xs">Workspaces</span>
                                        </button>

                                        <button
                                                onClick={() => openModal('search')}
                                                className="btn btn-secondary btn-sm flex flex-col gap-1 h-16"
                                        >
                                                <MagnifyingGlassIcon className="w-5 h-5" />
                                                <span className="text-xs">Search Tabs</span>
                                        </button>

                                        <button
                                                onClick={async () => {
                                                        await ExtensionService.openTagManagerOverlay();
                                                        window.close(); // Close popup to show overlay
                                                }}
                                                className="btn btn-accent btn-sm flex flex-col gap-1 h-16"
                                        >
                                                <TagIcon className="w-5 h-5" />
                                                <span className="text-xs">Tag Manager</span>
                                        </button>

                                        <button
                                                onClick={() => openModal('developer')}
                                                className="btn btn-info btn-sm flex flex-col gap-1 h-16"
                                        >
                                                <CommandLineIcon className="w-5 h-5" />
                                                <span className="text-xs">Dev Mode</span>
                                        </button>
                                </div>
                        </div>

                        {/* Status */}
                        <div className="space-y-3">
                                <div className="alert alert-info">
                                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" className="stroke-current shrink-0 w-6 h-6">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                                        </svg>
                                        <span className="text-sm">{message}</span>
                                </div>

                                {/* Test Controls */}
                                <details className="collapse collapse-arrow bg-base-200">
                                        <summary className="collapse-title text-sm font-medium">
                                                <Cog6ToothIcon className="w-4 h-4 inline mr-2" />
                                                Developer Testing
                                        </summary>
                                        <div className="collapse-content space-y-2 pt-2">
                                                <button
                                                 onClick={testBackgroundCommunication}
                                                 className="btn btn-outline btn-xs w-full"
                                                >
                                                 Test Background
                                                </button>

                                                <button
                                                 onClick={async () => {
                                                 try {
                                                 const tabs = await ExtensionService.getAllTabs();
                                                 const activeTab = tabs.find(tab => tab.active);
                                                 if (activeTab) {
                                                 setMessage(`✅ Current tab: ${activeTab.title}`);
                                                 } else {
                                                 setMessage('❌ No active tab found');
                                                 }
                                                 } catch (error) {
                                                 console.error('Tab API error:', error);
                                                 setMessage('❌ Tab API access failed');
                                                 }
                                                 }}
                                                 className="btn btn-outline btn-xs w-full"
                                                >
                                                 Test Tab API
                                                </button>

                                                <button
                                                 onClick={async () => {
                                                 try {
                                                 const response = await ExtensionService.getExtensionState();
                                                 if (response.success) {
                                                 setMessage('✅ Extension state loaded!');
                                                 } else {
                                                 setMessage('❌ Extension state failed');
                                                 }
                                                 } catch (error) {
                                                 console.error('Storage API error:', error);
                                                 setMessage('❌ Storage API failed');
                                                 }
                                                 }}
                                                 className="btn btn-outline btn-xs w-full"
                                                >
                                                 Test Storage
                                                </button>
                                        </div>
                                </details>

                                {/* Development Status */}
                                <div className="card bg-base-200">
                                        <div className="card-body p-3">
                                                <h3 className="card-title text-sm">Development Status</h3>
                                                <ul className="text-xs space-y-1">
                                                 <li className="flex items-center gap-2">
                                                 <span className="badge badge-success badge-xs"></span>
                                                 WXT Framework configured
                                                 </li>
                                                 <li className="flex items-center gap-2">
                                                 <span className="badge badge-success badge-xs"></span>
                                                 Modal components integrated
                                                 </li>
                                                 <li className="flex items-center gap-2">
                                                 <span className="badge badge-success badge-xs"></span>
                                                 Chrome APIs accessible
                                                 </li>
                                                 <li className="flex items-center gap-2">
                                                 <span className="badge badge-warning badge-xs"></span>
                                                 Backend services connecting
                                                 </li>
                                                </ul>
                                        </div>
                                </div>
                        </div>

                        {/* Modal Instances */}
                        <ExtensionWorkspaceModal
                                isOpen={activeModal === 'workspace'}
                                onClose={closeModal}
                                onWorkspaceAction={handleAction}
                        />

                        <ExtensionTabSearchModal
                                isOpen={activeModal === 'search'}
                                onClose={closeModal}
                                onTabAction={(action, tabId) => handleAction(action, tabId.toString())}
                                onBulkAction={handleBulkAction}
                        />

                        <ExtensionTagManagerModal
                                isOpen={activeModal === 'tags'}
                                onClose={closeModal}
                                onTagAction={handleAction}
                                onTabAction={(action, tabId) => handleAction(action, tabId.toString())}
                                onBulkAction={handleBulkAction}
                        />

                        <ExtensionDeveloperModal
                                isOpen={activeModal === 'developer'}
                                onClose={closeModal}
                                onPathAction={handleAction}
                                onStorageAction={handleAction}
                                onProfileAction={handleAction}
                        />
                </div>
        );
} 
