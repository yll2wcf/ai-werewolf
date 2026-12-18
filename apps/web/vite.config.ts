import { defineConfig } from 'vite';

export default defineConfig({
  // 当前预装的 React Refresh 包装器与 Vite 的开发转换器不兼容，JSX 交给 Vite 内置转换。
  esbuild: { jsx: 'automatic' },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/tts': 'http://127.0.0.1:8787',
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
});
