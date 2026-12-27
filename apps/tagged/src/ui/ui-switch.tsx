import { Component, type ReactNode, StrictMode } from 'react';
import { browser } from 'wxt/browser';
import { readUiNext, type SwitchArea, UI_NEXT_KEY } from '../domain/settings/ui-next';
import type { Place } from './next/next';
import type { PageScreens } from './next/settings/kit';
import type { PaletteTransport } from './runtime-client';
import type { PaletteSurface } from './TaggedApp';

export interface StartUiOptions {
  surface: PaletteSurface;
  root: { render(node: ReactNode): void };
  /** The interface to show while the `ui.next` switch is off. */
  old: ReactNode;
  area?: SwitchArea;
  transport?: PaletteTransport;
  /** The new interface's code. Imported only when the switch is on. */
  load?: () => Promise<typeof import('./next/next')>;
  /** Settings the dialog must not be able to load: the full page and the popup pass them. */
  pageScreens?: () => Promise<PageScreens>;
  /** What an address of the full page means in the new interface. */
  placeAt?: (hash: string) => Place | undefined;
}

/** Shows the old interface in place of a new one that threw: otherwise the page is left blank. */
class OrOld extends Component<{ old: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.old : this.props.children;
  }
}

/** Starts a page with the interface the switch names. The old one is the answer to any failure. */
export async function startUi({
  surface,
  root,
  old,
  area = browser.storage.local,
  transport,
  load = () => import('./next/next'),
  pageScreens,
  placeAt,
}: StartUiOptions): Promise<void> {
  const show = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>);
  if (!(await readUiNext(area))) return show(old);
  let next: Awaited<ReturnType<typeof load>>;
  try {
    next = await load();
  } catch (error) {
    console.error('[tagged] the new interface did not load', error);
    return show(old);
  }
  const useOld = async () => {
    await area.set({ [UI_NEXT_KEY]: false });
    show(old);
  };
  show(
    <OrOld old={old}>
      <next.NextApp
        surface={surface}
        onUseOld={useOld}
        transport={transport}
        pageScreens={pageScreens}
        placeAt={placeAt}
      />
    </OrOld>
  );
}
