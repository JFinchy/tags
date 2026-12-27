import type { ComponentType } from 'react';
import { AddLinksScreen, type AddLinksScreenProps } from './AddLinksScreen';
import { FullTabsSidebar, type FullTabsSidebarProps } from './FullTabsSidebar';
import { ToReadView, type ToReadViewProps } from './ToReadView';
import { WindowGroupsList, type WindowGroupsListProps } from './WindowGroupsList';

export interface TabsPageTools {
  FullTabsSidebar: ComponentType<FullTabsSidebarProps>;
  AddLinksScreen: ComponentType<AddLinksScreenProps>;
  WindowGroupsList: ComponentType<WindowGroupsListProps>;
  ToReadView: ComponentType<ToReadViewProps>;
}

export const tabsTools: TabsPageTools = {
  FullTabsSidebar,
  AddLinksScreen,
  WindowGroupsList,
  ToReadView,
};
