import type { QuestionBlock } from '../shared/types';
import { findQuestionBlocksGeneric, type GenericBlock, type ScanBudget } from './generic';
import { findQuestionBlocks as seekFindBlocks, SITE as SEEK_SITE } from './seek';

/**
 * Choosing an adapter for a host.
 *
 * A BUILTIN ALWAYS BEATS A CONFIG. If a SiteAdapterConfig could replace the
 * SEEK adapter, the admin promotion queue would become a way to reprogram the
 * one adapter that has been hardened, reviewed and regression-tested for two
 * phases. Configs narrow the generic adapter; they never substitute for a
 * builtin.
 */

export type SiteAdapter = {
  name: string;
  /** Pure. Does this adapter own this hostname? */
  claims: (hostname: string) => boolean;
  findQuestionBlocks: (doc: Document, budget?: ScanBudget) => QuestionBlock[] | GenericBlock[];
};

const seekAdapter: SiteAdapter = {
  name: SEEK_SITE,
  claims: (hostname) => hostname === 'www.seek.com.au' || hostname === 'seek.com.au',
  findQuestionBlocks: (doc) => seekFindBlocks(doc),
};

const genericAdapter: SiteAdapter = {
  name: 'generic',
  claims: () => true,
  findQuestionBlocks: (doc, budget) => findQuestionBlocksGeneric(doc, budget),
};

const BUILTINS: SiteAdapter[] = [seekAdapter];

export function selectAdapter(hostname: string): SiteAdapter {
  const builtin = BUILTINS.find((a) => a.claims(hostname));
  return builtin ?? genericAdapter;
}

export { seekAdapter, genericAdapter };
