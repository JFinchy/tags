"use client";

import React from "react";
import { Button } from "@tag-manager/ui";
import { useExtensionAuth } from "../../contexts/ExtensionAuthContext";

export function AuthStatus() {
  const { user, isAuthenticated, isLoading, signOut, openAuthModal } = useExtensionAuth();

  if (isLoading) {
    return (
      <div className="flex justify-center items-center p-4">
        <div className="loading loading-spinner loading-md"></div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="p-4 flex flex-col gap-4">
        <div className="alert alert-warning">
          <svg xmlns="http://www.w3.org/2000/svg" className="stroke-current shrink-0 h-6 w-6" fill="none" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <span>You need to sign in to use this extension</span>
        </div>
        <Button 
          variant="primary"
          block
          onClick={openAuthModal}
        >
          Sign In
        </Button>
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="flex items-center gap-3 mb-4">
        <div className="avatar">
          <div className="w-12 rounded-full ring ring-primary ring-offset-base-100 ring-offset-2">
            <img src={user?.avatar} alt={user?.name} />
          </div>
        </div>
        <div>
          <h3 className="font-bold">{user?.name}</h3>
          <p className="text-sm text-gray-600">{user?.email}</p>
        </div>
      </div>
      
      <div className="divider"></div>
      
      <Button 
        variant="error" 
        buttonStyle="outline"
        size="sm"
        onClick={signOut}
      >
        Sign Out
      </Button>
    </div>
  );
}
