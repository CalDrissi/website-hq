import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev harness so the island runs/verifies standalone, without app-infra.
export default defineConfig({
  plugins: [react()],
  server: { port: 5178 },
  build: { outDir: 'dist-demo' },
});
