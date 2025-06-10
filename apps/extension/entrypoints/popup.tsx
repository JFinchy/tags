import React from "react";
import { createRoot } from "react-dom/client";

function PopupApp() {
	return (
		<div className="w-96 min-h-[500px] p-4">
			<h1 className="text-xl font-bold mb-4">Tag Manager</h1>
			<p className="text-gray-600">Extension popup placeholder</p>
		</div>
	);
}

const container = document.getElementById("root");
if (container) {
	const root = createRoot(container);
	root.render(<PopupApp />);
}
