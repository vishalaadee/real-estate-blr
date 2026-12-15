import { defineConfig } from 'vite';

// Relative asset paths: the same build works at a domain root (Cloudflare Pages) and under
// /real-estate-blr/ (GitHub Pages project site). The app fetches its data with relative URLs too.
export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
