import type { ComponentType } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import type { MessageMap } from '../../../background/messages';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import type { Perms } from '../perms';
import type { SiteTools } from '../site/rule';
import type { TabsPageTools } from '../tabs/page';
import type { Said, useRun } from '../use-rpc';

/** What every settings screen is given. */
export interface ScreenProps {
  transport: PaletteTransport;
  perms: Perms;
  onBack: () => void;
  /** Another settings screen, over this one. */
  onScreen: (screen: ScreenId) => void;
  surface: PaletteSurface;
  /** Opens the full page at one place (and closes the dialog). */
  onOpenFull: (spot: FullSpot) => Promise<void>;
  /** To the first screen, with something to say. */
  onHome?: (text: string) => void;
}

/** Screens any surface may show. */
export type SafeScreenId = 'look' | 'idle' | 'habits' | 'power' | 'tags';
/** Screens in `settings/page/`, which the dialog may never load. */
export type PageScreenId =
  | 'find'
  | 'ai'
  | 'learned'
  | 'github'
  | 'merged'
  | 'developer'
  | 'data'
  | 'health'
  | 'tidy'
  | 'keep'
  | 'setup';
export type ScreenId = SafeScreenId | PageScreenId;

/** The screens the dialog leaves out, loaded only by the full page and the popup. */
export interface PageScreens extends SiteTools, Partial<TabsPageTools> {
  PageScreen: ComponentType<ScreenProps & { screen: PageScreenId }>;
  /** The two low power switches that need access. */
  CalmPart: ComponentType<
    Pick<ScreenProps, 'transport' | 'perms'> & {
      settings: { lightenPages: boolean; pauseExtensions: boolean };
      save: (patch: { lightenPages?: boolean; pauseExtensions?: boolean }) => Promise<void>;
    }
  >;
}

/** The step a change made since `since` left in History, when it can be taken back. */
export async function latestStep(transport: PaletteTransport, since: number) {
  const { entries } = await transport.send('history.list', { limit: 1 });
  const step = entries[0];
  return step && step.at >= since && step.status === 'done' ? step.id : undefined;
}

export function undoStep(transport: PaletteTransport, id: string | undefined): Said['undo'] {
  if (!id) return undefined;
  return async () => {
    const r = await transport.send('history.undo', { id });
    const why = r.notes.join(' ');
    return r.ok ? `Undone.${why ? ` ${why}` : ''}` : `Not all of it could be undone. ${why}`;
  };
}

export type Run = ReturnType<typeof useRun>;
export type Result<K extends keyof MessageMap> = MessageMap[K]['result'];
