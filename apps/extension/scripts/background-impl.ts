// Background script implementation
console.log('🏷️ Tag Manager Background Script Initialized');

// Handle messages from popup, content scripts, and other extension contexts
chrome.runtime.onMessage.addListener((message: any, sender, sendResponse) => {
	console.log("Background received message:", message);
	
	// Simple test message handler
	if (message?.type === 'TEST_MESSAGE') {
		sendResponse({
			success: true,
			message: 'Background script is working!',
			timestamp: new Date().toISOString()
		});
		return true;
	}
	
	// Return test response for other messages
	sendResponse({
		success: false,
		message: 'Message type not yet implemented',
		timestamp: new Date().toISOString()
	});
	
	return true;
});

console.log("Background script setup complete");