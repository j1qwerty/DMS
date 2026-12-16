import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig(({ mode }) => {
  const localApi =
    loadEnv(mode, process.cwd(), 'VITE_').VITE_LOCAL_API_URL || 'http://127.0.0.1:5299';
  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': localApi,
        '/pulse': { target: localApi, ws: true },
        '/health': localApi,
      },
    },
  };
});
