import React from 'react';
import ReactDOM from 'react-dom/client';
import { FullTabShell } from '@/src/ui/FullTabShell';
import { followSystemTheme } from '@/src/ui/theme';

followSystemTheme();

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');
ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <FullTabShell />
  </React.StrictMode>
);
