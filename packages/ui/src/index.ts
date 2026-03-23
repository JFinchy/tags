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

// Feature components
export { ExtensionAppProvider, useExtensionApp } from './components/features/ExtensionAppProvider';
export { WorkspaceManagerContent } from './components/features/workspace-manager/WorkspaceManagerContent';
export { TabSearchContent } from './components/features/tab-search/TabSearchContent';
export { TagManagerContent } from './components/features/tag-manager/TagManagerContent';
export { DeveloperModeContent } from './components/features/developer-mode/DeveloperModeContent';

// Contexts
export { TagManagerProvider, useTagManager } from './contexts/TagManagerContext';

// Layout components
export { Container } from './components/layouts/container';
export { Stack } from './components/layouts/stack';
export { Grid, GridItem } from './components/layouts/grid';
export { UnifiedModalLayout } from './components/layouts/UnifiedModalLayout';

// Modals
export * from './components/modals/index';

// Hooks
export { useDomainEmoji, useSimpleDomainEmoji } from './hooks/useDomainEmoji';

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
