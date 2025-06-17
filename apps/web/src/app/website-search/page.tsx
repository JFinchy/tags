'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MagnifyingGlassIcon, Squares2X2Icon, ListBulletIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline';

interface Website {
  id: string;
  name: string;
  icon: string;
  dataUsage: string;
  tags: string[];
  iconBg?: string;
}

const mockWebsites: Website[] = [
  {
    id: '1',
    name: 'GitHub',
    icon: '🐙',
    dataUsage: '24.4 MB',
    tags: ['Development', 'Reference'],
    iconBg: 'bg-gray-900'
  },
  {
    id: '2',
    name: 'Figma',
    icon: '🎨',
    dataUsage: '97.7 MB',
    tags: ['Design', 'Productivity'],
    iconBg: 'bg-purple-600'
  },
  {
    id: '3',
    name: 'Twitter',
    icon: '🐦',
    dataUsage: '73.2 MB',
    tags: ['Marketing', 'Social Media', 'News'],
    iconBg: 'bg-blue-500'
  },
  {
    id: '4',
    name: 'Notion',
    icon: 'N',
    dataUsage: '48.8 MB',
    tags: ['Productivity'],
    iconBg: 'bg-gray-800'
  },
  {
    id: '5',
    name: 'Netflix',
    icon: 'N',
    dataUsage: '195.3 MB',
    tags: ['Entertainment'],
    iconBg: 'bg-red-600'
  },
  {
    id: '6',
    name: 'The New York Times',
    icon: 'N',
    dataUsage: '36.6 MB',
    tags: ['News'],
    iconBg: 'bg-gray-700'
  }
];

const tagColors: Record<string, string> = {
  'Development': 'badge-accent',
  'Reference': 'badge-neutral',
  'Design': 'badge-secondary',
  'Productivity': 'badge-primary',
  'Marketing': 'badge-warning',
  'Social Media': 'badge-info',
  'News': 'badge-success',
  'Entertainment': 'badge-error'
};

export default function WebsiteSearchPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const filteredWebsites = mockWebsites.filter(website =>
    website.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    website.tags.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  return (
    <div className="min-h-screen bg-base-100">
      {/* Header */}
      <header className="p-6 border-b border-base-300">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-3xl font-bold">Website Search</h1>
            <p className="text-base-content/70 mt-1">Search and manage your websites by tags</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/tag-manager" className="btn btn-ghost btn-square btn-sm" title="Tag Manager">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
              </svg>
            </Link>
            <Link href="/workspace-manager" className="btn btn-ghost btn-square btn-sm" title="Workspace Manager">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
              </svg>
            </Link>
            <button className="btn btn-ghost btn-square btn-sm" title="Toggle Theme">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a8.959 8.959 0 008.354-5.646z" />
              </svg>
            </button>
            <button className="btn btn-ghost btn-square btn-sm" title="Settings">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </button>
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative max-w-2xl">
          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
            <MagnifyingGlassIcon className="h-4 w-4 text-base-content/50" />
          </div>
          <input
            type="text"
            placeholder="Search by name, tag, URL..."
            className="input input-bordered w-full pl-12 pr-4 py-3 text-lg bg-base-200"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </header>

      {/* Main Content */}
      <main className="p-6">
        {/* Section Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-semibold">Related Websites</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setViewMode('grid')}
              className={`btn btn-square btn-sm ${viewMode === 'grid' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <Squares2X2Icon className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`btn btn-square btn-sm ${viewMode === 'list' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <ListBulletIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Website Grid/List */}
        <div className={viewMode === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start' : 'space-y-3'}>
          {filteredWebsites.map((website) => (
            <div key={website.id} className="card bg-base-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="card-body">
                <div className="flex items-start justify-between">
                  <div className="flex items-start gap-4">
                    <div className="checkbox-wrapper">
                      <input type="checkbox" className="checkbox checkbox-sm" />
                    </div>
                    <div className={`w-12 h-12 rounded-lg flex items-center justify-center text-white text-lg font-bold ${website.iconBg || 'bg-gray-600'}`}>
                      {website.icon}
                    </div>
                    <div className="flex-1">
                      <h3 className="font-semibold text-lg">{website.name}</h3>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {website.tags.map((tag) => (
                          <span
                            key={tag}
                            className={`badge badge-sm ${tagColors[tag] || 'badge-neutral'}`}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-base-content/70">{website.dataUsage}</span>
                    <button className="btn btn-ghost btn-square btn-sm">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* No Results */}
        {filteredWebsites.length === 0 && (
          <div className="text-center py-12">
            <div className="text-base-content/50 text-lg">No websites found</div>
            <div className="text-base-content/30 text-sm mt-1">Try adjusting your search query</div>
          </div>
        )}
      </main>

      {/* Floating Action Button */}
      <div className="fixed bottom-6 right-6">
        <button className="btn btn-circle btn-lg btn-primary shadow-lg">
          <PaperAirplaneIcon className="h-6 w-6" />
        </button>
      </div>
    </div>
  );
}