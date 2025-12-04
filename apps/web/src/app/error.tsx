'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { 
  HomeIcon, 
  ArrowPathIcon,
  ExclamationTriangleIcon,
  BugAntIcon,
  CpuChipIcon,
  ClipboardDocumentIcon
} from '@heroicons/react/24/outline';

interface ErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function Error({ error, reset }: ErrorProps) {
  const [memoryUsage, setMemoryUsage] = useState(87);
  const [tabsAffected, setTabsAffected] = useState(23);
  const [isRestarting, setIsRestarting] = useState(false);
  const [errorCopied, setErrorCopied] = useState(false);

  useEffect(() => {
    // Simulate browser memory fluctuation
    const interval = setInterval(() => {
      setMemoryUsage(prev => Math.max(60, Math.min(99, prev + Math.floor(Math.random() * 10) - 5)));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleRestart = () => {
    setIsRestarting(true);
    setTimeout(() => {
      setIsRestarting(false);
      reset();
    }, 2000);
  };

  const copyErrorInfo = async () => {
    const errorInfo = `
Error: ${error.message}
Digest: ${error.digest || 'N/A'}
Time: ${new Date().toISOString()}
User Agent: ${navigator.userAgent}
`;
    
    try {
      await navigator.clipboard.writeText(errorInfo);
      setErrorCopied(true);
      setTimeout(() => setErrorCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy error info');
    }
  };

  const errorMessages = [
    "Your browser just had a moment... like when you have too many tabs open",
    "Something crashed harder than Chrome with 200 tabs",
    "The digital equivalent of 'Have you tried turning it off and on again?'",
    "Error 500: Even our tab manager needs some tab management"
  ];

  const [currentMessage, setCurrentMessage] = useState(0);

  useEffect(() => {
    const messageInterval = setInterval(() => {
      setCurrentMessage(prev => (prev + 1) % errorMessages.length);
    }, 4000);
    return () => clearInterval(messageInterval);
  }, []);

  const troubleshootingSteps = [
    { icon: '🔄', text: 'Try refreshing the page', action: () => window.location.reload() },
    { icon: '🧹', text: 'Clear your browser cache', action: null },
    { icon: '📱', text: 'Close some tabs (we know you have 40+)', action: null },
    { icon: '🆘', text: 'Report this error to our team', action: copyErrorInfo }
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-red-50 via-white to-orange-50">
      {/* Browser Memory Warning */}
      <div className="absolute top-8 right-8 bg-white rounded-lg shadow-lg p-4 border-l-4 border-red-400">
        <div className="flex items-center gap-2 mb-2">
          <ExclamationTriangleIcon className="h-5 w-5 text-red-500" />
          <span className="text-sm font-medium text-red-800">Browser Alert</span>
        </div>
        <div className="text-sm text-red-700">
          <div>Memory Usage: <span className="font-bold text-red-600">{memoryUsage}%</span></div>
          <div>Tabs Affected: <span className="font-bold text-red-600">{tabsAffected}</span></div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex items-center justify-center min-h-screen p-8">
        <div className="max-w-4xl mx-auto text-center">
          {/* Big 500 with Crash Theme */}
          <div className="mb-8">
            <div className="relative inline-block">
              <div className="text-9xl font-bold text-gray-200 select-none">500</div>
              
              {/* Crashed Browser Window */}
              <div className="absolute top-0 left-1/2 transform -translate-x-1/2 -translate-y-4">
                <div className="bg-white border-2 border-red-300 rounded-lg shadow-xl p-4 animate-pulse">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-3 h-3 bg-red-500 rounded-full"></div>
                    <div className="w-3 h-3 bg-red-400 rounded-full"></div>
                    <div className="w-3 h-3 bg-red-300 rounded-full"></div>
                  </div>
                  <div className="text-xs text-red-600 font-mono">
                    💥 CRASH DETECTED
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Error Message */}
          <div className="mb-8">
            <h1 className="text-4xl font-bold text-gray-900 mb-4 flex items-center justify-center gap-3">
              <BugAntIcon className="h-10 w-10 text-red-500 animate-bounce" />
              Houston, we have a problem
            </h1>
            <div className="text-xl text-gray-600 mb-6 max-w-2xl mx-auto min-h-[2rem]">
              <p className="transition-all duration-500">
                {errorMessages[currentMessage]}
              </p>
            </div>
          </div>

          {/* Error Details Card */}
          <div className="bg-white rounded-xl shadow-lg p-6 mb-8 max-w-2xl mx-auto border-l-4 border-red-400">
            <div className="flex items-start gap-3">
              <CpuChipIcon className="h-6 w-6 text-red-500 flex-shrink-0 mt-1" />
              <div className="flex-1 text-left">
                <h3 className="font-semibold text-gray-900 mb-2">Technical Details</h3>
                <div className="space-y-2 text-sm">
                  <div>
                    <span className="font-medium text-gray-700">Error:</span>
                    <code className="ml-2 bg-gray-100 px-2 py-1 rounded text-red-600 text-xs">
                      {error.message || 'Something went wrong'}
                    </code>
                  </div>
                  {error.digest && (
                    <div>
                      <span className="font-medium text-gray-700">Digest:</span>
                      <code className="ml-2 bg-gray-100 px-2 py-1 rounded text-gray-600 text-xs">
                        {error.digest}
                      </code>
                    </div>
                  )}
                  <div>
                    <span className="font-medium text-gray-700">Time:</span>
                    <span className="ml-2 text-gray-600 text-xs">
                      {new Date().toLocaleString()}
                    </span>
                  </div>
                </div>
                
                <button
                  onClick={copyErrorInfo}
                  className={`mt-3 btn btn-sm btn-outline gap-2 ${errorCopied ? 'btn-success' : ''}`}
                >
                  <ClipboardDocumentIcon className="h-4 w-4" />
                  {errorCopied ? 'Copied!' : 'Copy Error Info'}
                </button>
              </div>
            </div>
          </div>

          {/* Troubleshooting Steps */}
          <div className="mb-8">
            <h2 className="text-xl font-semibold text-gray-800 mb-4">
              Let's try to fix this:
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl mx-auto">
              {troubleshootingSteps.map((step, index) => (
                <button
                  key={index}
                  onClick={step.action || undefined}
                  disabled={!step.action}
                  className={`group bg-white rounded-lg border border-gray-200 p-4 text-left transition-all duration-200 ${
                    step.action 
                      ? 'hover:shadow-md hover:border-primary-300 cursor-pointer' 
                      : 'opacity-60 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl group-hover:scale-110 transition-transform">
                      {step.icon}
                    </span>
                    <span className="font-medium text-gray-700 group-hover:text-primary-600">
                      {step.text}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
            <button
              onClick={handleRestart}
              disabled={isRestarting}
              className={`btn btn-primary btn-lg gap-2 group ${isRestarting ? 'loading' : ''}`}
            >
              {!isRestarting && (
                <ArrowPathIcon className="h-5 w-5 group-hover:-rotate-180 transition-transform duration-300" />
              )}
              {isRestarting ? 'Restarting...' : 'Try Again'}
            </button>
            
            <Link
              href="/"
              className="btn btn-outline btn-lg gap-2 group"
            >
              <HomeIcon className="h-5 w-5 group-hover:scale-110 transition-transform" />
              Go Home Safely
            </Link>

            <Link
              href="/internal/modal-demo"
              className="btn btn-ghost btn-lg gap-2 group"
            >
              <span className="group-hover:rotate-12 transition-transform">🎭</span>
              Test Modal Demo
            </Link>
          </div>

          {/* Helpful Message */}
          <div className="mt-12 p-6 bg-blue-50 rounded-lg border border-blue-200 max-w-lg mx-auto">
            <div className="flex items-start gap-3">
              <div className="text-2xl">💡</div>
              <div className="text-left">
                <h3 className="font-medium text-blue-900 mb-1">Pro Tip</h3>
                <p className="text-sm text-blue-700">
                  If this keeps happening, try closing some browser tabs. 
                  We know you have at least {tabsAffected} open right now.
                </p>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="mt-8 text-center">
            <div className="inline-flex items-center gap-1 text-xs text-gray-400">
              <span>Error handled by Tab Manager</span>
              <span className="text-red-400">💥</span>
              <span>Because even our errors are organized</span>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Error Particles */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        {[...Array(8)].map((_, i) => (
          <div
            key={i}
            className="absolute text-red-400 opacity-20 animate-ping"
            style={{
              left: `${Math.random() * 100}%`,
              top: `${Math.random() * 100}%`,
              animationDelay: `${i * 0.3}s`,
              animationDuration: `${2 + Math.random() * 2}s`
            }}
          >
            {['💥', '❌', '⚠️', '🔧', '🐛', '💀', '🚨', '⛔'][i]}
          </div>
        ))}
      </div>
    </div>
  );
}