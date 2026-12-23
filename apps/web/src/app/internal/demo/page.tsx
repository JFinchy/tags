'use client';

import { Button, Card, CardContent, CardHeader, Container, Stack } from '@tag-manager/ui';
import type { ChangeEvent } from 'react';
import { useState } from 'react';
import { TagModal } from '../../../components/modals';

export default function DemoPage() {
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Mock data for browser tabs
  const mockTabs = [
    {
      id: '1',
      title: 'GitHub - Tag Manager Repository',
      url: 'https://github.com/tag-manager/repo',
      favicon: 'https://github.com/favicon.ico',
    },
    {
      id: '2',
      title: 'React Documentation',
      url: 'https://react.dev/docs',
      favicon: 'https://react.dev/favicon.ico',
    },
    {
      id: '3',
      title: 'Tailwind CSS - Docs',
      url: 'https://tailwindcss.com/docs',
      favicon: 'https://tailwindcss.com/favicon.ico',
    },
    {
      id: '4',
      title: 'Next.js - The React Framework',
      url: 'https://nextjs.org/docs',
      favicon: 'https://nextjs.org/favicon.ico',
    },
    {
      id: '5',
      title: 'TypeScript Documentation',
      url: 'https://www.typescriptlang.org/docs',
      favicon: 'https://www.typescriptlang.org/favicon.ico',
    },
  ];

  return (
    <Container className="max-w-6xl mx-auto px-4 py-8">
      <Stack className="gap-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gray-900 mb-4">Tag Manager Extension Demo</h1>
          <p className="text-gray-600 max-w-2xl mx-auto">
            This page demonstrates how the Tag Manager extension modal would work in a browser
            environment. Click the button below to open the tag management modal.
          </p>
        </div>

        <div className="flex justify-center">
          <Button
            className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-md text-lg font-medium"
            onClick={() => setIsModalOpen(true)}
          >
            🏷️ Open Tag Manager
          </Button>
        </div>

        <Card className="mt-8 shadow-md">
          <CardHeader>
            <h2 className="text-xl font-semibold text-gray-900">Current Browser Tabs</h2>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {mockTabs.map((tab) => (
                <div
                  key={tab.id}
                  className="flex items-center p-3 border border-gray-200 rounded-md hover:bg-gray-50 transition-colors cursor-pointer"
                  onClick={() => setIsModalOpen(true)}
                >
                  <div className="w-6 h-6 flex-shrink-0 mr-3">
                    <img
                      src={tab.favicon}
                      alt=""
                      className="w-full h-full"
                      onError={(e: React.SyntheticEvent<HTMLImageElement, Event>) => {
                        // Fallback for missing favicons
                        (e.target as HTMLImageElement).src = '/favicon.ico';
                      }}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-medium text-gray-900 truncate">{tab.title}</h3>
                    <p className="text-xs text-gray-500 truncate">{tab.url}</p>
                  </div>
                  <Button
                    className="ml-2 text-gray-600 hover:text-gray-900 text-sm"
                    onClick={(e: React.MouseEvent) => {
                      e.stopPropagation();
                      setIsModalOpen(true);
                    }}
                  >
                    Manage Tags
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="mt-4 shadow-md">
          <CardHeader>
            <h2 className="text-xl font-semibold text-gray-900">Features Preview</h2>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 border border-gray-200 rounded-md">
                <h3 className="text-lg font-medium text-gray-900 mb-2">🏷️ Tag Management</h3>
                <p className="text-gray-600 text-sm">
                  Create, assign, and manage tags for your browser tabs. Organize your browsing
                  experience with custom color-coded tags.
                </p>
              </div>
              <div className="p-4 border border-gray-200 rounded-md">
                <h3 className="text-lg font-medium text-gray-900 mb-2">📁 Workspaces</h3>
                <p className="text-gray-600 text-sm">
                  Group related tabs into workspaces. Switch between different projects or contexts
                  with ease.
                </p>
              </div>
              <div className="p-4 border border-gray-200 rounded-md">
                <h3 className="text-lg font-medium text-gray-900 mb-2">🔍 Quick Search</h3>
                <p className="text-gray-600 text-sm">
                  Find tabs quickly by searching through tags, titles, or URLs. Never lose an
                  important tab again.
                </p>
              </div>
              <div className="p-4 border border-gray-200 rounded-md">
                <h3 className="text-lg font-medium text-gray-900 mb-2">⚡ Performance</h3>
                <p className="text-gray-600 text-sm">
                  Optimize browser performance by automatically suspending inactive tabs based on
                  your preferences.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </Stack>

      {/* Tag Modal */}
      <TagModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </Container>
  );
}
