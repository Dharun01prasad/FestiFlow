import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API base URL is explicit. In local dev the Vite proxy forwards /api to the local API server.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.FESTIFLOW_API_URL ?? 'http://localhost:3000' },
  },
});
