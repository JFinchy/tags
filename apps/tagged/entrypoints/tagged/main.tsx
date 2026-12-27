import ReactDOM from 'react-dom/client';
import { FullTabShell } from '@/src/ui/FullTabShell';
import { placeAt } from '@/src/ui/next/places';
import { followSystemTheme } from '@/src/ui/theme';
import { startUi } from '@/src/ui/ui-switch';

followSystemTheme();

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');
void startUi({
  surface: 'full-tab',
  root: ReactDOM.createRoot(container),
  old: <FullTabShell />,
  placeAt,
  pageScreens: () => import('@/src/ui/next/settings/page').then((m) => m.pages),
});
