"use client";

import React, { useState } from "react";
import { Card, Button, Input } from "@tag-manager/ui";
import { useExtensionAuth } from "../../contexts/ExtensionAuthContext";

interface ExtensionAuthModalProps {
  onClose?: () => void;
}

export function ExtensionAuthModal({ onClose }: ExtensionAuthModalProps) {
  const { signIn } = useExtensionAuth();
  const [activeTab, setActiveTab] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const success = await signIn(email, password);
      if (success) {
        if (onClose) onClose();
      } else {
        setError("Invalid email or password");
      }
    } catch (error) {
      setError("An error occurred during sign in");
      console.error("Sign in error:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      // For the prototype, we'll just use the sign in method
      // In a real implementation, this would call a separate sign up API
      const success = await signIn(email, password);
      if (success) {
        if (onClose) onClose();
      } else {
        setError("Failed to create account");
      }
    } catch (error) {
      setError("An error occurred during sign up");
      console.error("Sign up error:", error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-4 max-w-md mx-auto">
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold">Tag Manager</h1>
        {onClose && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="rounded-full"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5"
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </Button>
        )}
      </div>

      <Card>
        <Card.Header>
          <div className="flex border-b">
            <button
              className={`px-4 py-2 font-medium ${
                activeTab === "signin"
                  ? "border-b-2 border-primary text-primary"
                  : "text-gray-500"
              }`}
              onClick={() => setActiveTab("signin")}
            >
              Sign In
            </button>
            <button
              className={`px-4 py-2 font-medium ${
                activeTab === "signup"
                  ? "border-b-2 border-primary text-primary"
                  : "text-gray-500"
              }`}
              onClick={() => setActiveTab("signup")}
            >
              Sign Up
            </button>
          </div>
        </Card.Header>
        <Card.Content>
          {error && (
            <div className="bg-red-50 text-red-600 p-3 rounded-md mb-4 text-sm">
              {error}
            </div>
          )}

          {activeTab === "signin" ? (
            <form onSubmit={handleSignIn} className="space-y-4">
              <Input
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <Input
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <Button
                type="submit"
                variant="primary"
                block
                loading={loading}
                disabled={loading}
              >
                Sign In
              </Button>
            </form>
          ) : (
            <form onSubmit={handleSignUp} className="space-y-4">
              <Input
                label="Name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <Input
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <Input
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <Button
                type="submit"
                variant="primary"
                block
                loading={loading}
                disabled={loading}
              >
                Create Account
              </Button>
            </form>
          )}
        </Card.Content>
        <Card.Footer>
          <p className="text-sm text-gray-500 text-center">
            {activeTab === "signin"
              ? "Don't have an account? "
              : "Already have an account? "}
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() =>
                setActiveTab(activeTab === "signin" ? "signup" : "signin")
              }
            >
              {activeTab === "signin" ? "Sign Up" : "Sign In"}
            </button>
          </p>
        </Card.Footer>
      </Card>
    </div>
  );
}
