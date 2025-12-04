"use client";

import { useState } from "react";
import { SignInForm } from "../../../components/auth/SignInForm";
import { SignUpForm } from "../../../components/auth/SignUpForm";
import { Card, CardBody } from "@tag-manager/ui";

export default function AuthPrototypePage() {
  const [activeTab, setActiveTab] = useState<"signin" | "signup">("signin");

  return (
    <div className="container mx-auto py-12 px-4">
      <div className="max-w-md mx-auto">
        <h1 className="text-3xl font-bold text-center mb-8">
          Tag Manager Authentication
        </h1>
        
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
        
        <Card variant="bordered" className="w-full">
          <CardBody>
            {activeTab === "signin" ? (
              <SignInForm />
            ) : (
              <SignUpForm />
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
