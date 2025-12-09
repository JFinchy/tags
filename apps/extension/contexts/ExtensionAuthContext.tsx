import React, { createContext, useContext, useEffect, useState } from 'react';

import { User } from '../services/auth-service';
import browser from 'webextension-polyfill';

interface ExtensionAuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<boolean>;
  openAuthModal: () => Promise<void>;
}

// Create context with default values
const ExtensionAuthContext = createContext<ExtensionAuthContextType>({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  signIn: async () => false,
  signOut: async () => false,
  openAuthModal: async () => {},
});

// Hook for using the auth context
export const useExtensionAuth = () => useContext(ExtensionAuthContext);

interface ExtensionAuthProviderProps {
  children: React.ReactNode;
}

export const ExtensionAuthProvider: React.FC<ExtensionAuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // Load initial auth state
  useEffect(() => {
    const loadAuthState = async () => {
      try {
        // Send message to background script to check auth state
        const response = await browser.runtime.sendMessage({ type: 'AUTH_CHECK' });
        
        if (response?.isAuthenticated) {
          // If authenticated, get the current user
          const userResponse = await browser.runtime.sendMessage({ type: 'GET_CURRENT_USER' });
          setUser(userResponse?.user || null);
          setIsAuthenticated(true);
        } else {
          setUser(null);
          setIsAuthenticated(false);
        }
      } catch (error) {
        console.error('Failed to load auth state:', error);
        setUser(null);
        setIsAuthenticated(false);
      } finally {
        setIsLoading(false);
      }
    };

    loadAuthState();

    // Listen for auth state changes from background script
    const handleAuthStateChange = (message: any) => {
      if (message?.type === 'AUTH_STATE_CHANGED') {
        setUser(message.payload.user);
        setIsAuthenticated(message.payload.isAuthenticated);
      }
      return true;
    };

    browser.runtime.onMessage.addListener(handleAuthStateChange);

    return () => {
      browser.runtime.onMessage.removeListener(handleAuthStateChange);
    };
  }, []);

  // Sign in method
  const signIn = async (email: string, password: string) => {
    try {
      // In a real implementation, this would validate credentials with an API
      // For the prototype, we'll just simulate a successful sign-in
      
      // Mock user data
      const user: User = {
        id: '1',
        email,
        name: email.split('@')[0],
        avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${email}`,
      };
      
      // Send sign-in message to background script
      await browser.runtime.sendMessage({
        type: 'AUTH_SIGN_IN',
        payload: { user },
      });
      
      setUser(user);
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      console.error('Sign in error:', error);
      return false;
    }
  };

  // Sign out method
  const signOut = async () => {
    try {
      // Send sign-out message to background script
      await browser.runtime.sendMessage({ type: 'AUTH_SIGN_OUT' });
      setUser(null);
      setIsAuthenticated(false);
      return true;
    } catch (error) {
      console.error('Sign out error:', error);
      return false;
    }
  };

  // Open auth modal method
  const openAuthModal = async () => {
    try {
      await browser.runtime.sendMessage({ type: 'OPEN_AUTH_MODAL' });
    } catch (error) {
      console.error('Failed to open auth modal:', error);
    }
  };

  const value = {
    user,
    isAuthenticated,
    isLoading,
    signIn,
    signOut,
    openAuthModal,
  };

  return (
    <ExtensionAuthContext.Provider value={value}>
      {children}
    </ExtensionAuthContext.Provider>
  );
};

/**
 * TODO: Better Auth Integration
 * 
 * When integrating with Better Auth, replace this context provider with
 * Better Auth's extension context provider. The Better Auth provider will handle:
 * 
 * - Authentication state management
 * - Token refresh and management
 * - Cross-platform auth state synchronization
 * 
 * Example Better Auth integration:
 * 
 * ```tsx
 * import { BetterAuthProvider } from 'better-auth-extension/react';
 * 
 * export function MyExtension() {
 *   return (
 *     <BetterAuthProvider>
 *       <App />
 *     </BetterAuthProvider>
 *   );
 * }
 * ```
 */
