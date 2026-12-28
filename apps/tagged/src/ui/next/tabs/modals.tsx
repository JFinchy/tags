import { lazy } from 'react';
import type { TagColor } from '../../../domain/db';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { EditMetaScreen } from './EditMetaScreen';
import { NameTargetScreen } from './NameTargetScreen';
import { SessionsScreen } from './SessionsScreen';
import { SnoozeScreen } from './SnoozeScreen';
import { TagPickerScreen } from './TagPickerScreen';

// Only when it is used: the dialog stays small.
const PileScreen = lazy(() => import('../small').then((m) => ({ default: m.PileScreen })));

export type SubModal =
  | { kind: 'none' }
  | { kind: 'sessions' }
  | { kind: 'pile'; text: string }
  | { kind: 'snooze'; targets: TabListItem[] }
  | {
      kind: 'tags';
      targets: TabListItem[];
      within?: { name: string; tags: readonly string[] };
    }
  | { kind: 'group' | 'space'; targets: TabListItem[]; initialName?: string }
  | { kind: 'meta'; item: TabListItem };

export default function TabsModalHost({
  sub,
  transport,
  onBack,
  onDone,
  onSaid,
  onGithub,
  onGroupOrSpace,
}: {
  sub: Exclude<SubModal, { kind: 'none' }>;
  transport: PaletteTransport;
  onBack: () => void;
  onDone: (msg: string, clear?: boolean, step?: string) => void;
  onSaid: (msg: string, step?: string) => void;
  onGithub: () => void;
  onGroupOrSpace: (
    mode: 'group' | 'space',
    name: string,
    color: TagColor,
    targets: TabListItem[]
  ) => Promise<void>;
}) {
  switch (sub.kind) {
    case 'sessions':
      return <SessionsScreen transport={transport} onBack={onBack} onDone={(m) => onDone(m)} />;
    case 'pile':
      return (
        <PileScreen
          transport={transport}
          text={sub.text}
          onBack={onBack}
          onDone={(m, step) => onDone(m, false, step)}
          onSaid={onSaid}
        />
      );
    case 'snooze':
      return (
        <SnoozeScreen
          transport={transport}
          targets={sub.targets}
          onBack={onBack}
          onGithub={onGithub}
          onDone={(m) => onDone(m, true)}
        />
      );
    case 'tags':
      return (
        <TagPickerScreen
          transport={transport}
          targets={sub.targets}
          within={sub.within}
          onBack={onBack}
          onDone={(m) => onDone(m)}
        />
      );
    case 'group':
    case 'space':
      return (
        <NameTargetScreen
          mode={sub.kind}
          initialName={sub.initialName}
          targets={sub.targets}
          onBack={onBack}
          onSubmit={(name, color) => onGroupOrSpace(sub.kind, name, color, sub.targets)}
        />
      );
    case 'meta':
      return (
        <EditMetaScreen
          transport={transport}
          item={sub.item}
          onBack={onBack}
          onDone={(m) => onDone(m)}
        />
      );
  }
}
