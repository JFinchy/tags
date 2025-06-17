import React, { useState } from "react";

export function PopupApp() {
	const [message, setMessage] = useState("Tag Manager Extension Loaded!");

	// Test message passing with background script
	const testBackgroundCommunication = () => {
		// Send a test message to background script
		chrome.runtime.sendMessage({ type: 'TEST_MESSAGE', data: 'Hello from popup!' })
			.then((response) => {
				console.log('Response from background:', response);
				setMessage('✅ Communication with background script successful!');
			})
			.catch((error) => {
				console.error('Error communicating with background:', error);
				setMessage('❌ Communication failed - this is expected for now');
			});
	};

	return (
		<div className="w-96 min-h-[500px] bg-white p-4">
			{/* Header */}
			<div className="border-b border-gray-200 pb-4 mb-4">
				<h1 className="text-lg font-semibold text-gray-900">Tag Manager</h1>
				<p className="text-sm text-gray-500">Browser Extension v0.1.0</p>
			</div>

			{/* Status */}
			<div className="space-y-4">
				<div className="p-3 bg-blue-50 border border-blue-200 rounded-md">
					<p className="text-sm text-blue-800">{message}</p>
				</div>

				{/* Test Buttons */}
				<div className="space-y-2">
					<button
						onClick={testBackgroundCommunication}
						className="w-full px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
					>
						Test Background Communication
					</button>
					
					<button
						onClick={() => {
							// Test tab API access
							chrome.tabs.query({ active: true, currentWindow: true })
								.then((tabs) => {
									if (tabs[0]) {
										setMessage(`✅ Current tab: ${tabs[0].title}`);
									}
								})
								.catch((error) => {
									console.error('Tab API error:', error);
									setMessage('❌ Tab API access failed');
								});
						}}
						className="w-full px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 transition-colors"
					>
						Test Tab API Access
					</button>

					<button
						onClick={() => {
							// Test storage API
							chrome.storage.local.set({ testKey: 'testValue' })
								.then(() => {
									setMessage('✅ Storage API working!');
								})
								.catch((error) => {
									console.error('Storage API error:', error);
									setMessage('❌ Storage API failed');
								});
						}}
						className="w-full px-4 py-2 bg-purple-600 text-white rounded-md hover:bg-purple-700 transition-colors"
					>
						Test Storage API
					</button>
				</div>

				{/* Development Info */}
				<div className="mt-6 p-3 bg-gray-50 border border-gray-200 rounded-md">
					<h3 className="text-sm font-medium text-gray-900 mb-2">Development Status</h3>
					<ul className="text-xs text-gray-600 space-y-1">
						<li>✅ WXT Framework configured</li>
						<li>✅ Basic popup entry point working</li>
						<li>✅ Background script loaded</li>
						<li>✅ Tailwind CSS styling active</li>
						<li>🔄 Testing browser APIs...</li>
					</ul>
				</div>
			</div>
		</div>
	);
} 