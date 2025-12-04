import { defineBackground } from 'wxt/sandbox';

export default defineBackground(() => {
  console.log('Hello background!', { id: browser.runtime.id });
  
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'TEST_MESSAGE') {
      sendResponse({
        success: true,
        message: 'Background script is working!',
        timestamp: new Date().toISOString()
      });
    }
    return true;
  });
});