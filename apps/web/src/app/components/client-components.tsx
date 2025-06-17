"use client";

import { ReactNode, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';

// This file contains client-side only components that can't be rendered on the server

// Create a proper client component wrapper for StagewiseToolbar
export function ClientStagewiseToolbar() {
  const [isClient, setIsClient] = useState(false);

  // Only render on client side
  useEffect(() => {
    setIsClient(true);
  }, []);

  // Don't render anything on the server
  if (!isClient) return null;

  // Safely try to render the toolbar only on client
  try {
    // Dynamic import is safe here because we're in a client component
    // and we've already checked that we're on the client side
    const StagewiseToolbar = require("@stagewise/toolbar-next").StagewiseToolbar;
    const ReactPlugin = require("@stagewise-plugins/react").ReactPlugin;
    
    return (
      <StagewiseToolbar 
        config={{
          plugins: [ReactPlugin],
        }}
      />
    );
  } catch (error) {
    // Fallback if the module isn't available
    console.warn("StagewiseToolbar not available:", error);
    return null;
  }
}
