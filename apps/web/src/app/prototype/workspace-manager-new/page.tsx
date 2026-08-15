'use client';

import { useState } from 'react';
import Link from 'next/link';
import { WorkspaceManagerModal } from '../../../components/modals';

export default function NewWorkspaceManagerPage() {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleOpenTabSearch = () => {
    setIsModalOpen(false);
    // Navigate to tab search - for demo we'll just log
    console.log('Navigate to Tab Search');
    alert('Tab Search would open here - this demonstrates the navigation flow');
  };

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="container mx-auto px-4 max-w-4xl">
        <div className="text-center space-y-8">
          <div>
            <h1 className="text-4xl font-bold text-gray-900 mb-4">
              🗂️ New Workspace Manager
            </h1>
            <p className="text-xl text-gray-600 max-w-2xl mx-auto">
              Current-first design prioritizing active workspace tab management
              with easy access to other workspaces and Tab Search.
            </p>
            <Link href="/prototype/workspace-manager" className="inline-flex mt-3 px-3 py-1 text-sm rounded-full border border-blue-300 text-blue-700 bg-blue-50 hover:bg-blue-100">
              ← Compare to original version
            </Link>
          </div>

          <div className="bg-white rounded-xl shadow-lg p-8">
            <h2 className="text-2xl font-semibold mb-6">New Current-First Layout</h2>
            
            <div className="space-y-6">
              <div className="text-left bg-blue-50 p-4 rounded-lg">
                <h3 className="font-semibold text-blue-900 mb-2">💼 Current: Work Workspace</h3>
                <p className="text-sm text-blue-700">8 tabs • Full tab management with individual controls</p>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-left">
                <div className="bg-green-50 p-4 rounded-lg">
                  <h3 className="font-semibold text-green-900 mb-2">🏠 Personal</h3>
                  <p className="text-sm text-green-700">12 tabs • Click to switch or expand</p>
                </div>
                <div className="bg-purple-50 p-4 rounded-lg">
                  <h3 className="font-semibold text-purple-900 mb-2">📚 Learning</h3>
                  <p className="text-sm text-purple-700">6 tabs • Collapsed secondary view</p>
                </div>
              </div>

              <button 
                onClick={() => setIsModalOpen(true)}
                className="btn btn-primary btn-lg"
              >
                Open New Workspace Manager
              </button>
            </div>
          </div>

          <div className="text-left bg-white rounded-xl shadow-lg p-8">
            <h2 className="text-2xl font-semibold mb-4">Key Improvements</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="font-semibold text-gray-900 mb-2">🎯 Current-First Design</h3>
                <ul className="text-gray-600 space-y-1">
                  <li>• 60% focus on active workspace</li>
                  <li>• Full tab management interface</li>
                  <li>• Individual tab controls (edit, close)</li>
                  <li>• Bulk workspace actions</li>
                </ul>
              </div>
              <div>
                <h3 className="font-semibold text-gray-900 mb-2">⚡ Better Navigation</h3>
                <ul className="text-gray-600 space-y-1">
                  <li>• Prominent Tab Search button</li>
                  <li>• Collapsed other workspaces (25%)</li>
                  <li>• Quick add to current workspace (15%)</li>
                  <li>• Clear task separation</li>
                </ul>
              </div>
            </div>
          </div>

          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-6">
            <h3 className="font-semibold text-yellow-900 mb-2">🔗 Navigation Flow</h3>
            <p className="text-yellow-800">
              Click "Tab Search" in the modal header to see the navigation to the global search experience. 
              This demonstrates the clear separation between workspace management and tab discovery.
            </p>
          </div>
        </div>
      </div>

      <WorkspaceManagerModal 
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onOpenTabSearch={handleOpenTabSearch}
      />
    </div>
  );
}