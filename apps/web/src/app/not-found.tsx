'use client';

import {
  ArrowPathIcon,
  ExclamationTriangleIcon,
  FolderIcon,
  HomeIcon,
  MagnifyingGlassIcon,
  TagIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export default function NotFound() {
  const [tabCount, setTabCount] = useState(47);
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    // Simulate browser tab counter
    const interval = setInterval(() => {
      setTabCount((prev) => Math.max(1, prev + Math.floor(Math.random() * 3) - 1));
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  const handleSearch = () => {
    setIsSearching(true);
    setTimeout(() => {
      setIsSearching(false);
      // Simulate no results found
    }, 1500);
  };

  const quickLinks = [
    {
      name: 'Tab Search',
      href: '/prototype/website-search',
      icon: '🔍',
      description: 'Find your lost tabs',
    },
    {
      name: 'Workspace Manager',
      href: '/prototype/workspace-manager',
      icon: '🗂️',
      description: 'Organize your chaos',
    },
    {
      name: 'Tag Manager',
      href: '/prototype/tag-manager',
      icon: '🏷️',
      description: 'Label everything',
    },
    {
      name: 'Modal Demo',
      href: '/internal/modal-demo',
      icon: '🎭',
      description: 'Extension testing',
    },
  ];

  const funFacts = [
    'The average user has 23 tabs open right now',
    "You've probably forgotten about 12 tabs today",
    'That YouTube video from 3 weeks ago is still open somewhere',
    'Your browser is probably using 4GB of RAM for those tabs',
  ];

  const [currentFact, setCurrentFact] = useState(0);

  useEffect(() => {
    const factInterval = setInterval(() => {
      setCurrentFact((prev) => (prev + 1) % funFacts.length);
    }, 3000);
    return () => clearInterval(factInterval);
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-purple-50">
      {/* Floating Browser Chrome */}
      <div className="absolute top-8 left-8 bg-white rounded-lg shadow-lg p-4 border border-gray-200">
        <div className="flex items-center gap-2 mb-2">
          <div className="w-3 h-3 bg-red-400 rounded-full"></div>
          <div className="w-3 h-3 bg-yellow-400 rounded-full"></div>
          <div className="w-3 h-3 bg-green-400 rounded-full"></div>
          <div className="text-xs text-gray-500 ml-2">Browser</div>
        </div>
        <div className="text-sm text-gray-700">
          <span className="font-mono">Tabs open: </span>
          <span className="font-bold text-red-500 animate-pulse">{tabCount}</span>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex items-center justify-center min-h-screen p-8">
        <div className="max-w-4xl mx-auto text-center">
          {/* Big 404 with Tab Theme */}
          <div className="mb-8">
            <div className="relative inline-block">
              <div className="text-9xl font-bold text-gray-200 select-none">404</div>
              <div className="absolute top-4 left-4 transform -rotate-12">
                <div className="bg-white border-2 border-gray-300 rounded-t-lg px-4 py-2 shadow-lg">
                  <div className="text-sm text-gray-600">📄 Page Not Found</div>
                  <div className="w-2 h-2 bg-red-500 rounded-full absolute -right-1 -top-1"></div>
                </div>
              </div>
              <div className="absolute top-8 right-8 transform rotate-12">
                <div className="bg-white border-2 border-gray-300 rounded-t-lg px-4 py-2 shadow-lg">
                  <div className="text-sm text-gray-600">❌ Tab Closed</div>
                  <div className="w-2 h-2 bg-gray-400 rounded-full absolute -right-1 -top-1"></div>
                </div>
              </div>
            </div>
          </div>

          {/* Error Message */}
          <div className="mb-8">
            <h1 className="text-4xl font-bold text-gray-900 mb-4">
              Oops! This tab got lost in the void
            </h1>
            <p className="text-xl text-gray-600 mb-6 max-w-2xl mx-auto">
              Looks like this page wandered off into one of those forgotten browser tabs. Don't
              worry, we've all been there with 47 tabs open and no idea where anything is.
            </p>
          </div>

          {/* Fun Search Simulation */}
          <div className="bg-white rounded-xl shadow-lg p-6 mb-8 max-w-md mx-auto">
            <div className="flex items-center gap-3 mb-4">
              <MagnifyingGlassIcon className="h-5 w-5 text-gray-400" />
              <input
                type="text"
                placeholder="Search all 47 tabs..."
                className="flex-1 border-0 focus:ring-0 text-sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && handleSearch()}
              />
              <button
                onClick={handleSearch}
                disabled={isSearching}
                className={`btn btn-sm ${isSearching ? 'btn-disabled loading' : 'btn-primary'}`}
              >
                {isSearching ? 'Searching...' : 'Search'}
              </button>
            </div>
            {isSearching && (
              <div className="text-sm text-gray-500 animate-pulse">
                Searching through your tab collection...
              </div>
            )}
          </div>

          {/* Fun Fact */}
          <div className="bg-gradient-to-r from-purple-100 to-blue-100 rounded-lg p-4 mb-8 max-w-lg mx-auto">
            <div className="flex items-center gap-2 mb-2">
              <div className="w-2 h-2 bg-purple-500 rounded-full animate-pulse"></div>
              <span className="text-sm font-medium text-purple-800">
                Tab Fact #{currentFact + 1}
              </span>
            </div>
            <p className="text-sm text-purple-700 transition-all duration-500">
              {funFacts[currentFact]}
            </p>
          </div>

          {/* Quick Navigation */}
          <div className="mb-8">
            <h2 className="text-xl font-semibold text-gray-800 mb-4">
              Find what you're looking for:
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {quickLinks.map((link) => (
                <Link
                  key={link.name}
                  href={link.href}
                  className="group bg-white rounded-lg border border-gray-200 p-4 hover:shadow-md hover:border-primary-300 transition-all duration-200"
                >
                  <div className="text-2xl mb-2 group-hover:scale-110 transition-transform">
                    {link.icon}
                  </div>
                  <div className="font-medium text-gray-900 group-hover:text-primary-600">
                    {link.name}
                  </div>
                  <div className="text-sm text-gray-500 mt-1">{link.description}</div>
                </Link>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
            <Link href="/" className="btn btn-primary btn-lg gap-2 group">
              <HomeIcon className="h-5 w-5 group-hover:scale-110 transition-transform" />
              Go Home
            </Link>

            <button
              onClick={() => window.history.back()}
              className="btn btn-outline btn-lg gap-2 group"
            >
              <ArrowPathIcon className="h-5 w-5 group-hover:-rotate-180 transition-transform duration-300" />
              Go Back
            </button>

            <Link href="/prototype/website-search" className="btn btn-ghost btn-lg gap-2 group">
              <TagIcon className="h-5 w-5 group-hover:rotate-12 transition-transform" />
              Search Tabs
            </Link>
          </div>

          {/* Easter Egg */}
          <div className="mt-12 text-center">
            <p className="text-xs text-gray-400 mb-2">
              Pro tip: Close some of those {tabCount} tabs 😉
            </p>
            <div className="inline-flex items-center gap-1 text-xs text-gray-300">
              <span>Made with</span>
              <span className="text-red-400 animate-pulse">♥</span>
              <span>by tab hoarders, for tab hoarders</span>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Tabs Animation */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        {[...Array(6)].map((_, i) => (
          <div
            key={i}
            className="absolute bg-white border border-gray-200 rounded-t-lg px-3 py-1 shadow-sm text-xs text-gray-600 animate-bounce"
            style={{
              left: `${Math.random() * 100}%`,
              top: `${Math.random() * 100}%`,
              animationDelay: `${i * 0.5}s`,
              animationDuration: `${3 + Math.random() * 2}s`,
            }}
          >
            {['📊 Analytics', '🎵 Music', '📧 Email', '📚 Docs', '🛒 Shopping', '📰 News'][i]}
          </div>
        ))}
      </div>
    </div>
  );
}
