import { defineConfig } from 'vite';

// 상대 경로(base: './')로 빌드하여 dist/ 를 어떤 정적 호스팅 경로에 올려도 동작하게 한다.
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: {
          phaser: ['phaser'],
        },
      },
    },
  },
});
