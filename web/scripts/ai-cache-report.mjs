/**
 * Reports Anthropic prompt-cache effectiveness from logged fill sessions.
 *
 *   npm run ai:report --workspace web
 *
 * Run this after a live /decide call to confirm the ~10k-token system prompt is
 * actually billing at cache-read rates. A healthy second-and-later call shows a
 * large `cacheReadTokens` and a near-zero `cacheCreationTokens`; if reads stay
 * at zero across repeated pages, something volatile has crept above a cache
 * breakpoint and the prefix is being re-charged in full every time.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '..', 'package.json'));
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const usd = (micros) => `$${(micros / 1_000_000).toFixed(4)}`;
const pad = (s, n) => String(s).padEnd(n);

try {
  const logs = await prisma.applicationLog.findMany({
    where: { decideCalls: { gt: 0 } },
    orderBy: { createdAt: 'asc' },
    select: {
      createdAt: true, site: true, decideCalls: true,
      inputTokens: true, outputTokens: true,
      cacheReadTokens: true, cacheCreationTokens: true,
      estimatedCostMicros: true,
      cacheHits: true, cacheMisses: true,
      layer1Count: true, layer2Count: true, layer3Count: true,
    },
  });

  if (logs.length === 0) {
    console.log('\nNo fill sessions with a /decide call logged yet.');
    console.log('Run one live fill with an Anthropic key configured, then re-run this.\n');
    process.exit(0);
  }

  console.log('\n  ' + pad('when', 20) + pad('uncached', 10) + pad('cache rd', 10) +
    pad('cache wr', 10) + pad('out', 8) + pad('cost', 10) + 'layers (1/2/3)');
  console.log('  ' + '-'.repeat(86));

  for (const l of logs) {
    console.log(
      '  ' +
        pad(l.createdAt.toISOString().slice(0, 19).replace('T', ' '), 20) +
        pad(l.inputTokens, 10) +
        pad(l.cacheReadTokens, 10) +
        pad(l.cacheCreationTokens, 10) +
        pad(l.outputTokens, 8) +
        pad(usd(l.estimatedCostMicros), 10) +
        `${l.layer1Count}/${l.layer2Count}/${l.layer3Count}`,
    );
  }

  const sum = (k) => logs.reduce((a, l) => a + l[k], 0);
  const reads = sum('cacheReadTokens');
  const writes = sum('cacheCreationTokens');
  const uncached = sum('inputTokens');
  const totalPrompt = reads + writes + uncached;

  console.log('\n  Prompt tokens: ' + totalPrompt.toLocaleString() +
    '  (uncached ' + uncached.toLocaleString() +
    ', cache-read ' + reads.toLocaleString() +
    ', cache-write ' + writes.toLocaleString() + ')');

  if (totalPrompt > 0) {
    const pct = ((reads / totalPrompt) * 100).toFixed(1);
    console.log('  Served from cache: ' + pct + '% of all prompt tokens');
  }

  const decideCalls = sum('decideCalls');
  console.log('  /decide calls: ' + decideCalls +
    '   total cost: ' + usd(sum('estimatedCostMicros')) +
    (decideCalls ? '   per call: ' + usd(sum('estimatedCostMicros') / decideCalls) : ''));

  const dcHits = sum('cacheHits');
  const dcMisses = sum('cacheMisses');
  if (dcHits + dcMisses > 0) {
    console.log('  DecisionCache hit rate: ' +
      ((dcHits / (dcHits + dcMisses)) * 100).toFixed(1) + `%  (${dcHits} hit / ${dcMisses} miss)`);
  }

  if (logs.length > 1 && reads === 0) {
    console.log('\n  WARNING: repeated calls with zero cache reads.');
    console.log('  Something volatile is above a cache breakpoint — the prefix is being');
    console.log('  re-charged in full on every page. Check web/src/lib/ai/decide.ts.');
  }
  console.log();
} finally {
  await prisma.$disconnect();
}
