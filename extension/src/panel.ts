import { currentValue } from './engine/filler';

import type { ActiveProfileResponse, FillOutcome } from './shared/types';

/**
 * Floating review panel.
 *
 * Built with explicit DOM calls rather than innerHTML: every string here comes
 * from the job posting or the user's own answers, and innerHTML would make a
 * question containing markup an injection vector into our own panel.
 */

const PANEL_ID = 'jobfill-panel';

export interface PanelCallbacks {
  onRefill: () => void;
  onSaveRule: (question: string, answer: string) => Promise<{ ok: boolean; error?: string }>;
  onFocusBlock: (outcome: FillOutcome) => void;
}

const PANEL_CSS = `
#${PANEL_ID} {
  position: fixed; top: 16px; right: 16px; z-index: 2147483647;
  width: 340px; max-height: calc(100vh - 32px); display: flex; flex-direction: column;
  background: #0f1218; color: #e2e8f0; border: 1px solid #2b3240; border-radius: 10px;
  box-shadow: 0 10px 40px rgba(0,0,0,.5);
  font: 13px/1.5 ui-sans-serif, system-ui, "Segoe UI", sans-serif;
}
#${PANEL_ID} * { box-sizing: border-box; }
#${PANEL_ID} .jf-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 12px; border-bottom: 1px solid #1f2530;
}
#${PANEL_ID} .jf-title { font-weight: 600; color: #fff; }
#${PANEL_ID} .jf-title span { color: #22c55e; }
#${PANEL_ID} .jf-body { overflow-y: auto; padding: 12px; }
#${PANEL_ID} .jf-stats { display: flex; gap: 12px; margin-bottom: 10px; }
#${PANEL_ID} .jf-stat { flex: 1; background: #161a22; border-radius: 6px; padding: 8px; text-align: center; }
#${PANEL_ID} .jf-stat b { display: block; font-size: 18px; color: #fff; }
#${PANEL_ID} .jf-stat.jf-green b { color: #4ade80; }
#${PANEL_ID} .jf-stat.jf-orange b { color: #fb923c; }
#${PANEL_ID} .jf-stat.jf-blue b { color: #38bdf8; }
#${PANEL_ID} .jf-stat small { color: #94a3b8; font-size: 11px; }
#${PANEL_ID} .jf-banner {
  background: rgba(34,197,94,.1); border: 1px solid rgba(34,197,94,.4);
  border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; color: #bbf7d0; font-size: 12px;
}
#${PANEL_ID} .jf-banner b { color: #fff; }
#${PANEL_ID} h4 { margin: 12px 0 6px; font-size: 11px; text-transform: uppercase;
  letter-spacing: .05em; color: #94a3b8; font-weight: 600; }
#${PANEL_ID} .jf-item { border: 1px solid #1f2530; border-radius: 6px; padding: 8px; margin-bottom: 6px; }
#${PANEL_ID} .jf-q { color: #cbd5e1; cursor: pointer; margin-bottom: 6px; }
#${PANEL_ID} .jf-q:hover { color: #fff; }
#${PANEL_ID} .jf-save { display: flex; gap: 6px; }
#${PANEL_ID} .jf-save input {
  flex: 1; min-width: 0; background: #0a0c10; border: 1px solid #2b3240; color: #e2e8f0;
  border-radius: 4px; padding: 4px 6px; font: inherit;
}
#${PANEL_ID} button {
  background: #16a34a; color: #fff; border: 0; border-radius: 4px;
  padding: 5px 10px; font: inherit; cursor: pointer;
}
#${PANEL_ID} button:hover { background: #22c55e; }
#${PANEL_ID} button.jf-ghost { background: transparent; border: 1px solid #2b3240; color: #cbd5e1; }
#${PANEL_ID} button:disabled { opacity: .5; cursor: default; }
#${PANEL_ID} .jf-foot { padding: 10px 12px; border-top: 1px solid #1f2530; display: flex; gap: 8px; }
#${PANEL_ID} .jf-warn { padding: 8px 12px; background: rgba(249,115,22,.1);
  border-top: 1px solid rgba(249,115,22,.3); color: #fdba74; font-size: 11px; }
#${PANEL_ID} .jf-ok { color: #4ade80; font-size: 11px; margin-top: 4px; }
#${PANEL_ID} .jf-err { color: #fca5a5; font-size: 11px; margin-top: 4px; }
`;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function removePanel(doc: Document): void {
  doc.getElementById(PANEL_ID)?.remove();
}

export function renderPanel(
  doc: Document,
  outcomes: FillOutcome[],
  profile: ActiveProfileResponse,
  /** Set when the operator has switched AI answering off globally. */
  aiDisabledNotice: string | null,
  callbacks: PanelCallbacks,
): void {
  removePanel(doc);

  if (!doc.getElementById('jobfill-panel-css')) {
    const style = el(doc, 'style');
    style.id = 'jobfill-panel-css';
    style.textContent = PANEL_CSS;
    (doc.head ?? doc.documentElement).appendChild(style);
  }

  const filled = outcomes.filter((o) => o.status === 'filled');
  const needsYou = outcomes.filter((o) => o.status !== 'filled');
  // "AI answered — double-check these" is everything the engine inferred rather
  // than read straight off a confirmed answer. Medium confidence is the whole
  // point of the section: it is right often enough to save typing and wrong
  // often enough to need eyes.
  const aiDrafted = filled.filter((o) => o.source === 'ai' && o.confidence !== 'high');
  const fromRules = filled.filter((o) => o.source !== 'ai' || o.confidence === 'high');

  const panel = el(doc, 'div');
  panel.id = PANEL_ID;

  // --- header -------------------------------------------------------------
  const head = el(doc, 'div', 'jf-head');
  const title = el(doc, 'div', 'jf-title');
  title.append(doc.createTextNode('Job'), el(doc, 'span', undefined, 'Fill'));
  const close = el(doc, 'button', 'jf-ghost', '✕');
  close.title = 'Hide panel';
  close.addEventListener('click', () => removePanel(doc));
  head.append(title, close);

  // --- body ---------------------------------------------------------------
  const body = el(doc, 'div', 'jf-body');

  const stats = el(doc, 'div', 'jf-stats');
  const tiles: ReadonlyArray<readonly [number, string, string]> = [
    [fromRules.length, 'filled', 'jf-green'],
    ...(aiDrafted.length > 0
      ? ([[aiDrafted.length, 'AI draft', 'jf-blue']] as const)
      : []),
    [needsYou.length, 'need you', 'jf-orange'],
  ];
  for (const [count, label, tone] of tiles) {
    const stat = el(doc, 'div', `jf-stat ${tone}`);
    stat.append(el(doc, 'b', undefined, String(count)), el(doc, 'small', undefined, label));
    stats.append(stat);
  }
  body.append(el(doc, 'div', undefined, `Profile: ${profile.profile.name}`), stats);

  // A global switch is an operator decision, not a fault. Say it once, plainly,
  // and keep the saved answers that did fill — never an error dialog.
  if (aiDisabledNotice) {
    const note = el(doc, 'div', undefined, aiDisabledNotice);
    note.style.cssText =
      'margin-bottom:10px;padding:8px 10px;border:1px solid #2b3240;border-radius:6px;' +
      'background:#161a22;color:#94a3b8;font-size:12px';
    body.append(note);
  }

  // --- resume reminder ----------------------------------------------------
  const defaultResume = profile.documents.find((d) => d.kind === 'resume' && d.isDefault);
  if (defaultResume) {
    const banner = el(doc, 'div', 'jf-banner');
    banner.append(
      doc.createTextNode('Resume step — choose '),
      el(doc, 'b', undefined, defaultResume.label),
      doc.createTextNode(' yourself. JobFill cannot attach files, and would not if it could.'),
    );
    body.append(banner);
  }

  // --- questions needing the human ---------------------------------------
  if (needsYou.length > 0) {
    body.append(el(doc, 'h4', undefined, `Needs you (${needsYou.length})`));

    for (const outcome of needsYou) {
      const item = el(doc, 'div', 'jf-item');

      const question = el(doc, 'div', 'jf-q', outcome.block.text);
      question.title = 'Scroll to this question';
      question.addEventListener('click', () => callbacks.onFocusBlock(outcome));
      item.append(question);

      // If the engine looked at this and declined, say so — "your profile
      // doesn't cover this" is far more useful than silence.
      if (outcome.reason) {
        const why = el(doc, 'div', undefined, outcome.reason);
        why.style.cssText = 'color:#fdba74;font-size:11px;margin:-2px 0 6px';
        item.append(why);
      }

      // Save-as-rule: the learning loop. Pre-filled with whatever the user has
      // already typed into the field, so the common path is one click.
      const row = el(doc, 'div', 'jf-save');
      const input = el(doc, 'input');
      input.type = 'text';
      input.placeholder = 'Your answer…';
      input.value = currentValue(outcome.block);

      const save = el(doc, 'button', undefined, 'Save as rule');
      const feedback = el(doc, 'div');

      save.addEventListener('click', async () => {
        const answer = input.value.trim();
        if (!answer) {
          feedback.className = 'jf-err';
          feedback.textContent = 'Type the answer first.';
          return;
        }

        save.disabled = true;
        save.textContent = 'Saving…';
        const result = await callbacks.onSaveRule(outcome.block.text, answer);

        if (result.ok) {
          feedback.className = 'jf-ok';
          feedback.textContent = 'Saved — this fills automatically next time.';
          save.textContent = 'Saved';
        } else {
          feedback.className = 'jf-err';
          feedback.textContent = result.error ?? 'Could not save.';
          save.disabled = false;
          save.textContent = 'Save as rule';
        }
      });

      row.append(input, save);
      item.append(row, feedback);
      body.append(item);
    }
  }

  // --- AI drafts, listed separately and above the confirmed fills ---------
  // Prose the machine wrote is the thing most worth re-reading, so it gets its
  // own section rather than being mixed in with answers the user confirmed.
  if (aiDrafted.length > 0) {
    body.append(el(doc, 'h4', undefined, `AI answered — double-check these (${aiDrafted.length})`));

    for (const outcome of aiDrafted) {
      const item = el(doc, 'div', 'jf-item');

      const question = el(doc, 'div', 'jf-q', outcome.block.text);
      question.addEventListener('click', () => callbacks.onFocusBlock(outcome));

      const answer = el(doc, 'div', undefined, outcome.answer ?? '');
      answer.style.color = '#7dd3fc';

      // Always show WHY. An answer with no visible justification is exactly the
      // kind of thing an applicant skims past and submits.
      const caption = el(
        doc,
        'div',
        undefined,
        outcome.reason
          ? `${outcome.reason}${outcome.cached ? ' (cached)' : ''}`
          : 'AI answer — review before you submit',
      );
      caption.style.cssText = 'color:#38bdf8;font-size:11px;margin-top:4px';

      // Approving a draft turns it into a Layer-1 rule, so the same question
      // fills instantly next time without another model call.
      const row = el(doc, 'div', 'jf-save');
      const approve = el(doc, 'button', undefined, 'Approve & save');
      const feedback = el(doc, 'div');

      approve.addEventListener('click', async () => {
        const current = currentValue(outcome.block);
        if (!current) {
          feedback.className = 'jf-err';
          feedback.textContent = 'The field is empty.';
          return;
        }

        approve.disabled = true;
        approve.textContent = 'Saving…';
        const result = await callbacks.onSaveRule(outcome.block.text, current);

        if (result.ok) {
          feedback.className = 'jf-ok';
          feedback.textContent = 'Saved — no AI needed for this next time.';
          approve.textContent = 'Saved';
        } else {
          feedback.className = 'jf-err';
          feedback.textContent = result.error ?? 'Could not save.';
          approve.disabled = false;
          approve.textContent = 'Approve & save';
        }
      });

      row.append(approve);
      item.append(question, answer, caption, row, feedback);
      body.append(item);
    }
  }

  // --- what was filled from confirmed rules -------------------------------
  if (fromRules.length > 0) {
    body.append(el(doc, 'h4', undefined, `Filled (${fromRules.length})`));
    for (const outcome of fromRules) {
      const item = el(doc, 'div', 'jf-item');
      const question = el(doc, 'div', 'jf-q', outcome.block.text);
      question.addEventListener('click', () => callbacks.onFocusBlock(outcome));
      const answer = el(doc, 'div', undefined, outcome.answer ?? '');
      answer.style.color = '#4ade80';
      item.append(question, answer);
      body.append(item);
    }
  }

  // --- footer -------------------------------------------------------------
  const foot = el(doc, 'div', 'jf-foot');
  const refill = el(doc, 'button', undefined, 'Fill again');
  refill.addEventListener('click', callbacks.onRefill);
  foot.append(refill);

  const warn = el(
    doc,
    'div',
    'jf-warn',
    'Read every answer before you submit. JobFill never clicks Submit for you.',
  );

  panel.append(head, body, foot, warn);
  (doc.body ?? doc.documentElement).appendChild(panel);
}
