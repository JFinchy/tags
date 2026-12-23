'use client';

import Link from 'next/link';

export default function HomePage() {
  return (
    <div className="container mx-auto px-8 min-h-screen max-w-7xl">
      {/* Hero Section */}
      <div className="flex flex-col gap-16 items-center py-16">
        <div className="text-center space-y-6">
          <h1 className="text-6xl font-bold text-gray-900">Tag Manager</h1>
          <p className="text-xl text-gray-600 max-w-2xl mx-auto">
            A smart tab management system with intelligent grouping, tagging, and organization
            features. Keep your browsing organized and boost your productivity.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-4 mt-8">
          <a
            href="https://chrome.google.com/webstore"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-lg"
          >
            📱 Install Extension
          </a>
          <Link href="/prototype/website-search" className="btn btn-outline btn-lg">
            🔍 Try Prototypes
          </Link>
          <Link href="/internal/modal-demo" className="btn btn-ghost btn-lg">
            🎭 Modal Demo
          </Link>
        </div>
      </div>

      {/* Table of Contents */}
      <div className="flex flex-col gap-8 mt-16">
        <h2 className="text-3xl font-bold text-center text-gray-900 mb-8">
          Development Table of Contents
        </h2>

        {/* Prototype Pages */}
        <div className="mb-12">
          <h3 className="text-2xl font-semibold text-gray-800 mb-6 flex items-center">
            🚧 Prototype Pages
            <span className="ml-3 px-2 py-1 text-xs bg-blue-100 text-blue-700 rounded-full">
              Full Page Implementations
            </span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/prototype/website-search" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">🔍 Tab Search</h3>
                  <p className="text-gray-600">
                    Advanced tab search with include/exclude terms, 3 view modes (detailed, compact,
                    grid), and bulk operations.
                  </p>
                  <div className="mt-3 text-sm text-blue-600">
                    Multi-term search • View modes • Bulk actions
                  </div>
                </div>
              </Link>
            </div>

            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/prototype/tag-manager" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">🏷️ Tag Manager</h3>
                  <p className="text-gray-600">
                    Unified tag management with expandable hierarchy, drag & drop operations, and
                    smart suggestions.
                  </p>
                  <div className="mt-3 text-sm text-blue-600">
                    Expandable hierarchy • Drag & drop • Smart AI
                  </div>
                </div>
              </Link>
            </div>

            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/prototype/workspace-manager" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">
                    🗂️ Workspace Manager
                  </h3>
                  <p className="text-gray-600">
                    Workspace gallery with status indicators, Tab Mover mode, and comprehensive
                    workspace management.
                  </p>
                  <div className="mt-3 text-sm text-blue-600">
                    Gallery view • Tab Mover • Status indicators
                  </div>
                </div>
              </Link>
            </div>

            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/prototype/workspace-manager-new" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">
                    🗂️ Workspace Manager (new)
                  </h3>
                  <p className="text-gray-600">
                    Current-first redesign prioritizing active workspace tab management, with quick
                    access to other workspaces and Tab Search.
                  </p>
                  <div className="mt-3 text-sm text-blue-600">
                    Current-first layout • Compare to original
                  </div>
                </div>
              </Link>
            </div>
          </div>
        </div>

        {/* Internal Tools */}
        <div className="mb-12">
          <h3 className="text-2xl font-semibold text-gray-800 mb-6 flex items-center">
            🔧 Internal Development Tools
            <span className="ml-3 px-2 py-1 text-xs bg-purple-100 text-purple-700 rounded-full">
              Extension Integration
            </span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/internal/modal-demo" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">🎭 Modal Demo</h3>
                  <p className="text-gray-600">
                    Test all components as modals - perfect for browser extension integration and
                    popup testing.
                  </p>
                  <div className="mt-3 text-sm text-purple-600">
                    Extension ready • Modal components • Event logging
                  </div>
                </div>
              </Link>
            </div>

            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/internal/playground" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">
                    🎨 Component Playground
                  </h3>
                  <p className="text-gray-600">
                    UI component library showcase and testing ground for design system components.
                  </p>
                  <div className="mt-3 text-sm text-purple-600">
                    UI components • Design system • Interactive examples
                  </div>
                </div>
              </Link>
            </div>

            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/internal/demo" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">
                    📊 Feature Demo
                  </h3>
                  <p className="text-gray-600">
                    Interactive demonstrations of key features and user workflows for stakeholder
                    presentations.
                  </p>
                  <div className="mt-3 text-sm text-purple-600">
                    Feature showcase • User flows • Stakeholder demos
                  </div>
                </div>
              </Link>
            </div>

            <div className="card bg-base-100 shadow-lg hover:shadow-xl transition-shadow cursor-pointer">
              <Link href="/internal/showcase" className="block">
                <div className="card-body">
                  <h3 className="card-title text-xl font-semibold text-gray-900">
                    ✨ Feature Showcase
                  </h3>
                  <p className="text-gray-600">
                    Highlight reel of completed features and capabilities for marketing and user
                    onboarding.
                  </p>
                  <div className="mt-3 text-sm text-purple-600">
                    Marketing ready • Feature highlights • User onboarding
                  </div>
                </div>
              </Link>
            </div>
          </div>
        </div>

        {/* Quick Navigation */}
        <div className="bg-gradient-to-r from-blue-50 to-purple-50 p-8 rounded-xl border border-blue-200">
          <h3 className="text-xl font-semibold text-gray-800 mb-4">🚀 Quick Navigation</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Link href="/prototype/website-search" className="btn btn-outline btn-sm">
              🔍 Tab Search
            </Link>
            <Link href="/prototype/tag-manager" className="btn btn-outline btn-sm">
              🏷️ Tag Manager
            </Link>
            <Link href="/prototype/workspace-manager" className="btn btn-outline btn-sm">
              🗂️ Workspaces
            </Link>
            <Link href="/internal/modal-demo" className="btn btn-primary btn-sm">
              🎭 Modals
            </Link>
          </div>
        </div>
      </div>

      {/* Feature Overview */}
      <div className="flex flex-col gap-8 mt-16">
        <h2 className="text-3xl font-bold text-center text-gray-900 mb-8">Core Features</h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="card bg-base-100 shadow-lg">
            <div className="card-body">
              <h3 className="card-title text-xl font-semibold text-gray-900">🏷️ Smart Tagging</h3>
              <p className="text-gray-600">
                Automatically categorize and tag your tabs based on content and domain patterns with
                AI assistance.
              </p>
            </div>
          </div>

          <div className="card bg-base-100 shadow-lg">
            <div className="card-body">
              <h3 className="card-title text-xl font-semibold text-gray-900">
                📁 Workspace Management
              </h3>
              <p className="text-gray-600">
                Organize tabs into workspaces for different projects, contexts, or workflows with
                visual status indicators.
              </p>
            </div>
          </div>

          <div className="card bg-base-100 shadow-lg">
            <div className="card-body">
              <h3 className="card-title text-xl font-semibold text-gray-900">⚡ Performance</h3>
              <p className="text-gray-600">
                Suspend inactive tabs automatically to reduce memory usage and improve browser
                performance.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Tech Stack */}
      <div className="flex flex-col gap-4 mt-16 py-8 border-t border-gray-200">
        <h3 className="text-lg font-semibold text-center text-gray-700">
          Built with Modern Technology
        </h3>
        <div className="flex justify-center items-center space-x-8 text-sm text-gray-500">
          <span>⚡ Turborepo</span>
          <span>🚀 Next.js 15</span>
          <span>🎨 Tailwind CSS</span>
          <span>📦 TypeScript</span>
          <span>🧩 WXT</span>
        </div>
      </div>
    </div>
  );
}
