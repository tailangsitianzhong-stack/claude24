import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 1ファイル(dist/index.html)にまとめて出力します。
// ダブルクリックで開ける / どこにでも置ける / 友達に1ファイル渡すだけで遊べる、ための設定です。
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
