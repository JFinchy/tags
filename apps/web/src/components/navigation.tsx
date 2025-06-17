"use client";

import Link from "next/link";
import { Container, Stack, Button } from "@tag-manager/ui";

export function Navigation() {
  return (
    <nav className="border-b border-gray-200 bg-white">
      <Container size="2xl" padding="none">
        <div className="flex items-center justify-between h-16 px-4">
          <div className="flex items-center space-x-8">
            <Link href="/" className="flex items-center space-x-2">
              <div className="w-8 h-8 bg-primary-600 rounded-lg flex items-center justify-center">
                <span className="text-white font-bold text-sm">TM</span>
              </div>
              <span className="text-xl font-semibold text-gray-900">Tag Manager</span>
            </Link>
            
            <div className="hidden md:flex items-center space-x-6">
              <Link 
                href="/playground" 
                className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
              >
                Components
              </Link>
              <Link 
                href="/website-search" 
                className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
              >
                <span className="flex items-center">Website Search <span className="ml-1.5 px-1.5 py-0.5 text-xs bg-primary-100 text-primary-700 rounded-full">Prototype</span></span>
              </Link>
              <Link 
                href="/tag-manager" 
                className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
              >
                Tag Manager
              </Link>
              <Link 
                href="/workspace-manager" 
                className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
              >
                Workspace Manager
              </Link>
              <Link 
                href="/demo" 
                className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
              >
                Demo
              </Link>
            </div>
          </div>
          
          <div className="flex items-center space-x-4">
            <Button variant="outline" size="sm">
              Install Extension
            </Button>
            <Button variant="primary" size="sm">
              Get Started
            </Button>
          </div>
        </div>
      </Container>
    </nav>
  );
}
