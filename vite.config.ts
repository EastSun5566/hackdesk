import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@hackdesk/plugin/ui/proposed': path.resolve(__dirname, './src/core/plugin-ui-proposed.ts'),
      '@hackdesk/plugin/proposed': path.resolve(__dirname, './src/core/plugin-api-proposed.ts'),
      '@hackdesk/plugin': path.resolve(__dirname, './src/core/plugin-api.ts'),
    },
  },

  build: {
    rollupOptions: {
      treeshake: {
        // A component module only has components, so a plugin that uses a button doesn't load the dialogs as well,
        // though `@hackdesk/plugin/ui/proposed` has both.
        moduleSideEffects: (id: string) => !id.startsWith(path.resolve(__dirname, './src/components/')),
      },
    },
  },

  clearScreen: false,
  server: {
    port: Number(process.env.HACKDESK_VITE_PORT ?? '1420'),
    strictPort: true,
  },
  envPrefix: ['VITE_', 'HACKDESK_'],
}));
