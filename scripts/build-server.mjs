// Bundles the self-hosted Node server (src/node/server.ts) into a single file.
// The `cloudflare:workers` import used by the Durable Object is redirected to a small shim.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const shim = fileURLToPath(new URL('../src/node/cf-shim.ts', import.meta.url));

await build({
  entryPoints: ['src/node/server.ts'],
  outfile: 'dist/server/server.cjs',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['bufferutil', 'utf-8-validate'],
  logLevel: 'info',
  plugins: [
    {
      name: 'cloudflare-workers-shim',
      setup(b) {
        b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: shim }));
      },
    },
  ],
});
