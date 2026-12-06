import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Phaser берём с CDN (тег <script> в index.html), а наш код собираем в один index.html.
export default defineConfig({
  resolve: {
    alias: [{ find: /^phaser$/, replacement: fileURLToPath(new URL('./src/phaser-global.ts', import.meta.url)) }],
  },
  plugins: [viteSingleFile()],
});
