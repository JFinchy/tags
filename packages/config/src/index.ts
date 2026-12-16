// TypeScript configuration re-export
import tsConfigBase from './tsconfig.base.json';
export { tsConfigBase };

// Configuration utilities
export const configPaths = {
  biome: './biome.json',
  typescript: './tsconfig.base.json',
} as const;
