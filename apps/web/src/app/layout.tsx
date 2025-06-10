import type { Metadata } from "next";
import localFont from "next/font/local";
import { Container, Stack, Button } from "@tag-manager/ui";
import Link from "next/link";
import "./globals.css";
import "@tag-manager/ui/styles/globals.css";

const geistSans = localFont({
	src: "./fonts/GeistVF.woff",
	variable: "--font-geist-sans",
});
const geistMono = localFont({
	src: "./fonts/GeistMonoVF.woff",
	variable: "--font-geist-mono",
});

export const metadata: Metadata = {
	title: "Tag Manager - Smart Tab Organization",
	description: "Organize your tabs with intelligent workspaces, tagging, and automation",
};

function Navigation() {
	return (
		<nav className="border-b border-gray-200 bg-white">
			<Container size="2xl" padding="none">
				<div className="flex items-center justify-between h-16 px-4">
					<div className="flex items-center space-x-8">
						<Link href="/" className="flex items-center space-x-2">
							<div className="w-8 h-8 bg-primary-600 rounded-lg flex items-center justify-center">
								<span className="text-white font-bold text-sm">TM</span>
							</div>
							<span className="text-xl font-semibold text-gray-900">Tag Manager</span>
						</Link>
						
						<div className="hidden md:flex items-center space-x-6">
							<Link 
								href="/playground" 
								className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
							>
								Components
							</Link>
							<Link 
								href="/dashboard" 
								className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
							>
								Dashboard
							</Link>
							<Link 
								href="/workspaces" 
								className="text-gray-600 hover:text-gray-900 transition-colors font-medium"
							>
								Workspaces
							</Link>
						</div>
					</div>
					
					<div className="flex items-center space-x-4">
						<Button variant="outline" size="sm">
							Install Extension
						</Button>
						<Button variant="primary" size="sm">
							Get Started
						</Button>
					</div>
				</div>
			</Container>
		</nav>
	);
}

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html lang="en">
			<body className={`${geistSans.variable} ${geistMono.variable} antialiased bg-gray-50 min-h-screen`}>
				<Navigation />
				<main className="flex-1">
					{children}
				</main>
			</body>
		</html>
	);
}
