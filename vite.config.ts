import { defineConfig } from 'vite';

// 吹膜泡管仿真系统：纯手写 WebGL2 / Canvas，无运行时第三方库
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: false,
    // 仿真 Worker 走 Vite 原生 module worker
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    worker: {
      format: 'es',
    },
  },
  worker: {
    format: 'es',
  },
});
