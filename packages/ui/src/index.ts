// Base UI components
export { Button } from './components/ui/button';
export { Input } from './components/ui/input';
export { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from './components/ui/dialog';
export { Card, CardBody, CardTitle, CardActions, CardContent, CardHeader } from './components/ui/card';
export { Badge } from './components/ui/badge';
export { ThemeSelector } from './components/ui/theme-selector';

// Feature components (placeholder for future development)
// export { WorkspaceManager } from './components/features/workspace-manager';
// export { TagSelector } from './components/features/tag-selector';
// export { TabGrid } from './components/features/tab-grid';

// Layout components
export { Container } from './components/layouts/container';
export { Stack } from './components/layouts/stack';
export { Grid, GridItem } from './components/layouts/grid';



// Legacy exports for compatibility
export { Button as LegacyButton } from "./button";
export { Card as LegacyCard } from "./card";
export { Code } from "./code";

// Utilities
export { cn, createVariants, focusRing, generateTagColor } from "./lib/utils";

// Global styles - import for side effects
import "./styles/globals.css";

// TypeScript type exports
export type { ButtonProps } from "./components/ui/button";
export type { InputProps } from "./components/ui/input";
export type { CardProps } from "./components/ui/card";
export type { BadgeProps } from "./components/ui/badge";
// Dialog types are provided by Radix UI
export type { ContainerProps } from "./components/layouts/container";
export type { StackProps } from "./components/layouts/stack";
