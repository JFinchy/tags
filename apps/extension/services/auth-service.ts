import browser from 'webextension-polyfill';

// User type definition (should match the one in AuthContext.tsx)
export interface User {
  id: string;
  email: string;
  name: string;
  avatar?: string;
}

// Auth state interface
export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  lastChecked: number; // timestamp
}

// Default auth state
const defaultAuthState: AuthState = {
  user: null,
  isAuthenticated: false,
  lastChecked: 0
};

/**
 * Extension Auth Service
 * 
 * Handles authentication state management for the extension
 * This service will be used by the background script and other extension components
 * 
 * TODO: Replace with Better Auth integration in the future
 * This is a placeholder implementation that uses local storage for auth state
 * When integrating with Better Auth, use their SDK for extension auth
 */
export class AuthService {
  /**
   * Get the current auth state from storage
   */
  static async getAuthState(): Promise<AuthState> {
    try {
      const { authState } = await browser.storage.local.get('authState');
      return authState || defaultAuthState;
    } catch (error) {
      console.error('Failed to get auth state:', error);
      return defaultAuthState;
    }
  }

  /**
   * Set the auth state in storage
   */
  static async setAuthState(state: Partial<AuthState>): Promise<void> {
    try {
      const currentState = await this.getAuthState();
      const newState = {
        ...currentState,
        ...state,
        lastChecked: Date.now()
      };
      
      await browser.storage.local.set({ authState: newState });
      
      // Broadcast auth state change to all extension contexts
      await browser.runtime.sendMessage({
        type: 'AUTH_STATE_CHANGED',
        payload: newState
      });
      
    } catch (error) {
      console.error('Failed to set auth state:', error);
    }
  }

  /**
   * Check if the user is authenticated
   */
  static async isAuthenticated(): Promise<boolean> {
    const { isAuthenticated } = await this.getAuthState();
    return isAuthenticated;
  }

  /**
   * Get the current user
   */
  static async getCurrentUser(): Promise<User | null> {
    const { user } = await this.getAuthState();
    return user;
  }

  /**
   * Sign in a user
   */
  static async signIn(user: User): Promise<void> {
    await this.setAuthState({
      user,
      isAuthenticated: true
    });
  }

  /**
   * Sign out the current user
   */
  static async signOut(): Promise<void> {
    await this.setAuthState({
      user: null,
      isAuthenticated: false
    });
  }

  /**
   * Open the auth modal
   */
  static async openAuthModal(): Promise<void> {
    try {
      await browser.windows.create({
        url: browser.runtime.getURL('auth-modal.html'),
        type: 'popup',
        width: 480,
        height: 600
      });
    } catch (error) {
      console.error('Failed to open auth modal:', error);
    }
  }

  /**
   * Check if auth is required and open modal if needed
   * Returns true if authenticated, false otherwise
   */
  static async checkAuthAndPrompt(): Promise<boolean> {
    const isAuthenticated = await this.isAuthenticated();
    
    if (!isAuthenticated) {
      await this.openAuthModal();
      return false;
    }
    
    return true;
  }
}

/**
 * TODO: Better Auth Integration
 * 
 * When integrating with Better Auth, replace this service with Better Auth's SDK
 * for extension authentication. The Better Auth SDK will provide methods for:
 * 
 * - Authentication state management
 * - Token refresh and management
 * - Cross-platform auth state synchronization
 * - Secure storage of auth tokens
 * 
 * Example Better Auth integration:
 * 
 * ```typescript
 * import { BetterAuth } from 'better-auth-extension';
 * 
 * // Initialize Better Auth
 * const auth = new BetterAuth({
 *   clientId: 'your-client-id',
 *   apiUrl: 'https://your-api.com',
 * });
 * 
 * // Check if user is authenticated
 * const isAuthenticated = await auth.isAuthenticated();
 * 
 * // Get current user
 * const user = await auth.getUser();
 * 
 * // Sign out
 * await auth.signOut();
 * ```
 */
