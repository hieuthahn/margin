import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['tests/oracles/**/*.oracle.test.mjs'], environment: 'node' } });
