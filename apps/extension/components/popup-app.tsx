import React, { useState } from "react";
import { 
	Button, 
	Input, 
	Card,
	CardHeader,
	CardContent,
	Badge,
	Stack,
	Container
} from "@tag-manager/ui";

export function PopupApp() {
	const [searchQuery, setSearchQuery] = useState("");
	const [activeWorkspace, setActiveWorkspace] = useState("Personal");

	// Mock data for demonstration
	const workspaces = [
		{ id: 1, name: "Personal", tabCount: 8, isActive: true, color: "#3B82F6" },
		{ id: 2, name: "Work", tabCount: 12, isActive: false, color: "#10B981" },
		{ id: 3, name: "Research", tabCount: 5, isActive: false, color: "#F59E0B" },
	];

	const recentTabs = [
		{ id: 1, title: "GitHub - React Components", url: "github.com", favicon: "🔧" },
		{ id: 2, title: "Figma - Design System", url: "figma.com", favicon: "🎨" },
		{ id: 3, title: "Documentation - Tailwind", url: "tailwindcss.com", favicon: "📚" },
		{ id: 4, title: "Stack Overflow - TypeScript", url: "stackoverflow.com", favicon: "❓" },
	];

	return (
		<Container size="full" padding="none" className="w-96 min-h-[500px] bg-white">
			{/* Header */}
			<div className="px-4 py-3 border-b border-gray-200 bg-gray-50">
				<Stack direction="horizontal" justify="between" align="center">
					<div>
						<h1 className="text-lg font-semibold text-gray-900">Tag Manager</h1>
						<p className="text-xs text-gray-500">Organize your browsing</p>
					</div>
					<Button variant="ghost" size="sm">
						⚙️
					</Button>
				</Stack>
			</div>

			{/* Search */}
			<div className="p-4 border-b border-gray-100">
				<Input
					variant="search"
					size="sm"
					placeholder="Search tabs, workspaces..."
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					className="w-full"
				/>
			</div>

			{/* Active Workspace */}
			<div className="p-4 border-b border-gray-100">
				<div className="flex items-center justify-between mb-3">
					<h3 className="text-sm font-medium text-gray-900">Current Workspace</h3>
					<Badge variant="success" size="sm">Active</Badge>
				</div>
				
				<Card variant="outlined" className="p-3">
					<Stack direction="horizontal" justify="between" align="center">
						<div className="flex items-center space-x-3">
							<div 
								className="w-3 h-3 rounded-full" 
								style={{ backgroundColor: "#3B82F6" }}
							/>
							<div>
								<p className="text-sm font-medium text-gray-900">Personal</p>
								<p className="text-xs text-gray-500">8 tabs active</p>
							</div>
						</div>
						<Button variant="outline" size="sm">
							Switch
						</Button>
					</Stack>
				</Card>
			</div>

			{/* Quick Actions */}
			<div className="p-4 border-b border-gray-100">
				<h3 className="text-sm font-medium text-gray-900 mb-3">Quick Actions</h3>
				<Stack direction="vertical" gap="sm">
					<Button variant="primary" size="sm" className="w-full justify-start">
						➕ Create New Workspace
					</Button>
					<Button variant="outline" size="sm" className="w-full justify-start">
						🏷️ Auto-tag Current Tabs
					</Button>
					<Button variant="outline" size="sm" className="w-full justify-start">
						💤 Suspend Inactive Tabs
					</Button>
				</Stack>
			</div>

			{/* Recent Tabs */}
			<div className="p-4">
				<h3 className="text-sm font-medium text-gray-900 mb-3">Recent Tabs</h3>
				<Stack direction="vertical" gap="xs">
					{recentTabs.map((tab) => (
						<div 
							key={tab.id}
							className="flex items-center space-x-3 p-2 rounded-md hover:bg-gray-50 cursor-pointer group"
						>
							<span className="text-sm">{tab.favicon}</span>
							<div className="flex-1 min-w-0">
								<p className="text-sm font-medium text-gray-900 truncate">
									{tab.title}
								</p>
								<p className="text-xs text-gray-500 truncate">
									{tab.url}
								</p>
							</div>
							<Button 
								variant="ghost" 
								size="sm" 
								className="opacity-0 group-hover:opacity-100 transition-opacity"
							>
								↗️
							</Button>
						</div>
					))}
				</Stack>
			</div>

			{/* Footer */}
			<div className="px-4 py-3 border-t border-gray-200 bg-gray-50">
				<Stack direction="horizontal" justify="between" align="center">
					<Badge variant="outline" size="sm">24 tabs total</Badge>
					<Button variant="link" size="sm">
						Open Dashboard
					</Button>
				</Stack>
			</div>
		</Container>
	);
} 