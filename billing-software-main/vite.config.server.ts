import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src/app'),
    },
  },
  build: {
    ssr: 'server/index.ts',
    outDir: 'dist-server',
    emptyOutDir: true,
    rollupOptions: {
      output: [
        {
          format: 'cjs',
          entryFileNames: 'index.cjs',
        },
        {
          format: 'es',
          entryFileNames: 'index.js',
        },
      ],
    },
  },
});
