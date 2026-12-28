/**
 * The settings screens the dialog over a website may never load. The full page and the popup pass
 * them to the new interface themselves, so no file the dialog can reach names this one
 * (tests/dialog.test.ts). Keep stylesheets out of this folder: they would be out of reach.
 */
import type { ComponentType } from 'react';
import { siteTools } from '../../site/page';
import { tabsTools } from '../../tabs/page';
import type { PageScreenId, PageScreens, ScreenProps } from '../kit';
import { AiScreen } from './AiScreen';
import { CalmPart } from './CalmPart';
import { DataScreen } from './DataScreen';
import { DeveloperScreen } from './DeveloperScreen';
import { FindScreen } from './FindScreen';
import { GitHubScreen } from './GitHubScreen';
import { HealthScreen } from './HealthScreen';
import { KeepScreen } from './KeepScreen';
import { LearnedScreen } from './LearnedScreen';
import { MarksScreen } from './MarksScreen';
import { MergedScreen } from './MergedScreen';
import { OldScreen } from './OldScreen';
import { SetupScreen } from './SetupScreen';
import { TidyScreen } from './TidyScreen';

const SCREENS: Record<PageScreenId, ComponentType<ScreenProps>> = {
  ai: AiScreen,
  data: DataScreen,
  developer: DeveloperScreen,
  find: FindScreen,
  github: GitHubScreen,
  health: HealthScreen,
  keep: KeepScreen,
  learned: LearnedScreen,
  marks: MarksScreen,
  merged: MergedScreen,
  old: OldScreen,
  setup: SetupScreen,
  tidy: TidyScreen,
};

function PageScreen({ screen, ...props }: ScreenProps & { screen: PageScreenId }) {
  const Shown = SCREENS[screen];
  return <Shown key={screen} {...props} />;
}

export const pages: PageScreens = { PageScreen, CalmPart, ...siteTools, ...tabsTools };
