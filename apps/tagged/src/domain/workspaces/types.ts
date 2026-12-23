import type { TagColor } from '../db';

/**
 * A workspace (§3.8, §7.11) is a saved query, not a folder: pages with any `include` tag, minus
 * pages with any `exclude` tag. Tags are stored by NAME, which is portable across devices and
 * exports; a tag rename or merge rewrites them, a tag delete leaves them (they match nothing until
 * the tag exists again, so nothing the person defined is lost).
 */
export interface Workspace {
  id: string;
  name: string;
  /** Case-folded name, unique. */
  key: string;
  color: TagColor;
  include: string[];
  exclude: string[];
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceInput {
  name: string;
  color: TagColor;
  include: string[];
  exclude: string[];
}

export const MAX_WORKSPACES = 200;
export const MAX_WORKSPACE_TAGS = 50;
export const MAX_WORKSPACE_NAME = 100;
/** Above this many new tabs, opening asks first. */
export const LARGE_WORKSPACE = 20;
