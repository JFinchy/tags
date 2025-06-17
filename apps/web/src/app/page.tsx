"use client";

import { Button, Container, Stack, Card, CardHeader, CardContent } from "@tag-manager/ui";
import Link from "next/link";

export default function HomePage() {
	return (
		<Container size="2xl" padding="lg" className="min-h-screen">
			{/* Hero Section */}
			<Stack direction="vertical" gap="2xl" align="center" className="py-16">
				<div className="text-center space-y-6">
					<h1 className="text-6xl font-bold text-gray-900">
						Tag Manager
					</h1>
					<p className="text-xl text-gray-600 max-w-2xl mx-auto">
						A smart tab management system with intelligent grouping, tagging, and organization features. 
						Keep your browsing organized and boost your productivity.
					</p>
				</div>

				{/* Action Buttons */}
				<Stack direction="horizontal" gap="md" className="mt-8">
					<Button variant="primary" size="lg" asChild>
						<a href="https://chrome.google.com/webstore" target="_blank" rel="noopener noreferrer">
							📱 Install Extension
						</a>
					</Button>
					<Button variant="outline" size="lg" asChild>
						<Link href="/website-search">
							🔍 Try Demo
						</Link>
					</Button>
					<Button variant="ghost" size="lg" asChild>
						<Link href="/playground">
							🎨 Components
						</Link>
					</Button>
				</Stack>
			</Stack>

			{/* Prototype Pages */}
			<Stack direction="vertical" gap="lg" className="mt-16">
				<h2 className="text-3xl font-bold text-center text-gray-900 mb-8">
					Try the Prototypes
				</h2>
				
				<div className="grid grid-cols-1 md:grid-cols-3 gap-6">
					<Card variant="elevated" className="hover:shadow-lg transition-shadow cursor-pointer">
						<Link href="/website-search" className="block">
							<CardHeader>
								<h3 className="text-xl font-semibold text-gray-900">🔍 Website Search</h3>
							</CardHeader>
							<CardContent>
								<p className="text-gray-600">
									Search and manage your websites by tags with a clean grid layout and powerful filtering.
								</p>
							</CardContent>
						</Link>
					</Card>

					<Card variant="elevated" className="hover:shadow-lg transition-shadow cursor-pointer">
						<Link href="/tag-manager" className="block">
							<CardHeader>
								<h3 className="text-xl font-semibold text-gray-900">🏷️ Tag Manager</h3>
							</CardHeader>
							<CardContent>
								<p className="text-gray-600">
									Organize and manage your tags with a comprehensive list view and editing capabilities.
								</p>
							</CardContent>
						</Link>
					</Card>

					<Card variant="elevated" className="hover:shadow-lg transition-shadow cursor-pointer">
						<Link href="/workspace-manager" className="block">
							<CardHeader>
								<h3 className="text-xl font-semibold text-gray-900">📁 Workspace Manager</h3>
							</CardHeader>
							<CardContent>
								<p className="text-gray-600">
									Manage workspaces and available tabs with a tabbed interface and filtering options.
								</p>
							</CardContent>
						</Link>
					</Card>
				</div>
			</Stack>

			{/* Feature Cards */}
			<Stack direction="vertical" gap="lg" className="mt-16">
				<h2 className="text-3xl font-bold text-center text-gray-900 mb-8">
					Features
				</h2>
				
				<div className="grid grid-cols-1 md:grid-cols-3 gap-6">
					<Card variant="elevated">
						<CardHeader>
							<h3 className="text-xl font-semibold text-gray-900">🏷️ Smart Tagging</h3>
						</CardHeader>
						<CardContent>
							<p className="text-gray-600">
								Automatically categorize and tag your tabs based on content and domain patterns.
							</p>
						</CardContent>
					</Card>

					<Card variant="elevated">
						<CardHeader>
							<h3 className="text-xl font-semibold text-gray-900">📁 Workspace Management</h3>
						</CardHeader>
						<CardContent>
							<p className="text-gray-600">
								Organize tabs into workspaces for different projects, contexts, or workflows.
							</p>
						</CardContent>
					</Card>

					<Card variant="elevated">
						<CardHeader>
							<h3 className="text-xl font-semibold text-gray-900">⚡ Performance</h3>
						</CardHeader>
						<CardContent>
							<p className="text-gray-600">
								Suspend inactive tabs automatically to reduce memory usage and improve browser performance.
							</p>
						</CardContent>
					</Card>
				</div>
			</Stack>

			{/* Tech Stack */}
			<Stack direction="vertical" gap="md" className="mt-16 py-8 border-t border-gray-200">
				<h3 className="text-lg font-semibold text-center text-gray-700">
					Built with Modern Technology
				</h3>
				<div className="flex justify-center items-center space-x-8 text-sm text-gray-500">
					<span>⚡ Turborepo</span>
					<span>🚀 Next.js 15</span>
					<span>🎨 Tailwind CSS</span>
					<span>📦 TypeScript</span>
					<span>🧩 WXT</span>
				</div>
			</Stack>
		</Container>
	);
}
