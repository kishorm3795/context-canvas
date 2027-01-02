import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    // Coverage counters are added only for test runs (see playwright.config.ts). Babel sees
    // the code as written, so imports and closing braces are not counted.
    react({
      babel: {
        plugins:
          process.env.COVERAGE === 'true'
            ? [['istanbul', { include: ['src/**'], extension: ['.ts', '.tsx'] }]]
            : [],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-flow': ['@xyflow/react'],
          'vendor-three': ['three', '@react-three/fiber', '@react-three/drei'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
