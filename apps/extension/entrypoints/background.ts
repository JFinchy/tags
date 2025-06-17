import browser from 'webextension-polyfill';
import { defineBackground } from 'wxt/sandbox';

export default defineBackground(() => {
	console.log('Hello background!', { id: browser.runtime.id });
	
	// Test basic browser API access
	browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
		if (tabs[0]) {
			console.log("Current active tab:", tabs[0].title);
		}
	});

	// Handle messages from popup for testing
	browser.runtime.onMessage.addListener((message: any, sender, sendResponse) => {
		console.log("Background received message:", message);
		
		if (message?.type === 'TEST_MESSAGE') {
			// Send response back to popup
			sendResponse({
				success: true,
				message: 'Background script is working!',
				timestamp: new Date().toISOString()
			});
		}
		
		// Return true to indicate we'll send a response asynchronously
		return true;
	});

	console.log("Background script setup complete");
});
