// Placeholder for utility functions
// Will be implemented in future tasks

export function generateId(): string {
	return Math.random().toString(36).substr(2, 9);
}

export function debounce<T extends (...args: any[]) => any>(
	func: T,
	wait: number,
): (...args: Parameters<T>) => void {
	let timeout: ReturnType<typeof setTimeout>;
	return (...args: Parameters<T>) => {
		clearTimeout(timeout);
		timeout = setTimeout(() => func(...args), wait);
	};
}

export function formatDate(date: Date): string {
	return date.toLocaleDateString();
}
