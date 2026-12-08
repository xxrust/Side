import {defineConfig} from 'vite';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));
const {version} = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  plugins: [
    {
      name: 'agentcv-build-version',
      transformIndexHtml: html => html.replaceAll('%AGENTCV_VERSION%', version),
    },
  ],
  clearScreen: false,
  server: {port: 1420, strictPort: true},
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'index.html'),
        v2: resolve(rootDir, 'v2.html'),
        runtime: resolve(rootDir, 'runtime.html'),
      },
    },
  },
});
