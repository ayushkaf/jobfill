import 'server-only';

import { createHash } from 'node:crypto';
import { redactQuestionText } from '@/lib/admin/redact';
import { KEEP_ATTRS, MAX_SKELETON_DEPTH, MAX_SKELETON_NODES, type SkeletonNode } from './schema';

/**
 * The SECOND line of defence on adapter feedback.
 *
 * The extension strips values before sending. The server does not trust that —
 * a server that trusts a client to have sanitised is not sanitising. This
 * re-applies the same allow-list, runs every surviving string through the same
 * Phase 8 redactor used for question text, and records a tripwire when it finds
 * something the client should already have removed.
 *
 * A tripwire is not just a flag: it means the client-side stripper failed or
 * was bypassed, so the row is QUARANTINED and every text node is dropped. The
 * structure is still useful for fixing an adapter; the text is not worth the
 * risk once we know the pipeline leaked.
 */

const KEEP = new Set<string>(KEEP_ATTRS);

/** Attributes whose presence proves the client stripper did not run. */
const TRIPWIRE_ATTRS = new Set([
  'value', 'checked', 'selected', 'placeholder', 'title', 'alt', 'src', 'contenteditable',
]);

export type SanitisedSkeleton = {
  tree: SkeletonNode[];
  hash: string;
  flags: string[];
  quarantined: boolean;
  nodeCount: number;
};

export function sanitiseSkeleton(blocks: SkeletonNode[]): SanitisedSkeleton {
  const flags = new Set<string>();
  let nodeCount = 0;
  let truncated = false;

  const walk = (node: SkeletonNode, depth: number): SkeletonNode | null => {
    if (depth > MAX_SKELETON_DEPTH) {
      truncated = true;
      return null;
    }
    if (nodeCount >= MAX_SKELETON_NODES) {
      truncated = true;
      return null;
    }
    nodeCount += 1;

    const tag = node.tag.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) || 'unknown';

    const attrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(node.attrs ?? {})) {
      const key = k.toLowerCase();
      if (TRIPWIRE_ATTRS.has(key)) {
        flags.add(`attr:${key}`);
        continue;
      }
      if (!KEEP.has(key)) continue;
      // Redact, but do NOT quarantine on a redactor hit. The redactor's
      // heuristics are tuned for question prose and misfire on structural
      // values (a class of "q", an id of "Dear"). Its OUTPUT is safe by
      // construction — that is the whole point of running it. Quarantine is
      // reserved for evidence that the client stripper was bypassed.
      const red = redactQuestionText(v);
      if (red.reasons.length > 0) flags.add('attr-redacted');
      attrs[key] = red.text.slice(0, 200);
    }

    const out: SkeletonNode = { tag };
    if (Object.keys(attrs).length > 0) out.attrs = attrs;

    if (typeof node.text === 'string' && node.text.length > 0) {
      const red = redactQuestionText(node.text);
      if (red.reasons.length > 0) flags.add('text-redacted');
      const t = red.text.trim().slice(0, 300);
      if (t) out.text = t;
    }

    const kids: SkeletonNode[] = [];
    for (const child of node.children ?? []) {
      const built = walk(child, depth + 1);
      if (built) kids.push(built);
    }
    if (kids.length > 0) out.children = kids;

    return out;
  };

  let tree = blocks.map((b) => walk(b, 0)).filter((n): n is SkeletonNode => n !== null);
  if (truncated) flags.add('truncated');

  // ONLY a tripwire attribute quarantines. Its presence is proof the client
  // stripper did not run — at which point nothing else in the payload can be
  // trusted either, so the shape is kept and every string is dropped.
  const quarantined = [...flags].some((f) => f.startsWith('attr:'));
  if (quarantined) {
    const strip = (n: SkeletonNode): SkeletonNode => ({
      tag: n.tag,
      ...(n.attrs ? { attrs: Object.fromEntries(Object.keys(n.attrs).map((k) => [k, ''])) } : {}),
      ...(n.children ? { children: n.children.map(strip) } : {}),
    });
    tree = tree.map(strip);
  }

  const serialised = JSON.stringify(tree);
  return {
    tree,
    hash: createHash('sha256').update(serialised, 'utf8').digest('hex').slice(0, 32),
    flags: [...flags].sort(),
    quarantined,
    nodeCount,
  };
}
