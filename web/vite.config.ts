import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const localApi = env.VITE_LOCAL_API_URL || 'http://127.0.0.1:5299';
  const vpsApi = env.VITE_VPS_API_URL || 'https://147.93.155.185:8443';
  const target = env.VITE_PROXY_TARGET || (env.VITE_API_MODE === 'local' ? localApi : vpsApi);
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '0.0.0.0',
      port: 3000,
      strictPort: true,
      allowedHosts: true,
      proxy: {
        '/api': { target, changeOrigin: true, cookieDomainRewrite: '' },
        '/pulse': { target, changeOrigin: true, ws: true, cookieDomainRewrite: '' },
        '/health': { target, changeOrigin: true },
      },
    },
  };
});
