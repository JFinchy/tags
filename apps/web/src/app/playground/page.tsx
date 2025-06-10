"use client";

import * as React from "react";
import { 
	Button, 
	Container, 
	Stack, 
	Card, 
	CardBody, 
	CardTitle, 
	CardActions,
	Input,
	Badge,
	Dialog,
	DialogTrigger,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogDescription,
	DialogFooter,
	ThemeSelector
} from "@tag-manager/ui";

export default function PlaygroundPage() {
	const [currentTheme, setCurrentTheme] = React.useState<string>("light");
	const [formData, setFormData] = React.useState({
		name: "",
		email: "",
		message: ""
	});

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		console.log("Form submitted:", formData);
	};

	return (
		<Container size="2xl" padding="lg" className="min-h-screen">
			{/* Header */}
			<Stack direction="vertical" gap="lg" className="py-8">
				<div className="flex items-center justify-between">
					<div>
						<h1 className="text-4xl font-bold">Component Playground</h1>
						<p className="text-lg opacity-70 mt-2">
							DaisyUI + Radix UI components showcase
						</p>
					</div>
					<ThemeSelector 
						value={currentTheme}
						onChange={(theme) => setCurrentTheme(theme)}
					/>
				</div>
			</Stack>

			<Stack direction="vertical" gap="xl">
				{/* Button Components */}
				<Card variant="bordered">
					<CardBody>
						<CardTitle>Button Components</CardTitle>
						<p className="opacity-70 mb-6">
							Various button styles and configurations using DaisyUI classes
						</p>
						
						{/* Color Variants */}
						<div className="mb-6">
							<h3 className="font-semibold mb-3">Color Variants</h3>
							<div className="flex flex-wrap gap-3">
								<Button color="primary">Primary</Button>
								<Button color="secondary">Secondary</Button>
								<Button color="accent">Accent</Button>
								<Button color="neutral">Neutral</Button>
								<Button color="info">Info</Button>
								<Button color="success">Success</Button>
								<Button color="warning">Warning</Button>
								<Button color="error">Error</Button>
							</div>
						</div>

						{/* Style Variants */}
						<div className="mb-6">
							<h3 className="font-semibold mb-3">Style Variants</h3>
							<div className="flex flex-wrap gap-3">
								<Button buttonStyle="solid">Solid</Button>
								<Button variant="outline">Outline</Button>
								<Button variant="ghost">Ghost</Button>
								<Button variant="link">Link</Button>
							</div>
						</div>

						{/* Size Variants */}
						<div className="mb-6">
							<h3 className="font-semibold mb-3">Size Variants</h3>
							<div className="flex flex-wrap gap-3 items-center">
								<Button size="xs">Extra Small</Button>
								<Button size="sm">Small</Button>
								<Button size="md">Medium</Button>
								<Button size="lg">Large</Button>
								<Button size="xl">Extra Large</Button>
							</div>
						</div>

						{/* Special Variants */}
						<div>
							<h3 className="font-semibold mb-3">Special Variants</h3>
							<div className="flex flex-wrap gap-3 items-center">
								<Button wide>Wide Button</Button>
								<Button loading>Loading</Button>
								<Button square>□</Button>
								<Button circle>○</Button>
							</div>
						</div>
					</CardBody>
				</Card>

				{/* Input Components */}
				<Card variant="bordered">
					<CardBody>
						<CardTitle>Input Components</CardTitle>
						<p className="opacity-70 mb-6">
							Form inputs with various states and configurations
						</p>
						
						<div className="grid grid-cols-1 md:grid-cols-2 gap-6">
							{/* Basic Inputs */}
							<div className="space-y-4">
								<h3 className="font-semibold">Basic Inputs</h3>
								<Input 
									label="Standard Input"
									placeholder="Enter text here"
								/>
								<Input 
									label="Email Input"
									type="email"
									placeholder="your@email.com"
								/>
								<Input 
									label="Password Input"
									type="password"
									placeholder="Enter password"
								/>
							</div>

							{/* State Variants */}
							<div className="space-y-4">
								<h3 className="font-semibold">States & Variants</h3>
								<Input 
									label="Error State"
									placeholder="Invalid input"
									error="This field is required"
								/>
								<Input 
									label="Success State"
									placeholder="Valid input"
									color="success"
									helper="This field is valid"
								/>
								<Input 
									label="Large Input"
									inputSize="lg"
									placeholder="Large input field"
								/>
							</div>
						</div>
					</CardBody>
				</Card>

				{/* Badge Components */}
				<Card variant="bordered">
					<CardBody>
						<CardTitle>Badge Components</CardTitle>
						<p className="opacity-70 mb-6">
							Status indicators and labels using DaisyUI badge classes
						</p>
						
						{/* Color Variants */}
						<div className="mb-6">
							<h3 className="font-semibold mb-3">Color Variants</h3>
							<div className="flex flex-wrap gap-2">
								<Badge color="primary">Primary</Badge>
								<Badge color="secondary">Secondary</Badge>
								<Badge color="accent">Accent</Badge>
								<Badge color="neutral">Neutral</Badge>
								<Badge color="info">Info</Badge>
								<Badge color="success">Success</Badge>
								<Badge color="warning">Warning</Badge>
								<Badge color="error">Error</Badge>
							</div>
						</div>

						{/* Style Variants */}
						<div className="mb-6">
							<h3 className="font-semibold mb-3">Style Variants</h3>
							<div className="flex flex-wrap gap-2">
								<Badge color="primary">Default</Badge>
								<Badge variant="outline" color="primary">Outline</Badge>
								<Badge variant="ghost" color="primary">Ghost</Badge>
							</div>
						</div>

						{/* Size Variants */}
						<div>
							<h3 className="font-semibold mb-3">Size Variants</h3>
							<div className="flex flex-wrap gap-2 items-center">
								<Badge size="xs" color="primary">XS</Badge>
								<Badge size="sm" color="primary">SM</Badge>
								<Badge size="md" color="primary">MD</Badge>
								<Badge size="lg" color="primary">LG</Badge>
								<Badge size="xl" color="primary">XL</Badge>
							</div>
						</div>
					</CardBody>
				</Card>

				{/* Card Components */}
				<Card variant="bordered">
					<CardBody>
						<CardTitle>Card Components</CardTitle>
						<p className="opacity-70 mb-6">
							Card layouts with different variants and configurations
						</p>
						
						<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
							{/* Default Card */}
							<Card variant="bordered" size="sm">
								<CardBody>
									<CardTitle>Default Card</CardTitle>
									<p>This is a standard card with bordered variant.</p>
									<CardActions>
										<Button size="sm" color="primary">Action</Button>
									</CardActions>
								</CardBody>
							</Card>

							{/* Compact Card */}
							<Card variant="compact" size="sm">
								<CardBody>
									<CardTitle>Compact Card</CardTitle>
									<p>This card uses the compact variant for tighter spacing.</p>
									<CardActions>
										<Button size="sm" color="secondary">Action</Button>
									</CardActions>
								</CardBody>
							</Card>

							{/* Glass Card */}
							<Card variant="glass" size="sm">
								<CardBody>
									<CardTitle>Glass Card</CardTitle>
									<p>This card has a glass/frosted effect.</p>
									<CardActions>
										<Button size="sm" color="accent">Action</Button>
									</CardActions>
								</CardBody>
							</Card>
						</div>
					</CardBody>
				</Card>

				{/* Dialog Component */}
				<Card variant="bordered">
					<CardBody>
						<CardTitle>Dialog Component</CardTitle>
						<p className="opacity-70 mb-6">
							Modal dialogs using Radix UI with DaisyUI styling
						</p>
						
						<Dialog>
							<DialogTrigger asChild>
								<Button color="primary">Open Dialog</Button>
							</DialogTrigger>
							<DialogContent size="md">
								<DialogHeader>
									<DialogTitle>Example Dialog</DialogTitle>
									<DialogDescription>
										This is a modal dialog built with Radix UI and styled with DaisyUI.
									</DialogDescription>
								</DialogHeader>
								<div className="py-4">
									<Input 
										label="Name"
										placeholder="Enter your name"
									/>
								</div>
								<DialogFooter>
									<Button variant="ghost">Cancel</Button>
									<Button color="primary">Save</Button>
								</DialogFooter>
							</DialogContent>
						</Dialog>
					</CardBody>
				</Card>

				{/* Form Example */}
				<Card variant="bordered">
					<CardBody>
						<CardTitle>Complete Form Example</CardTitle>
						<p className="opacity-70 mb-6">
							A complete form showcasing all components working together
						</p>
						
						<form onSubmit={handleSubmit} className="space-y-4">
							<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
								<Input
									label="Full Name"
									placeholder="Enter your full name"
									value={formData.name}
									onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
									required
								/>
								<Input
									label="Email Address"
									type="email"
									placeholder="Enter your email"
									value={formData.email}
									onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
									required
								/>
							</div>
							<Input
								label="Message"
								placeholder="Enter your message"
								value={formData.message}
								onChange={(e) => setFormData(prev => ({ ...prev, message: e.target.value }))}
								required
							/>
							<div className="flex gap-2">
								<Button type="submit" color="primary">
									Submit Form
								</Button>
								<Button 
									type="button" 
									variant="outline"
									onClick={() => setFormData({ name: "", email: "", message: "" })}
								>
									Reset
								</Button>
							</div>
						</form>
					</CardBody>
				</Card>
			</Stack>
		</Container>
	);
} 