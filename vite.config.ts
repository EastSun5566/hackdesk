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

  clearScreen: false,
  server: {
    port: Number(process.env.HACKDESK_VITE_PORT ?? '1420'),
    strictPort: true,
  },
  envPrefix: ['VITE_', 'HACKDESK_'],
}));
