import { defineConfig } from "wxt";
import { resolve } from "path";

export default defineConfig({
	modules: ['@wxt-dev/module-react'],
	srcDir: resolve(__dirname, 'src'),
	entrypointsDir: resolve(__dirname, 'entrypoints'),
	outDir: resolve(__dirname, 'dist'),
	publicDir: resolve(__dirname, 'public'),
	manifest: {
		name: "Tag Manager",
		description: "Smart tab management with intelligent grouping and tagging",
		version: "0.1.0",
		permissions: ["tabs", "storage", "activeTab", "storage", "scripting","bookmarks", "sessions"],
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
		// background: {
		// 	service_worker: "background.js",
		// 	type: "module",
		// },
		// options_page: "options.html",
		web_accessible_resources: [
			{
				resources: ["assets/*"],
				matches: ["<all_urls>"],
			},
		],
	},
	runner: {
		startUrls: [
			"https://example.com",
			"https://espn.com",
			"https://google.com",
			"https://youtube.com"
		  ],
		  keepProfileChanges: true,
		  chromiumArgs: [
			'--user-data-dir=./.wxt/chrome-data',
			'--disable-extensions-except=./dist/chrome-mv3',
			'--load-extension=./dist/chrome-mv3',
			'--disable-web-security',
			'--disable-features=VizDisplayCompositor'
		  ],
		  openDevtools: false,
		  disabled: false,
	},
});
