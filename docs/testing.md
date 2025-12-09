# Extension Testing Instructions

## Task 2.1a: Basic WXT Setup & Manifest - TESTING

### Built Extension Location
```
apps/extension/.output/chrome-mv3/
```

### Chrome Loading Instructions

1. **Open Chrome Extensions Page**
   - Navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)

2. **Load Extension**
   - Click "Load unpacked"
   - Select the folder: `apps/extension/.output/chrome-mv3/`
   - Extension should load without errors

3. **Test Extension**
   - Click the extension icon in Chrome toolbar
   - Popup should open (400px width, ~500px height)
   - Test buttons should be functional:
     - "Test Tab API Access" - Should show current tab title
     - "Test Background Communication" - Should communicate with background script
     - "Test Storage API" - Should test Chrome storage

### Expected Results

✅ **Extension loads without errors**
✅ **Popup opens and displays test interface**
✅ **Background script logs appear in extension service worker console**
✅ **API test buttons work correctly**
✅ **No console errors in popup or background contexts**

### Development Build Testing

For hot reloading during development:

```bash
cd apps/extension
pnpm dev
```

Then load the development build from the same `.output/chrome-mv3/` directory.

### Troubleshooting

- **Manifest errors**: Check `apps/extension/wxt.config.ts`
- **Build errors**: Run `pnpm build` and check console output
- **API errors**: Verify permissions in manifest.json
- **Console errors**: Check both popup console (F12) and background script console (chrome://extensions/ → background script "service worker")

### Next Steps

Once all tests pass, Task 2.1a is complete and ready for Task 2.1b: Background Service Worker Foundation. 