import { defineConfig } from "wxt";

export default defineConfig({
	srcDir: ".",
	entrypointsDir: "entrypoints",
	publicDir: "public",
	outDir: ".output",
	manifest: {
		name: "Tag Manager",
		description: "Smart tab management with intelligent grouping and tagging",
		version: "0.1.0",
		permissions: ["tabs", "storage", "activeTab", "bookmarks", "sessions"],
		host_permissions: ["<all_urls>"],
		content_security_policy: {
			extension_pages: "script-src 'self'; object-src 'self';",
		},
		action: {
			default_popup: "popup.html",
			default_title: "Tag Manager",
		},
		side_panel: {
			default_path: "sidepanel.html",
		},
		background: {
			service_worker: "background.js",
			type: "module",
		},
		options_page: "options.html",
		web_accessible_resources: [
			{
				resources: ["assets/*"],
				matches: ["<all_urls>"],
			},
		],
	},
	runner: {
		chromiumArgs: ["--disable-web-security"],
	},
});
