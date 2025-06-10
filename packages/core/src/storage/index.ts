// Placeholder for storage abstractions
// Will be implemented in future tasks

export interface StorageProvider {
	get(key: string): Promise<any>;
	set(key: string, value: any): Promise<void>;
	remove(key: string): Promise<void>;
	clear(): Promise<void>;
}

export class BrowserStorageService implements StorageProvider {
	async get(key: string): Promise<any> {
		// Placeholder implementation
		return null;
	}

	async set(key: string, value: any): Promise<void> {
		// Placeholder implementation
	}

	async remove(key: string): Promise<void> {
		// Placeholder implementation
	}

	async clear(): Promise<void> {
		// Placeholder implementation
	}
}
