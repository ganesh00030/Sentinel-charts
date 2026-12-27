import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const VIRTUAL_FIREBASE_CONFIG_ID = 'virtual:firebase-applet-config';
const RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID = `\0${VIRTUAL_FIREBASE_CONFIG_ID}`;

export default defineConfig(() => {
  let resolvedOutDir = 'dist';
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'optional-firebase-applet-config',
        resolveId(id: string): string | null {
          if (id === VIRTUAL_FIREBASE_CONFIG_ID) {
            return RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID;
          }
          return null;
        },
        load(id: string): string | null {
          if (id !== RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID) {
            return null;
          }
          // Never bake firebase-applet-config.json into static JS bundles (which would leak apiKey
          // into dist/ or Capacitor assets). Web & Render load public Firebase config dynamically at
          // runtime via /runtime-firebase-config.js; offline APK builds use CI VITE_FIREBASE_* envs.
          return 'export default {};';
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        configResolved(resolved: { build: { outDir: string } }): void {
          resolvedOutDir = resolved.build.outDir || 'dist';
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, resolvedOutDir);
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const distAistudio = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(distAistudio)) {
            fs.rmSync(distAistudio, {recursive: true, force: true});
          }
          const offlineRetryPath = path.resolve(distDir, 'offline-retry.html');
          if (fs.existsSync(offlineRetryPath)) {
            const configuredBaseUrl = (process.env.VITE_API_BASE_URL?.trim() || '').replace(/\/+$/, '');
            const safeLiteral = configuredBaseUrl.replace(/['"\\<>]/g, '');
            const html = fs.readFileSync(offlineRetryPath, 'utf8');
            fs.writeFileSync(
              offlineRetryPath,
              html.replace(/__VITE_API_BASE_URL__/g, safeLiteral),
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      // @luxalgo/vela charting engine alone is ~1.5 MB minified; split into its own cacheable vendor chunk
      chunkSizeWarningLimit: 1800,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-vela',
                test: /node_modules[\\/]@luxalgo[\\/]vela/,
                priority: 40,
              },
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-motion',
                test: /node_modules[\\/](motion|framer-motion)[\\/]/,
                priority: 25,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-capacitor',
                test: /node_modules[\\/]@capacitor[\\/]/,
                priority: 15,
              },
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
