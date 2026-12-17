import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

// `vite build --mode node` builds only the browser app (dist/client) for the
// self-hosted Node/Docker server; the default mode targets Cloudflare Workers.
const extraHosts = (process.env.ALLOWED_HOSTS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export default defineConfig(({ mode }) => {
  const node = mode === 'node';
  return {
    plugins: [react(), tailwindcss(), ...(node ? [] : [cloudflare()])],
    build: node ? { outDir: 'dist/client', emptyOutDir: true } : undefined,
    server: {
      host: true,
      allowedHosts: ['.ngrok-free.dev', ...extraHosts],
    },
  };
});
