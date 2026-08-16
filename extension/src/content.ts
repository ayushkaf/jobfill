import { findQuestionBlocks, getJobContext, isApplyPage, SITE } from './seek-adapter';
import { draftOpenTextAnswers, runFill, summarise } from './engine/run';
import { applyHighlights, clearHighlights, injectStyles } from './engine/highlight';
import { renderPanel } from './panel';
import type {
  ActiveProfileResponse,
  BgRequest,
  BgResponse,
  DraftResponse,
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

async function fill(): Promise<void> {
  if (!profile) return;

  clearHighlights(document);

  const blocks = findQuestionBlocks(document);
  let outcomes = runFill(blocks, profile.rules);

  // Layer 2: only free-text boxes no saved answer covered, and only when the
  // account actually has AI configured.
  if (profile.capabilities.aiDrafting) {
    outcomes = await draftOpenTextAnswers(outcomes, async (question) => {
      const res = await send<DraftResponse>({ type: 'draft', question });
      if (!res.ok) {
        console.info('[JobFill] draft skipped:', res.error);
        return null;
      }
      return res.data.answer;
    });
  }

  lastOutcomes = outcomes;
  applyHighlights(outcomes);

  renderPanel(document, outcomes, profile, {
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
  const job = getJobContext(document);

  void send({
    type: 'logApplication',
    site: SITE,
    jobTitle: job.title,
    jobUrl: job.url,
    filledCount: stats.filledCount,
    reviewCount: stats.reviewCount,
    usedRuleIds: stats.usedRuleIds,
  });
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
