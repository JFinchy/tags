"use client";

import { useState } from "react";
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle
} from "../ui/dialog";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { Stack } from "../layouts/stack";
import { Input } from "../ui/input";
import type { ChangeEvent } from "react";

// Mock data for tags
const initialTags = [
  { id: "1", name: "Work", color: "#4f46e5", count: 12 },
  { id: "2", name: "Personal", color: "#16a34a", count: 8 },
  { id: "3", name: "Research", color: "#ea580c", count: 5 },
  { id: "4", name: "Shopping", color: "#8b5cf6", count: 3 },
  { id: "5", name: "Learning", color: "#0ea5e9", count: 7 },
];

// Mock data for current page
const mockCurrentPage = {
  title: "Tag Manager - Smart Tab Organization",
  url: "https://tagmanager.app/dashboard",
  favicon: "/favicon.ico"
};

interface TagModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function TagModal({ isOpen, onClose }: TagModalProps) {
  const [tags, setTags] = useState(initialTags);
  const [selectedTags, setSelectedTags] = useState<string[]>(["1", "5"]); // Pre-select some tags
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState("#3b82f6");
  
  const handleTagToggle = (tagId: string) => {
    setSelectedTags(prev => 
      prev.includes(tagId) 
        ? prev.filter(id => id !== tagId) 
        : [...prev, tagId]
    );
  };
  
  const handleCreateTag = () => {
    if (newTagName.trim()) {
      const newTag = {
        id: `tag-${Date.now()}`,
        name: newTagName.trim(),
        color: newTagColor,
        count: 1
      };
      setTags([...tags, newTag]);
      setSelectedTags([...selectedTags, newTag.id]);
      setNewTagName("");
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Manage Tags</DialogTitle>
        </DialogHeader>
        
        {/* Current page info */}
        <div className="flex items-center space-x-3 p-3 bg-gray-50 rounded-md mb-4">
          <img 
            src={mockCurrentPage.favicon} 
            alt="Page favicon" 
            className="w-6 h-6"
          />
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-medium text-gray-900 truncate">
              {mockCurrentPage.title}
            </h3>
            <p className="text-xs text-gray-500 truncate">
              {mockCurrentPage.url}
            </p>
          </div>
        </div>
        
        {/* Tag selection */}
        <div className="space-y-4">
          <h4 className="text-sm font-medium text-gray-700">Select Tags</h4>
          <div className="flex flex-wrap gap-2">
            {tags.map(tag => (
              <button
                key={tag.id}
                onClick={() => handleTagToggle(tag.id)}
                className={`
                  flex items-center px-3 py-1.5 rounded-full text-sm font-medium
                  transition-colors
                  ${selectedTags.includes(tag.id) 
                    ? 'bg-opacity-100 text-white' 
                    : 'bg-opacity-15 text-gray-700'}
                `}
                style={{ 
                  backgroundColor: selectedTags.includes(tag.id) 
                    ? tag.color 
                    : `${tag.color}25`
                }}
              >
                <span>{tag.name}</span>
                <span className="ml-1.5 text-xs opacity-80">
                  {tag.count}
                </span>
              </button>
            ))}
          </div>
        </div>
        
        {/* Create new tag */}
        <Card className="mt-4 border border-gray-200">
          <CardContent className="p-3">
            <h4 className="text-sm font-medium text-gray-700 mb-3">Create New Tag</h4>
            <Stack className="flex-row items-end gap-2">
              <div className="flex-1">
                <Input 
                  placeholder="Tag name" 
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                />
              </div>
              <div className="flex items-center space-x-2">
                <input 
                  type="color" 
                  value={newTagColor}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setNewTagColor(e.target.value)}
                  className="w-8 h-8 rounded cursor-pointer"
                />
                <Button 
                  variant="primary" 
                  size="sm" 
                  onClick={handleCreateTag}
                  disabled={!newTagName.trim()}
                >
                  Add
                </Button>
              </div>
            </Stack>
          </CardContent>
        </Card>
        
        {/* Actions */}
        <div className="flex justify-between mt-6">
          <Button buttonStyle="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            Save Tags
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
