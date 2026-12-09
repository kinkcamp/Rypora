import { defineConfig, type UserConfig } from 'vite';
import type { UserConfig as VitestUserConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

type RyporaConfig = UserConfig & { test: VitestUserConfig['test'] };

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    // Vitest runs with SSR resolution; component tests need Svelte's browser entry.
    conditions: ['browser'],
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true
  },
  preview: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true
  },
  test: {
    environment: 'jsdom',
    // Node 24's opt-in global Storage shadows jsdom unless disabled before workers start.
    pool: 'forks',
    poolOptions: {
      forks: { execArgv: ['--no-experimental-webstorage'] },
    },
    setupFiles: ['./tests/setup.ts'],
    include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/lib/**/*.ts', 'src/components/**/*.svelte']
    }
  }
} as RyporaConfig);
