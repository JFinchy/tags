"use client";

import React, { createContext, useContext, useState, useEffect } from "react";

// This will be replaced with Better Auth types in the future
export interface User {
  id: string;
  email: string;
  name: string;
  avatar?: string;
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, name: string) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfile: (data: Partial<User>) => Promise<void>;
}

// Create the auth context with default values
const AuthContext = createContext<AuthContextType>({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  signIn: async () => {},
  signUp: async () => {},
  signOut: async () => {},
  updateProfile: async () => {},
});

// Custom hook to use the auth context
export const useAuth = () => useContext(AuthContext);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Mock user data for prototype
  const mockUsers = [
    {
      id: "1",
      email: "user@example.com",
      password: "password123",
      name: "Demo User",
      avatar: "https://api.dicebear.com/7.x/avataaars/svg?seed=demo",
    },
  ];

  // Check for existing session on mount
  useEffect(() => {
    const checkAuth = async () => {
      try {
        // In a real implementation, this would verify the session with the server
        // For the prototype, we'll check localStorage
        const storedUser = localStorage.getItem("auth_user");
        
        if (storedUser) {
          const parsedUser = JSON.parse(storedUser);
          setUser(parsedUser);
        }
      } catch (error) {
        console.error("Auth initialization error:", error);
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, []);

  // Sign in implementation
  const signIn = async (email: string, password: string) => {
    setIsLoading(true);
    
    try {
      // Simulate API call delay
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Mock authentication logic
      const foundUser = mockUsers.find(u => u.email === email && u.password === password);
      
      if (!foundUser) {
        throw new Error("Invalid email or password");
      }
      
      // Create the user object without the password
      const { password: _, ...userWithoutPassword } = foundUser;
      setUser(userWithoutPassword);
      
      // Store in localStorage for persistence
      localStorage.setItem("auth_user", JSON.stringify(userWithoutPassword));
    } catch (error) {
      console.error("Sign in error:", error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  // Sign up implementation
  const signUp = async (email: string, password: string, name: string) => {
    setIsLoading(true);
    
    try {
      // Simulate API call delay
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Check if user already exists
      if (mockUsers.some(u => u.email === email)) {
        throw new Error("User already exists with this email");
      }
      
      // Create new user
      const newUser = {
        id: String(mockUsers.length + 1),
        email,
        password, // In a real app, this would be hashed
        name,
        avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${email}`,
      };
      
      // Add to mock users (in a real app, this would be saved to a database)
      mockUsers.push(newUser);
      
      // Create the user object without the password
      const { password: _, ...userWithoutPassword } = newUser;
      setUser(userWithoutPassword);
      
      // Store in localStorage for persistence
      localStorage.setItem("auth_user", JSON.stringify(userWithoutPassword));
    } catch (error) {
      console.error("Sign up error:", error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  // Sign out implementation
  const signOut = async () => {
    try {
      // Clear user data
      setUser(null);
      
      // Remove from localStorage
      localStorage.removeItem("auth_user");
    } catch (error) {
      console.error("Sign out error:", error);
      throw error;
    }
  };

  // Update profile implementation
  const updateProfile = async (data: Partial<User>) => {
    if (!user) throw new Error("Not authenticated");
    
    try {
      // Simulate API call delay
      await new Promise(resolve => setTimeout(resolve, 500));
      
      // Update user data
      const updatedUser = { ...user, ...data };
      setUser(updatedUser);
      
      // Update in localStorage
      localStorage.setItem("auth_user", JSON.stringify(updatedUser));
      
      return updatedUser;
    } catch (error) {
      console.error("Update profile error:", error);
      throw error;
    }
  };

  // Value object for the context provider
  const value = {
    user,
    isAuthenticated: !!user,
    isLoading,
    signIn,
    signUp,
    signOut,
    updateProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

/**
 * TODO: Better Auth Integration
 * 
 * This is a placeholder for future Better Auth integration.
 * When integrating with Better Auth, you'll need to:
 * 
 * 1. Install Better Auth: npm install better-auth
 * 2. Replace this context with Better Auth's provider
 * 3. Use Better Auth's hooks and methods instead of the mock implementations
 * 
 * Example Better Auth integration:
 * 
 * ```tsx
 * import { BetterAuthProvider, useBetterAuth } from 'better-auth';
 * 
 * // In your root layout
 * <BetterAuthProvider
 *   config={{
 *     apiUrl: process.env.NEXT_PUBLIC_AUTH_API_URL,
 *     clientId: process.env.NEXT_PUBLIC_AUTH_CLIENT_ID,
 *     // Other Better Auth config options
 *   }}
 * >
 *   {children}
 * </BetterAuthProvider>
 * 
 * // In your components
 * const { user, signIn, signOut } = useBetterAuth();
 * ```
 */
