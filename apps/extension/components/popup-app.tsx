import React, { useState, useEffect } from "react";
import { 
  TagManagerProvider,
  WorkspaceManagerContent, 
  TabSearchContent, 
  TagManagerContent, 
  DeveloperModeContent,
  ThemeSelector
} from '@tag-manager/ui';
import { 
  Squares2X2Icon,
  MagnifyingGlassIcon,
  TagIcon,
  CommandLineIcon,
  Cog6ToothIcon,
  XMarkIcon
} from '@heroicons/react/24/outline';
import { ExtensionService } from '@tag-manager/core';

export function PopupApp() {
        console.log('🏷️ PopupApp Mounting');
        const [activeView, setActiveView] = useState<string | null>(null);
        const [message, setMessage] = useState("Tag Manager Ready");

        const openView = (view: string) => {
                setActiveView(view);
        };

        const closeView = () => {
                setActiveView(null);
        };

        const testBackgroundCommunication = async () => {
                try {
                        const response = await ExtensionService.testBackgroundCommunication();
                        if (response.success) {
                                setMessage('✅ Connection OK');
                        } else {
                                setMessage('❌ Connection Failed');
                        }
                } catch (error) {
                        setMessage('❌ Connection Error');
                }
        };

        return (
                <TagManagerProvider isMock={false}>
                        <div className="w-[450px] h-[600px] bg-base-100 flex flex-col relative overflow-hidden">
                                {activeView ? (
                                        <div className="flex-1 flex flex-col overflow-hidden">
                                                <div className="flex items-center justify-between p-4 border-b border-base-300">
                                                        <h2 className="font-bold capitalize">{activeView.replace('-', ' ')}</h2>
                                                        <button onClick={closeView} className="btn btn-ghost btn-xs btn-circle">
                                                                <XMarkIcon className="w-4 h-4" />
                                                        </button>
                                                </div>
                                                <div className="flex-1 overflow-hidden">
                                                        {activeView === 'workspace' && <WorkspaceManagerContent onClose={closeView} />}
                                                        {activeView === 'search' && <TabSearchContent />}
                                                        {activeView === 'tags' && <TagManagerContent />}
                                                        {activeView === 'developer' && <DeveloperModeContent />}
                                                </div>
                                        </div>
                                ) : (
                                        <div className="p-4 flex-1 flex flex-col">
                                                {/* Header */}
                                                <div className="border-b border-base-300 pb-4 mb-4 flex justify-between items-start">
                                                        <div>
                                                                <h1 className="text-xl font-bold text-base-content">🏷️ Tag Manager</h1>
                                                                <p className="text-sm text-base-content/70">v0.1.0</p>
                                                        </div>
                                                        <ThemeSelector />
                                                </div>

                                                {/* Quick Actions */}
                                                <div className="space-y-3 mb-6">
                                                        <h2 className="text-lg font-semibold text-base-content">Navigation</h2>

                                                        <div className="grid grid-cols-2 gap-2">
                                                                <button
                                                                        onClick={() => openView('workspace')}
                                                                        className="btn btn-primary btn-sm flex flex-col gap-1 h-16"
                                                                >
                                                                        <Squares2X2Icon className="w-5 h-5" />
                                                                        <span className="text-xs">Workspaces</span>
                                                                </button>

                                                                <button
                                                                        onClick={() => openView('search')}
                                                                        className="btn btn-secondary btn-sm flex flex-col gap-1 h-16"
                                                                >
                                                                        <MagnifyingGlassIcon className="w-5 h-5" />
                                                                        <span className="text-xs">Search Tabs</span>
                                                                </button>

                                                                <button
                                                                        onClick={async () => {
                                                                                await ExtensionService.openTagManagerOverlay();
                                                                                window.close();
                                                                        }}
                                                                        className="btn btn-accent btn-sm flex flex-col gap-1 h-16"
                                                                >
                                                                        <TagIcon className="w-5 h-5" />
                                                                        <span className="text-xs">Overlay Manager</span>
                                                                </button>

                                                                <button
                                                                        onClick={() => openView('developer')}
                                                                        className="btn btn-info btn-sm flex flex-col gap-1 h-16"
                                                                >
                                                                        <CommandLineIcon className="w-5 h-5" />
                                                                        <span className="text-xs">Dev Mode</span>
                                                                </button>
                                                        </div>
                                                </div>

                                                {/* Status */}
                                                <div className="space-y-3 mt-auto">
                                                        <div className="alert alert-info py-2">
                                                                <span className="text-xs">{message}</span>
                                                        </div>

                                                        <button
                                                                onClick={testBackgroundCommunication}
                                                                className="btn btn-outline btn-xs w-full"
                                                        >
                                                                Verify Background Connection
                                                        </button>
                                                </div>
                                        </div>
                                )
                        }
                        </div>
                </TagManagerProvider>
        );
}
