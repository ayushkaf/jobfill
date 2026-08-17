import { findQuestionBlocks, getJobContext, isApplyPage, SITE } from './adapters/seek';
import { decideRemaining, runFill, summarise } from './engine/run';
import { annotateReasons, applyHighlights, clearHighlights, injectStyles } from './engine/highlight';
import { renderPanel } from './panel';
import { gateSend, planPass, type SiteMode } from './engine/detect';
import type {
  ActiveProfileResponse,
  BgRequest,
  BgResponse,
  DecideResponse,
  FillOutcome,
} from './shared/types';

/**
 * Content script: discovery + fill + panel on SEEK apply pages.
 *
 * It never touches the submit control. There is no code path in this extension
 * that clicks Submit, and there must never be one — filling is assistance,
 * submitting is a decision only the applicant gets to make.
 */

function send<T>(message: BgRequest): Promise<BgResponse<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response: BgResponse<T>) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message ?? 'Extension error.' });
        return;
      }
      resolve(response);
    });
  });
}

let profile: ActiveProfileResponse | null = null;
let lastOutcomes: FillOutcome[] = [];
/** Set when the server reports the global AI switch is off. */
let aiDisabledNotice: string | null = null;

async function fill(): Promise<void> {
  if (!profile) return;

  clearHighlights(document);
  aiDisabledNotice = null;

  // THE GATE, before any page read that could leave the browser. The service
  // worker derives the host from sender.origin; this script never supplies it.
  const gate = await send<{ mode: SiteMode }>({ type: 'siteGate' });
  const mode: SiteMode = gate.ok ? gate.data.mode : 'off';
  const plan = planPass(mode);
  if (!plan.discover) return;

  // Every outbound message from here on goes through the gated sender, so a
  // transmitting call cannot be added later without tripping the refusal.
  const gated = gateSend(plan, send as never);

  const job = getJobContext(document);

  // ---- Layer 1: exact saved answers. Instant, free, always trusted. -------
  const blocks = findQuestionBlocks(document);
  // In detect mode the blocks are discovered and outlined, but no answer is
  // written — runFill is simply not called.
  let outcomes: FillOutcome[] = plan.fill
    ? runFill(blocks, profile.rules)
    : blocks.map((block) => ({
        block,
        status: 'needs-you' as const,
        answer: null,
        ruleId: null,
        source: null,
        reason: 'Confirm this site before JobFill fills anything.',
      }));
  let usage: DecideResponse['usage'] | null = null;

  // ---- Layer 2: ONE batched call for everything Layer 1 could not do. ----
  if (plan.transmit && profile.capabilities.aiDrafting) {
    const decided = await decideRemaining(outcomes, async (questions) => {
      const res = await send<DecideResponse>({
        type: 'decide',
        jobTitle: job.title,
        jobUrl: job.url,
        jobDescription: scrapeJobDescription(document),
        questions,
      });
      if (!res.ok) {
        // aiEnabled is off globally. This is an operator decision, not a
        // fault: fall back to Layers 1 + 3 with the saved answers that already
        // filled, and say so once in the panel rather than surfacing an error.
        if (res.code === 'ai_disabled') {
          aiDisabledNotice = res.error;
          return null;
        }
        console.info('[JobFill] decide skipped:', res.error);
        return null;
      }
      return res.data;
    });

    outcomes = decided.outcomes;
    usage = decided.usage;
  }

  // ---- Layer 3 is whatever is still orange: the human. -------------------
  lastOutcomes = outcomes;
  applyHighlights(outcomes);
  annotateReasons(outcomes);

  void gated;
  renderPanel(document, outcomes, profile, aiDisabledNotice, {
    onRefill: () => void fill(),

    onSaveRule: async (question, answer) => {
      const res = await send({ type: 'learn', question, answer });
      if (!res.ok) return { ok: false, error: res.error };

      // Pull the updated library so the new rule fires on the next pass.
      const refreshed = await send<ActiveProfileResponse>({ type: 'getProfile' });
      if (refreshed.ok) profile = refreshed.data;
      return { ok: true };
    },

    onFocusBlock: (outcome) => {
      outcome.block.container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (outcome.block.controls[0] as HTMLElement | undefined)?.focus?.();
    },
  });

  const stats = summarise(outcomes);

  void send({
    type: 'logApplication',
    site: SITE,
    jobTitle: job.title,
    jobUrl: job.url,
    filledCount: stats.filledCount,
    reviewCount: stats.reviewCount,
    usedRuleIds: stats.usedRuleIds,
    layer1Count: stats.layer1Count,
    layer2Count: stats.layer2Count,
    layer3Count: stats.layer3Count,
    cacheHits: usage?.cacheHits ?? 0,
    cacheMisses: usage?.cacheMisses ?? 0,
    decideCalls: usage?.decideCalls ?? 0,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    cacheReadTokens: usage?.cacheReadInputTokens ?? 0,
    cacheCreationTokens: usage?.cacheCreationInputTokens ?? 0,
    estimatedCostMicros: usage?.estimatedCostMicros ?? 0,
  });
}

/** First ~1500 chars of the posting, as context for the decision engine. */
function scrapeJobDescription(doc: Document): string | null {
  const el = doc.querySelector('[data-automation="jobAdDetails"], [data-testid="jobAdDetails"], article');
  const text = el?.textContent?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 1500) : null;
}

async function start(): Promise<void> {
  if (!isApplyPage(window.location)) return;

  injectStyles(document);

  const res = await send<ActiveProfileResponse>({ type: 'getProfile' });
  if (!res.ok) {
    console.info('[JobFill]', res.error);
    return;
  }

  profile = res.data;
  await fill();
}

/**
 * SEEK is a single-page app: the apply flow swaps steps without a navigation,
 * so re-run on URL changes and settle before scanning.
 */
let lastUrl = location.href;
let debounce: number | undefined;

const observer = new MutationObserver(() => {
  if (location.href === lastUrl) return;
  lastUrl = location.href;
  window.clearTimeout(debounce);
  debounce = window.setTimeout(() => void start(), 600);
});

observer.observe(document.documentElement, { childList: true, subtree: true });

void start();

export { lastOutcomes };
