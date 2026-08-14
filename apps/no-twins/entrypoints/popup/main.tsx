import '@/styles/popup.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { PopupApp } from '@/components/popup-app';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root container #root not found in popup.html');
}

const root = ReactDOM.createRoot(container);
root.render(
  <React.StrictMode>
    <PopupApp />
  </React.StrictMode>
);
