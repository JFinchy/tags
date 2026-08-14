import '@/styles/options.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { OptionsApp } from '@/components/options-app';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root container #root not found in options.html');
}

const root = ReactDOM.createRoot(container);
root.render(
  <React.StrictMode>
    <OptionsApp />
  </React.StrictMode>
);
