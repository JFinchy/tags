// Placeholder for core types
// Will be implemented in future tasks

export interface Workspace {
	id: string;
	name: string;
	color?: string;
	isActive: boolean;
	lastAccessed: Date;
}

export interface Tab {
	id: string;
	url: string;
	title: string;
	workspaceId: string;
	isActive: boolean;
}

export interface Tag {
	id: string;
	name: string;
	color: string;
	count: number;
}
