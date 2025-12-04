"use client";

import { useState } from "react";
import { Button, Card, CardBody } from "@tag-manager/ui";
import { SignInForm } from "./SignInForm";
import { SignUpForm } from "./SignUpForm";

interface ExtensionAuthModalProps {
  onClose?: () => void;
  defaultTab?: "signin" | "signup";
}

export function ExtensionAuthModal({ 
  onClose, 
  defaultTab = "signin" 
}: ExtensionAuthModalProps) {
  const [activeTab, setActiveTab] = useState<"signin" | "signup">(defaultTab);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <Card variant="bordered" className="w-full max-w-md mx-4">
        <CardBody>
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-xl font-bold">Tag Manager</h2>
            {onClose && (
              <button 
                onClick={onClose}
                className="btn btn-sm btn-circle btn-ghost"
              >
                ✕
              </button>
            )}
          </div>
          
          <div className="tabs tabs-boxed mb-6 justify-center">
            <a 
              className={`tab ${activeTab === "signin" ? "tab-active" : ""}`}
              onClick={() => setActiveTab("signin")}
            >
              Sign In
            </a>
            <a 
              className={`tab ${activeTab === "signup" ? "tab-active" : ""}`}
              onClick={() => setActiveTab("signup")}
            >
              Sign Up
            </a>
          </div>
          
          {activeTab === "signin" ? (
            <SignInForm />
          ) : (
            <SignUpForm />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
