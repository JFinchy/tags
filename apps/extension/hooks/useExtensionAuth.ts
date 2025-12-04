import { useState, useEffect } from 'react';
import browser from 'webextension-polyfill';
import { User } from '../services/auth-service';

interface ExtensionAuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

/**
 * Hook for accessing authentication state in extension components
 * 
 * This hook provides access to the authentication state stored by the background script
 * and methods for signing in, signing out, and checking authentication status.
 */
export function useExtensionAuth() {
  const [authState, setAuthState] = useState<ExtensionAuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: true,
  });

  // Load initial auth state
  useEffect(() => {
    const loadAuthState = async () => {
      try {
        // Send message to background script to check auth state
        const response = await browser.runtime.sendMessage({ type: 'AUTH_CHECK' });
        
        if (response?.isAuthenticated) {
          // If authenticated, get the current user
          const userResponse = await browser.runtime.sendMessage({ type: 'GET_CURRENT_USER' });
          setAuthState({
            user: userResponse?.user || null,
            isAuthenticated: true,
            isLoading: false,
          });
        } else {
          setAuthState({
            user: null,
            isAuthenticated: false,
            isLoading: false,
          });
        }
      } catch (error) {
        console.error('Failed to load auth state:', error);
        setAuthState({
          user: null,
          isAuthenticated: false,
          isLoading: false,
        });
      }
    };

    loadAuthState();

    // Listen for auth state changes from background script
    const handleAuthStateChange = (message: any) => {
      if (message?.type === 'AUTH_STATE_CHANGED') {
        setAuthState({
          user: message.payload.user,
          isAuthenticated: message.payload.isAuthenticated,
          isLoading: false,
        });
      }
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
      
      return true;
    } catch (error) {
      console.error('Sign in error:', error);
      throw error;
    }
  };

  // Sign out method
  const signOut = async () => {
    try {
      // Send sign-out message to background script
      await browser.runtime.sendMessage({ type: 'AUTH_SIGN_OUT' });
      return true;
    } catch (error) {
      console.error('Sign out error:', error);
      throw error;
    }
  };

  // Open auth modal method
  const openAuthModal = async () => {
    try {
      await browser.runtime.sendMessage({ type: 'OPEN_AUTH_MODAL' });
    } catch (error) {
      console.error('Failed to open auth modal:', error);
      throw error;
    }
  };

  return {
    ...authState,
    signIn,
    signOut,
    openAuthModal,
  };
}

/**
 * TODO: Better Auth Integration
 * 
 * When integrating with Better Auth, replace this hook with Better Auth's
 * extension hook for authentication. The Better Auth hook will provide:
 * 
 * - Authentication state management
 * - Methods for signing in, signing out, etc.
 * - Token refresh and management
 * 
 * Example Better Auth integration:
 * 
 * ```typescript
 * import { useBetterAuth } from 'better-auth-extension/react';
 * 
 * export function MyComponent() {
 *   const { user, isAuthenticated, signIn, signOut } = useBetterAuth();
 *   
 *   // Use auth state and methods in your component
 * }
 * ```
 */
