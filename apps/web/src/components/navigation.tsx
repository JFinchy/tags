'use client';

import { Button } from '@tag-manager/ui';
import Link from 'next/link';
import { useAuth } from '../contexts/AuthContext';

export function Navigation() {
  const { user, isAuthenticated, signOut } = useAuth();
  return (
    <nav className="border-b border-gray-200 bg-white">
      <div className="container mx-auto px-4 max-w-7xl">
        <div className="flex items-center justify-between h-16">
          <div className="flex items-center space-x-8">
            <Link href="/" className="flex items-center space-x-2">
              <div className="w-8 h-8 bg-primary rounded-lg flex items-center justify-center">
                <span className="text-white font-bold text-sm">TM</span>
              </div>
              <span className="text-xl font-semibold text-gray-900">Tag Manager</span>
            </Link>

            <div className="hidden md:flex items-center space-x-6">
              <div className="dropdown dropdown-hover">
                <div
                  tabIndex={0}
                  role="button"
                  className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
                >
                  Prototypes
                </div>
                <ul
                  tabIndex={0}
                  className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-56"
                >
                  <li>
                    <Link href="/prototype/website-search">🔍 Tab Search</Link>
                  </li>
                  <li>
                    <Link href="/prototype/tag-manager">🏷️ Tag Manager</Link>
                  </li>
                  <li>
                    <Link href="/prototype/workspace-manager">🗂️ Workspace Manager</Link>
                  </li>
                  <li>
                    <Link href="/prototype/workspace-manager-new">🗂️ Workspace Manager (new)</Link>
                  </li>
                  <li>
                    <Link href="/prototype/auth">🔐 Authentication</Link>
                  </li>
                </ul>
              </div>
              <div className="dropdown dropdown-hover">
                <div
                  tabIndex={0}
                  role="button"
                  className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
                >
                  Internal
                </div>
                <ul
                  tabIndex={0}
                  className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52"
                >
                  <li>
                    <Link href="/internal/modal-demo">🎭 Modal Demo</Link>
                  </li>
                  <li>
                    <Link href="/internal/playground">🎨 Components</Link>
                  </li>
                  <li>
                    <Link href="/internal/demo">📊 Feature Demo</Link>
                  </li>
                  <li>
                    <Link href="/internal/showcase">✨ Showcase</Link>
                  </li>
                  <li>
                    <Link href="/developer-mode">💻 Developer Mode</Link>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-4">
            <button className="btn btn-outline btn-sm">Install Extension</button>

            {isAuthenticated ? (
              <div className="dropdown dropdown-end">
                <div tabIndex={0} role="button" className="btn btn-primary btn-sm gap-2">
                  <div className="avatar">
                    <div className="w-6 rounded-full">
                      <img
                        src={
                          user?.avatar || 'https://api.dicebear.com/7.x/avataaars/svg?seed=default'
                        }
                        alt="Profile"
                      />
                    </div>
                  </div>
                  <span className="hidden md:inline">{user?.name}</span>
                </div>
                <ul
                  tabIndex={0}
                  className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52"
                >
                  <li>
                    <Link href="/prototype/profile">Profile Settings</Link>
                  </li>
                  <li>
                    <button onClick={() => signOut()}>Sign Out</button>
                  </li>
                </ul>
              </div>
            ) : (
              <Link href="/prototype/auth">
                <Button variant="primary" size="sm">
                  Sign In
                </Button>
              </Link>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
