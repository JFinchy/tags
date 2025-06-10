// Export base configurations
export { baseConfig as tailwindBaseConfig } from "./tailwind.config.base";

// TypeScript configuration re-export
import tsConfigBase from "./tsconfig.base.json";
export { tsConfigBase };

// Configuration utilities
export const configPaths = {
	biome: "./biome.json",
	tailwind: "./tailwind.config.base.ts",
	typescript: "./tsconfig.base.json",
} as const;
