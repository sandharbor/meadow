import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import path from 'node:path';
import { createRequire } from 'node:module';

const lab = import.meta.dirname;
const app = path.resolve(lab, '../app');
const host = (name: string) => path.join(lab, 'src/host', name);
const require = createRequire(import.meta.url);
const builtins = ['fs', 'fs/promises', 'fs-extra', 'graceful-fs', 'express', 'async_hooks', 'child_process', 'perf_hooks', 'timers', 'timers/promises', 'module', 'url', 'crypto'];
const replacements: Record<string, string> = {
  fs: 'fs.ts', 'fs/promises': 'fs-promises.ts', 'fs-extra': 'fs-extra.ts', 'graceful-fs': 'fs.ts',
  express: 'express.ts', async_hooks: 'async-hooks.ts', child_process: 'processes.ts',
  perf_hooks: 'platform.ts', timers: 'timers.ts', 'timers/promises': 'platform.ts', module: 'platform.ts', url: 'platform.ts', crypto: 'crypto.ts',
};
export default defineConfig({
  base: './',
  plugins: [
    { name: 'meadow-browser-host', enforce: 'pre',
      resolveId(source) {
        // Use the CJS process shim for both require('process') and injected
        // globals; the plugin's ESM wrapper gives CJS callers a namespace.
        if (source.startsWith('vite-plugin-node-polyfills/shims/process')) return require.resolve('process/browser.js');
        if (source.startsWith('vite-plugin-node-polyfills/shims/')) return require.resolve(source.replace(/\/$/, ''));
        const name = source.replace(/^node:/, '');
        if (builtins.includes(name)) return host(replacements[name]);
        if (/\/providerRegistry(?:\.js)?$/.test(source)) return host('providers.ts');
        if (source.endsWith('/nativeRustBinaryPath.js')) return host('platform.ts');
        if (source.endsWith('/sourceGit.js')) return host('source-history.ts');
        if (source.endsWith('/generatedBundleVersionGitService.js')) return host('generated-history.ts');
        if (source.endsWith('/previewAccess.js')) return host('preview-access.ts');
      },
      transform(code, id) {
        if (id.startsWith(app) && code.includes('import.meta.url')) {
          return code.replaceAll('import.meta.url', JSON.stringify(`file:///meadow/app${id.slice(app.length)}`));
        }
      },
    },
    react(),
    nodePolyfills({ exclude: [...builtins, 'timers'], globals: { Buffer: true, global: true, process: true } }),
  ],
  resolve: {
    alias: [
      ...builtins.map(name => ({ find: new RegExp(`^(?:node:)?${name}$`), replacement: host(replacements[name]) })),
      { find: 'react', replacement: path.join(lab, 'node_modules/react') },
      { find: 'react-dom', replacement: path.join(lab, 'node_modules/react-dom') },
      { find: 'react-router-dom', replacement: path.join(lab, 'node_modules/react-router-dom') },
    ],
    dedupe: ['react', 'react-dom'],
  },
  define: { 'process.env.MEADOW_HOME_DIRECTORY_OVERRIDE': 'globalThis.__meadowHome' },
  build: {
    target: 'es2022',
    modulePreload: false,
    rollupOptions: {
      input: { index: path.join(lab, 'index.html'), app: path.join(lab, 'app.html'), sw: path.join(lab, 'src/sw.ts') },
      output: { entryFileNames: chunk => chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js' },
    },
  },
});
