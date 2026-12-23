'use client';

import { Badge, Button, Card, CardBody, CardTitle, Container, Stack } from '@tag-manager/ui';
import * as React from 'react';

export default function PlaygroundPage() {
  const [currentTheme, setCurrentTheme] = React.useState<string>('forest');
  const [selectedVariant, setSelectedVariant] = React.useState<string>('navigation');

  // Update the data-theme attribute when theme changes
  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', currentTheme);
  }, [currentTheme]);

  const variants = [
    { id: 'navigation', name: 'Navigation & Headers', icon: '🧭' },
    { id: 'hero', name: 'Hero Sections', icon: '🚀' },
    { id: 'cards', name: 'Card Layouts', icon: '🗃️' },
    { id: 'forms', name: 'Forms & Inputs', icon: '📝' },
    { id: 'dashboard', name: 'Dashboard & Stats', icon: '📊' },
    { id: 'tags', name: 'Tag Manager UI', icon: '🏷️' },
  ];

  const NavigationVariants = () => (
    <Stack direction="vertical" gap="xl">
      {/* Variant 1: Simple Navigation */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Simple Navigation Bar</CardTitle>
          <div className="navbar bg-base-100 border border-base-300 rounded-lg">
            <div className="navbar-start">
              <div className="dropdown">
                <div tabIndex={0} role="button" className="btn btn-ghost lg:hidden">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M4 6h16M4 12h8m-8 6h16"
                    ></path>
                  </svg>
                </div>
                <ul
                  tabIndex={0}
                  className="menu menu-sm dropdown-content mt-3 z-[1] p-2 shadow bg-base-100 rounded-box w-52"
                >
                  <li>
                    <a>Home</a>
                  </li>
                  <li>
                    <a>About</a>
                  </li>
                  <li>
                    <a>Services</a>
                  </li>
                  <li>
                    <a>Contact</a>
                  </li>
                </ul>
              </div>
              <a className="btn btn-ghost text-xl">TagManager</a>
            </div>
            <div className="navbar-center hidden lg:flex">
              <ul className="menu menu-horizontal px-1">
                <li>
                  <a>Home</a>
                </li>
                <li>
                  <a>About</a>
                </li>
                <li>
                  <a>Services</a>
                </li>
                <li>
                  <a>Contact</a>
                </li>
              </ul>
            </div>
            <div className="navbar-end">
              <Button size="sm" color="primary">
                Sign In
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Variant 2: Navigation with Actions */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Navigation with Search & Actions</CardTitle>
          <div className="navbar bg-primary text-primary-content rounded-lg">
            <div className="navbar-start">
              <a className="btn btn-ghost text-xl">🏷️ TagManager</a>
            </div>
            <div className="navbar-center">
              <div className="form-control">
                <input
                  type="text"
                  placeholder="Search tags..."
                  className="input input-bordered input-sm w-64"
                />
              </div>
            </div>
            <div className="navbar-end space-x-2">
              <Button
                size="sm"
                variant="ghost"
                className="text-primary-content hover:bg-primary-focus"
              >
                <Badge className="mr-2 badge-error">3</Badge>
                Notifications
              </Button>
              <div className="dropdown dropdown-end">
                <div tabIndex={0} role="button" className="btn btn-ghost btn-circle avatar">
                  <div className="w-8 rounded-full bg-primary-focus flex items-center justify-center">
                    <span className="text-sm">U</span>
                  </div>
                </div>
                <ul
                  tabIndex={0}
                  className="mt-3 z-[1] p-2 shadow menu menu-sm dropdown-content bg-base-100 text-base-content rounded-box w-52"
                >
                  <li>
                    <a>Profile</a>
                  </li>
                  <li>
                    <a>Settings</a>
                  </li>
                  <li>
                    <a>Logout</a>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Variant 3: Sidebar Navigation */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Sidebar Navigation Layout</CardTitle>
          <div className="flex h-64 border border-base-300 rounded-lg overflow-hidden">
            <div className="w-64 bg-base-200 p-4">
              <h3 className="font-semibold mb-4">Tag Manager</h3>
              <ul className="menu">
                <li>
                  <a className="active">🏠 Dashboard</a>
                </li>
                <li>
                  <a>🏷️ Tags</a>
                </li>
                <li>
                  <a>📂 Collections</a>
                </li>
                <li>
                  <a>⚙️ Settings</a>
                </li>
                <li>
                  <a>📊 Analytics</a>
                </li>
              </ul>
            </div>
            <div className="flex-1 p-6 bg-base-100">
              <h2 className="text-xl font-semibold mb-2">Dashboard</h2>
              <p className="text-base-content/70">Main content area with navigation sidebar</p>
            </div>
          </div>
        </CardBody>
      </Card>
    </Stack>
  );

  const HeroVariants = () => (
    <Stack direction="vertical" gap="xl">
      {/* Variant 1: Centered Hero */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Centered Hero Section</CardTitle>
          <div className="hero min-h-64 bg-gradient-to-r from-primary to-secondary rounded-lg">
            <div className="hero-content text-center text-primary-content">
              <div className="max-w-md">
                <h1 className="mb-5 text-5xl font-bold">Organize Your Tabs</h1>
                <p className="mb-5">
                  Smart tag management for better browsing experience. Group, organize, and find
                  your tabs instantly.
                </p>
                <Button color="accent" size="lg">
                  Get Started
                </Button>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Variant 2: Split Hero */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Split Hero with Image</CardTitle>
          <div className="hero min-h-64 bg-base-200 rounded-lg">
            <div className="hero-content flex-col lg:flex-row-reverse">
              <div className="flex-1 bg-base-300 rounded-lg h-48 flex items-center justify-center">
                <span className="text-6xl">🏷️</span>
              </div>
              <div className="flex-1">
                <h1 className="text-4xl font-bold">Smart Tab Management</h1>
                <p className="py-6">
                  Automatically categorize and organize your browser tabs with intelligent tagging.
                  Never lose track of important pages again.
                </p>
                <div className="flex gap-2">
                  <Button color="primary">Download Extension</Button>
                  <Button variant="outline">Learn More</Button>
                </div>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Variant 3: Feature Hero */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Feature-Rich Hero</CardTitle>
          <div className="hero min-h-64 bg-neutral text-neutral-content rounded-lg">
            <div className="hero-content text-center">
              <div className="max-w-2xl">
                <div className="flex justify-center mb-4">
                  <Badge className="text-lg px-4 py-2 badge-accent">New Version 2.0</Badge>
                </div>
                <h1 className="mb-5 text-4xl font-bold">Tag Manager Pro</h1>
                <p className="mb-5">
                  Advanced tab organization with AI-powered categorization, cross-device sync, and
                  team collaboration.
                </p>
                <div className="flex justify-center gap-4 mb-6">
                  <div className="stat place-items-center">
                    <div className="stat-value text-2xl text-accent">10K+</div>
                    <div className="stat-desc">Active Users</div>
                  </div>
                  <div className="stat place-items-center">
                    <div className="stat-value text-2xl text-accent">50M+</div>
                    <div className="stat-desc">Tabs Organized</div>
                  </div>
                </div>
                <Button color="primary" size="lg" wide>
                  Start Free Trial
                </Button>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>
    </Stack>
  );

  const CardVariants = () => (
    <Stack direction="vertical" gap="xl">
      {/* Variant 1: Feature Cards Grid */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Feature Cards Grid</CardTitle>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="card bg-base-100 shadow-xl">
              <div className="card-body text-center">
                <div className="text-4xl mb-4">🚀</div>
                <h3 className="card-title justify-center">Fast Performance</h3>
                <p>Lightning-fast tab switching and organization</p>
              </div>
            </div>
            <div className="card bg-base-100 shadow-xl">
              <div className="card-body text-center">
                <div className="text-4xl mb-4">🧠</div>
                <h3 className="card-title justify-center">Smart AI</h3>
                <p>Intelligent auto-categorization and suggestions</p>
              </div>
            </div>
            <div className="card bg-base-100 shadow-xl">
              <div className="card-body text-center">
                <div className="text-4xl mb-4">🔄</div>
                <h3 className="card-title justify-center">Cross-Device Sync</h3>
                <p>Access your organized tabs anywhere</p>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Variant 2: Content Cards */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Content Cards with Actions</CardTitle>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="card bg-base-100 shadow-lg">
              <figure className="h-32 bg-gradient-to-r from-primary to-secondary"></figure>
              <div className="card-body">
                <h3 className="card-title">Work Collection</h3>
                <p>Important work-related tabs and resources</p>
                <div className="flex gap-2 mt-2">
                  <Badge className="badge-primary">25 tabs</Badge>
                  <Badge variant="outline">Updated 2h ago</Badge>
                </div>
                <div className="card-actions justify-end mt-4">
                  <Button size="sm" variant="ghost">
                    Edit
                  </Button>
                  <Button size="sm" color="primary">
                    Open
                  </Button>
                </div>
              </div>
            </div>
            <div className="card bg-base-100 shadow-lg">
              <figure className="h-32 bg-gradient-to-r from-secondary to-accent"></figure>
              <div className="card-body">
                <h3 className="card-title">Research Project</h3>
                <p>Academic research papers and references</p>
                <div className="flex gap-2 mt-2">
                  <Badge className="badge-secondary">12 tabs</Badge>
                  <Badge variant="outline">Updated 1d ago</Badge>
                </div>
                <div className="card-actions justify-end mt-4">
                  <Button size="sm" variant="ghost">
                    Edit
                  </Button>
                  <Button size="sm" color="primary">
                    Open
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Variant 3: Stat Cards */}
      <Card variant="outline">
        <CardBody>
          <CardTitle>Statistics Dashboard Cards</CardTitle>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="stat bg-primary text-primary-content rounded-lg">
              <div className="stat-figure text-primary-content">
                <div className="text-2xl">🏷️</div>
              </div>
              <div className="stat-title text-primary-content/70">Total Tags</div>
              <div className="stat-value">156</div>
              <div className="stat-desc text-primary-content/70">↗︎ 12 new today</div>
            </div>
            <div className="stat bg-secondary text-secondary-content rounded-lg">
              <div className="stat-figure text-secondary-content">
                <div className="text-2xl">📱</div>
              </div>
              <div className="stat-title text-secondary-content/70">Active Tabs</div>
              <div className="stat-value">24</div>
              <div className="stat-desc text-secondary-content/70">↘︎ 8 less than yesterday</div>
            </div>
            <div className="stat bg-accent text-accent-content rounded-lg">
              <div className="stat-figure text-accent-content">
                <div className="text-2xl">📂</div>
              </div>
              <div className="stat-title text-accent-content/70">Collections</div>
              <div className="stat-value">12</div>
              <div className="stat-desc text-accent-content/70">3 shared</div>
            </div>
            <div className="stat bg-neutral text-neutral-content rounded-lg">
              <div className="stat-figure text-neutral-content">
                <div className="text-2xl">⏱️</div>
              </div>
              <div className="stat-title text-neutral-content/70">Time Saved</div>
              <div className="stat-value text-2xl">2.4h</div>
              <div className="stat-desc text-neutral-content/70">This week</div>
            </div>
          </div>
        </CardBody>
      </Card>
    </Stack>
  );

  const renderVariant = () => {
    switch (selectedVariant) {
      case 'navigation':
        return <NavigationVariants />;
      case 'hero':
        return <HeroVariants />;
      case 'cards':
        return <CardVariants />;
      case 'forms':
        return <div className="text-center py-12">🚧 Forms variants coming soon...</div>;
      case 'dashboard':
        return <div className="text-center py-12">🚧 Dashboard variants coming soon...</div>;
      case 'tags':
        return <div className="text-center py-12">🚧 Tag Manager UI variants coming soon...</div>;
      default:
        return <NavigationVariants />;
    }
  };

  return (
    <Container size="2xl" padding="lg" className="min-h-screen">
      {/* Header with Theme Selector */}
      <Stack direction="vertical" gap="lg" className="py-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold">UI Blocks Playground</h1>
            <p className="text-lg opacity-70 mt-2">Design system components and layout variants</p>
          </div>
          <div className="theme-selector">
            <label className="form-control w-full max-w-xs">
              <div className="label">
                <span className="label-text">Choose Theme</span>
              </div>
              <select
                value={currentTheme}
                onChange={(e) => setCurrentTheme(e.target.value)}
                className="select select-bordered w-full max-w-xs"
              >
                <option value="forest">Forest</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="cupcake">Cupcake</option>
                <option value="corporate">Corporate</option>
                <option value="synthwave">Synthwave</option>
                <option value="retro">Retro</option>
                <option value="cyberpunk">Cyberpunk</option>
                <option value="garden">Garden</option>
                <option value="lofi">Lo-Fi</option>
                <option value="pastel">Pastel</option>
                <option value="fantasy">Fantasy</option>
                <option value="wireframe">Wireframe</option>
                <option value="cmyk">CMYK</option>
                <option value="autumn">Autumn</option>
                <option value="business">Business</option>
                <option value="acid">Acid</option>
                <option value="night">Night</option>
                <option value="coffee">Coffee</option>
                <option value="winter">Winter</option>
              </select>
            </label>
          </div>
        </div>

        {/* Variant Selector */}
        <div className="flex flex-wrap gap-2">
          {variants.map((variant) => (
            <Button
              key={variant.id}
              variant={selectedVariant === variant.id ? 'primary' : 'outline'}
              color={selectedVariant === variant.id ? 'primary' : undefined}
              onClick={() => setSelectedVariant(variant.id)}
              className="flex items-center gap-2"
            >
              <span>{variant.icon}</span>
              {variant.name}
            </Button>
          ))}
        </div>
      </Stack>

      {/* Main Content */}
      <div className="pb-8">{renderVariant()}</div>
    </Container>
  );
}
