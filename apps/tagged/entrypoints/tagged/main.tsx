import React from 'react';
import ReactDOM from 'react-dom/client';
import { TaggedApp } from '@/src/ui/TaggedApp';

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');
ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <TaggedApp />
  </React.StrictMode>
);
