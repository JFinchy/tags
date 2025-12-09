import { defineConfig } from "wxt";
import { resolve } from "node:path";

console.log("WXT Config Loaded. CWD:", process.cwd());

export default defineConfig({
	modules: ['@wxt-dev/module-react'],
    // ... other config ...
	manifest: {
		name: "Tag Manager",
		description: "Smart tab management with intelligent grouping and tagging",
		version: "0.1.0",
		permissions: ["tabs", "storage", "activeTab", "scripting","bookmarks", "sessions", "tabGroups"],
		host_permissions: ["<all_urls>"],
		content_security_policy: {
			extension_pages: "script-src 'self' http://localhost:3000; object-src 'self';",
			sandbox: "sandbox allow-scripts;"
		},
		action: {
			default_popup: "popup.html",
			default_title: "Tag Manager",
		},
		// side_panel: {
		// 	default_path: "sidepanel.html",
		// },
		background: {
			service_worker: "background.js",
			type: "module",
		},
		// options_page: "options.html",
		web_accessible_resources: [
			{
				resources: ["assets/*"],
				matches: ["<all_urls>"],
			},
		],
		commands: {
			"open-tab-search": {
				"suggested_key": {
					"default": "Ctrl+Shift+Y",
					"mac": "Command+Shift+Y"
				},
				"description": "Open Tab Search Dialog"
			}
		},
	},
	runner: {
		startUrls: [
			"chrome://extensions",
			"https://example.com",
			"https://espn.com",
			"https://google.com",
			"https://youtube.com"
		  ],
		  keepProfileChanges: true,
		  openDevtools: false,
		  disabled: false,
	},
});
