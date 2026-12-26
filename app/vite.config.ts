import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'path';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      ...(process.env.TASK17_STAGE==='1'?{'../../firebase-applet-config.json': path.resolve(rootDir,'.task17-stage/firebase-applet-config.json')}:{}),
      '@': path.resolve(rootDir, '.'),
    },
  },
});
