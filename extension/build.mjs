import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

const watch = process.argv.includes('--watch');

/**
 * Three browser bundles plus one ESM bundle used only by the node test harness,
 * which drives the same engine over the fixtures without a browser.
 */
const browserBundles = {
  entryPoints: {
    popup: 'src/popup/popup.ts',
    content: 'src/content.ts',
    background: 'src/background.ts',
    options: 'src/options/options.ts',
  },
  bundle: true,
  format: 'iife',
  target: ['chrome114'],
  outdir: 'dist',
  logLevel: 'info',
  sourcemap: watch ? 'inline' : false,
};

const testBundle = {
  entryPoints: { 'engine.esm': 'src/test-entry.ts' },
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: ['es2022'],
  outdir: 'dist',
  logLevel: 'warning',
};

async function copyStatic() {
  await mkdir('dist', { recursive: true });
  await cp('manifest.json', 'dist/manifest.json');
  await cp('src/options/options.html', 'dist/options.html');
  await cp('src/popup/popup.html', 'dist/popup.html');
  await cp('icons', 'dist/icons', { recursive: true }).catch(() => {});
}

if (watch) {
  const c1 = await context(browserBundles);
  const c2 = await context(testBundle);
  await copyStatic();
  await Promise.all([c1.watch(), c2.watch()]);
  console.log('[jobfill] watching…');
} else {
  await rm('dist', { recursive: true, force: true });
  await Promise.all([build(browserBundles), build(testBundle)]);
  await copyStatic();
  console.log('[jobfill] built to extension/dist — load that folder as an unpacked extension');
}
