import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    // NOTE: there is deliberately no `define` for GEMINI_API_KEY.
    //
    // `define` performs a literal text substitution at build time, so inlining
    // the key here would bake the secret into dist/assets/*.js — readable by
    // anyone who loads the page. The key now lives only in the server process,
    // which exchanges it for short-lived ephemeral tokens (see server.ts).
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify - file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
