import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    maxWorkers: 4,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'electron/src/**/*.test.ts',
            'scripts/**/*.test.ts',
            'docs/.vitepress/**/*.test.ts',
            'src/test/**/*.test.ts',
            'plugins/hackdesk.{ai,dictation,hackmd,vault}/**/*.test.ts',
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'renderer',
          sequence: { groupOrder: 1 },
          // Full workbench fixtures are CPU-heavy in jsdom.
          maxWorkers: 2,
          environment: 'jsdom',
          // Let jsdom own Web Storage instead of Node's file-backed globals.
          execArgv: ['--no-experimental-webstorage'],
          setupFiles: ['./src/test/setup.ts'],
          include: ['src/**/*.test.{ts,tsx}', 'plugins/**/*.test.{ts,tsx}'],
          exclude: ['src/test/**', 'plugins/hackdesk.{ai,dictation,hackmd,vault}/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reportsDirectory: '.local/coverage',
      include: [
        'src/**/*.{ts,tsx}',
        'plugins/**/*.{ts,tsx}',
        'electron/src/**/*.ts',
        'scripts/**/*.ts',
        'docs/.vitepress/**/*.ts',
      ],
      exclude: ['**/*.test.*', '**/*.d.ts', 'src/test/**'],
      reporter: ['text-summary', 'json-summary', 'html'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@hackdesk/plugin/main/proposed': path.resolve(__dirname, './src/core/plugin-main-api-proposed.ts'),
      '@hackdesk/plugin/ui/proposed': path.resolve(__dirname, './src/core/plugin-ui-proposed.ts'),
      '@hackdesk/plugin/proposed': path.resolve(__dirname, './src/core/plugin-api-proposed.ts'),
      '@hackdesk/plugin': path.resolve(__dirname, './src/core/plugin-api.ts'),
    },
  },
});
