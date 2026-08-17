// Bundles the pure server-side logic (reconciler + cache keys) so node --test
// can exercise it directly. These modules are the safety boundary, so they get
// tested in isolation rather than only through the HTTP layer.
import { build } from 'esbuild';

await build({
  entryPoints: { 'server-logic': 'test/entry.ts', 'decide': 'test/entry-decide.ts', 'admin': 'test/entry-admin.ts' },
  bundle: true,
  external: ['@prisma/client', '@anthropic-ai/sdk'],
  format: 'esm',
  platform: 'node',
  target: ['node20'],
  outdir: 'test/dist',
  outExtension: { '.js': '.mjs' },
  logLevel: 'warning',
  // `server-only` is a build-time guard with no runtime behaviour; env is stubbed.
  plugins: [
    {
      name: 'stub',
      setup(b) {
        b.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server-only', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export {}' }));
      },
    },
  ],
});
console.log('[test] bundled server logic');
