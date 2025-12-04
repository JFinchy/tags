import './index.css';
// Base UI components
export { Button } from './components/ui/button';
export { Input } from './components/ui/input';
export { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from './components/ui/dialog';
export { Card, CardBody, CardTitle, CardActions, CardContent, CardHeader } from './components/ui/card';
export { Modal } from './components/ui/modal';
export { Badge } from './components/ui/badge';
export { Switch } from './components/ui/switch';
export { Checkbox, type CheckboxProps } from "./components/ui/checkbox";
export { ThemeSelector } from './components/ui/theme-selector';

// Feature components (placeholder for future development)
export { ExtensionAppProvider, useExtensionApp } from './components/features/ExtensionAppProvider';
// export { WorkspaceManager } from './components/features/workspace-manager';
// export { TagSelector } from './components/features/tag-selector';
// export { TabGrid } from './components/features/tab-grid';

// Layout components
export { Container } from './components/layouts/container';
export { Stack } from './components/layouts/stack';
export { Grid, GridItem } from './components/layouts/grid';

// Utilities
export { cn, createVariants, focusRing, generateTagColor } from "./lib/utils";

// TypeScript type exports
export type { ButtonProps } from "./components/ui/button";
export type { InputProps } from "./components/ui/input";
export type { CardProps } from "./components/ui/card";
export type { BadgeProps } from "./components/ui/badge";
export type { SwitchProps } from "./components/ui/switch";
export type { ContainerProps } from "./components/layouts/container";
export type { StackProps } from "./components/layouts/stack";
export { Select, type SelectProps } from "./components/ui/select";
export { Tooltip, type TooltipProps } from "./components/ui/tooltip";
// Temporarily disabled due to dependency issues
// export * from './components/features/TagManagerSidePanel';
export { Alert, type AlertProps } from "./components/ui/alert";
