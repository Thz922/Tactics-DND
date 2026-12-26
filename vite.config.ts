import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    // Phaser 的 SVG loader 无法读取内联的 data URL；所有资源保持独立文件输出。
    assetsInlineLimit: 0,
  },
});
