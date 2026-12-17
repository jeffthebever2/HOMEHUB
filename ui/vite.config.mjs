// Builds the Astryx (React) layer of HomeHub into public/ui/.
// The output is committed, like public/assets/tailwind.css, so Vercel and
// Cloudflare Pages keep serving public/ as static files with no build step.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: here,
  base: '/ui/',
  publicDir: false,
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: fileURLToPath(new URL('../public/ui/', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: false,
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      // Astryx marks its modules "use client" for React Server Components; harmless here.
      onwarn(w, warn) { if (w.code === 'MODULE_LEVEL_DIRECTIVE') return; warn(w); },
      input: fileURLToPath(new URL('./main.jsx', import.meta.url)),
      output: {
        entryFileNames: 'hub-ui.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: (a) => (a.names?.[0] || a.name || '').endsWith('.css') ? 'hub-ui.css' : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
