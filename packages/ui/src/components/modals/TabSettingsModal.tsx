'use client';

import {
  BookmarkIcon,
  ClockIcon,
  Cog6ToothIcon,
  FolderIcon,
  GlobeAltIcon,
  TagIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { useEffect, useState } from 'react';

interface Tab {
  id: string;
  name: string;
  url: string;
  domain: string;
  path: string;
  customName?: string;
  description?: string;
  tags: string[];
  isPinned: boolean;
  chromeGroupId?: string;
  chromeGroupName?: string;
  chromeGroupColor?: string;
}

interface DomainSettings {
  domain: string;
  allowMultiple: boolean;
  customName?: string;
  description?: string;
  groupWithDomains?: string[];
  groupWithPaths?: string[];
  groupWithTags?: string[];
}

interface TabSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  tab?: Tab;
  domainSettings: DomainSettings[];
  onUpdateDomainSettings: (settings: DomainSettings[]) => void;
  onUpdateTab?: (tab: Tab) => void;
}

export function TabSettingsModal({
  isOpen,
  onClose,
  tab,
  domainSettings,
  onUpdateDomainSettings,
  onUpdateTab,
}: TabSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'general' | 'domain' | 'grouping' | 'bookmarks'>(
    'general'
  );
  const [customName, setCustomName] = useState('');
  const [description, setDescription] = useState('');
  const [chromeGroupName, setChromeGroupName] = useState('');
  const [chromeGroupColor, setChromeGroupColor] = useState('#6366f1');

  // Domain settings
  const [allowMultiple, setAllowMultiple] = useState(true);
  const [domainCustomName, setDomainCustomName] = useState('');
  const [domainDescription, setDomainDescription] = useState('');
  const [groupWithDomains, setGroupWithDomains] = useState<string[]>([]);
  const [groupWithPaths, setGroupWithPaths] = useState<string[]>([]);
  const [groupWithTags, setGroupWithTags] = useState<string[]>([]);

  useEffect(() => {
    if (tab) {
      setCustomName(tab.customName || '');
      setDescription(tab.description || '');
      setChromeGroupName(tab.chromeGroupName || '');
      setChromeGroupColor(tab.chromeGroupColor || '#6366f1');

      // Load domain settings
      const domainSetting = domainSettings.find((d) => d.domain === tab.domain);
      if (domainSetting) {
        setAllowMultiple(domainSetting.allowMultiple);
        setDomainCustomName(domainSetting.customName || '');
        setDomainDescription(domainSetting.description || '');
        setGroupWithDomains(domainSetting.groupWithDomains || []);
        setGroupWithPaths(domainSetting.groupWithPaths || []);
        setGroupWithTags(domainSetting.groupWithTags || []);
      }
    }
  }, [tab, domainSettings]);

  const handleSave = () => {
    if (!tab) return;

    // Update tab
    if (onUpdateTab) {
      onUpdateTab({
        ...tab,
        customName: customName || undefined,
        description: description || undefined,
        chromeGroupName: chromeGroupName || undefined,
        chromeGroupColor: chromeGroupColor,
      });
    }

    // Update domain settings
    const newDomainSettings = [...domainSettings];
    const existingIndex = newDomainSettings.findIndex((d) => d.domain === tab.domain);

    const domainSetting: DomainSettings = {
      domain: tab.domain,
      allowMultiple,
      customName: domainCustomName || undefined,
      description: domainDescription || undefined,
      groupWithDomains: groupWithDomains.length > 0 ? groupWithDomains : undefined,
      groupWithPaths: groupWithPaths.length > 0 ? groupWithPaths : undefined,
      groupWithTags: groupWithTags.length > 0 ? groupWithTags : undefined,
    };

    if (existingIndex >= 0) {
      newDomainSettings[existingIndex] = domainSetting;
    } else {
      newDomainSettings.push(domainSetting);
    }

    onUpdateDomainSettings(newDomainSettings);
    onClose();
  };

  const chromeGroupColors = [
    { name: 'Blue', value: '#6366f1' },
    { name: 'Green', value: '#10b981' },
    { name: 'Red', value: '#ef4444' },
    { name: 'Yellow', value: '#f59e0b' },
    { name: 'Purple', value: '#8b5cf6' },
    { name: 'Pink', value: '#ec4899' },
    { name: 'Orange', value: '#f97316' },
    { name: 'Teal', value: '#14b8a6' },
  ];

  if (!isOpen || !tab) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-30 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-base-100 rounded-xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-base-300">
          <div>
            <h2 className="text-xl font-bold">Tab Settings</h2>
            <p className="text-sm text-base-content/70 mt-1">Configure settings for {tab.domain}</p>
          </div>
          <button onClick={onClose} className="btn btn-ghost btn-square btn-sm">
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-base-300">
          {[
            { id: 'general', name: 'General', icon: Cog6ToothIcon },
            { id: 'domain', name: 'Domain', icon: GlobeAltIcon },
            { id: 'grouping', name: 'Grouping', icon: FolderIcon },
            { id: 'bookmarks', name: 'Bookmarks', icon: BookmarkIcon },
          ].map((tabItem) => (
            <button
              key={tabItem.id}
              onClick={() => setActiveTab(tabItem.id as any)}
              className={`flex items-center gap-2 px-6 py-3 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tabItem.id
                  ? 'border-primary text-primary'
                  : 'border-transparent text-base-content/70 hover:text-base-content'
              }`}
            >
              <tabItem.icon className="w-4 h-4" />
              {tabItem.name}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto max-h-[60vh]">
          {/* General Tab */}
          {activeTab === 'general' && (
            <div className="space-y-6">
              <div>
                <label className="label">
                  <span className="label-text font-medium">Custom Name</span>
                </label>
                <input
                  type="text"
                  placeholder={tab.name}
                  className="input input-bordered w-full"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                />
                <div className="label">
                  <span className="label-text-alt">Override the default tab name</span>
                </div>
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Description</span>
                </label>
                <textarea
                  placeholder="Add a description for this tab..."
                  className="textarea textarea-bordered w-full"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Chrome Tab Group</span>
                </label>
                <div className="space-y-3">
                  <input
                    type="text"
                    placeholder="Group name (e.g., 'Work', 'Research')"
                    className="input input-bordered w-full"
                    value={chromeGroupName}
                    onChange={(e) => setChromeGroupName(e.target.value)}
                  />
                  <div>
                    <div className="label">
                      <span className="label-text text-sm">Group Color</span>
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      {chromeGroupColors.map((color) => (
                        <button
                          key={color.value}
                          onClick={() => setChromeGroupColor(color.value)}
                          className={`w-8 h-8 rounded-full border-2 ${
                            chromeGroupColor === color.value ? 'border-primary' : 'border-base-300'
                          }`}
                          style={{ backgroundColor: color.value }}
                          title={color.name}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Domain Tab */}
          {activeTab === 'domain' && (
            <div className="space-y-6">
              <div className="bg-base-200 p-4 rounded-lg">
                <h3 className="font-medium mb-2">Domain: {tab.domain}</h3>
                <p className="text-sm text-base-content/70">
                  Configure how this domain behaves across your browsing sessions
                </p>
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Domain Display Name</span>
                </label>
                <input
                  type="text"
                  placeholder={tab.domain}
                  className="input input-bordered w-full"
                  value={domainCustomName}
                  onChange={(e) => setDomainCustomName(e.target.value)}
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Domain Description</span>
                </label>
                <textarea
                  placeholder="Describe what this domain is used for..."
                  className="textarea textarea-bordered w-full"
                  rows={2}
                  value={domainDescription}
                  onChange={(e) => setDomainDescription(e.target.value)}
                />
              </div>

              <div className="form-control">
                <label className="label cursor-pointer">
                  <div>
                    <span className="label-text font-medium">Multiple Tabs Allowed</span>
                    <p className="text-sm text-base-content/70">
                      When enabled, allows multiple tabs from this domain. When disabled, opening a
                      new tab will switch to the existing one.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    className="toggle toggle-primary"
                    checked={allowMultiple}
                    onChange={(e) => setAllowMultiple(e.target.checked)}
                  />
                </label>
              </div>
            </div>
          )}

          {/* Grouping Tab */}
          {activeTab === 'grouping' && (
            <div className="space-y-6">
              <div>
                <h3 className="font-medium mb-3">Group with Other Domains</h3>
                <p className="text-sm text-base-content/70 mb-3">
                  When tabs from these domains are opened, they'll be grouped together
                </p>
                <input
                  type="text"
                  placeholder="Enter domains (comma-separated): github.com, gitlab.com"
                  className="input input-bordered w-full"
                  value={groupWithDomains.join(', ')}
                  onChange={(e) =>
                    setGroupWithDomains(
                      e.target.value
                        .split(',')
                        .map((d) => d.trim())
                        .filter(Boolean)
                    )
                  }
                />
              </div>

              <div>
                <h3 className="font-medium mb-3">Group with URL Paths</h3>
                <p className="text-sm text-base-content/70 mb-3">
                  Group tabs that contain these URL paths
                </p>
                <input
                  type="text"
                  placeholder="Enter paths (comma-separated): /docs, /api, /admin"
                  className="input input-bordered w-full"
                  value={groupWithPaths.join(', ')}
                  onChange={(e) =>
                    setGroupWithPaths(
                      e.target.value
                        .split(',')
                        .map((p) => p.trim())
                        .filter(Boolean)
                    )
                  }
                />
              </div>

              <div>
                <h3 className="font-medium mb-3">Group with Tags</h3>
                <p className="text-sm text-base-content/70 mb-3">Group tabs that have these tags</p>
                <input
                  type="text"
                  placeholder="Enter tags (comma-separated): work, development, research"
                  className="input input-bordered w-full"
                  value={groupWithTags.join(', ')}
                  onChange={(e) =>
                    setGroupWithTags(
                      e.target.value
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean)
                    )
                  }
                />
              </div>
            </div>
          )}

          {/* Bookmarks Tab */}
          {activeTab === 'bookmarks' && (
            <div className="space-y-6">
              <div className="bg-info/10 p-4 rounded-lg border border-info/20">
                <div className="flex items-center gap-2 mb-2">
                  <BookmarkIcon className="w-5 h-5 text-info" />
                  <h3 className="font-medium">Tagged Bookmarks</h3>
                </div>
                <p className="text-sm text-base-content/70">
                  Convert this tab to a tagged bookmark. Bookmarks can appear in multiple tag
                  categories and provide quick access without keeping tabs open.
                </p>
              </div>

              <div className="form-control">
                <label className="label cursor-pointer">
                  <div>
                    <span className="label-text font-medium">Convert to Tagged Bookmark</span>
                    <p className="text-sm text-base-content/70">
                      This will close the tab and create a bookmark that can be accessed from tag
                      dropdowns
                    </p>
                  </div>
                  <input type="checkbox" className="toggle toggle-primary" />
                </label>
              </div>

              <div>
                <h3 className="font-medium mb-3">Auto-Archive Settings</h3>
                <div className="bg-warning/10 p-4 rounded-lg border border-warning/20">
                  <div className="flex items-center gap-2 mb-2">
                    <ClockIcon className="w-5 h-5 text-warning" />
                    <span className="font-medium">Automatic Archiving</span>
                  </div>
                  <p className="text-sm text-base-content/70">
                    Non-pinned tagged tabs will be automatically archived after 7 days of
                    inactivity. Archived tabs can be restored from the archived section.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-6 border-t border-base-300">
          <button onClick={onClose} className="btn btn-ghost">
            Cancel
          </button>
          <button onClick={handleSave} className="btn btn-primary">
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
