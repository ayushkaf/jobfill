import type { QuestionBlock, QuestionKind } from '../shared/types';
import { checkScope } from '../engine/safety';

/**
 * Everything JobFill assumes about SEEK's markup lives in this file.
 *
 * SEEK ships React and changes class names freely, so nothing here keys off a
 * generated class. The strategies below run in order of confidence and stop at
 * the first that yields text, which is what keeps the engine working when one
 * of them silently stops matching.
 *
 * Adding Indeed later means writing a sibling module with the same exports —
 * not editing the fill engine.
 */

export const SITE = 'seek.com.au';

// ---------------------------------------------------------------------------
// Page detection
// ---------------------------------------------------------------------------

export function isApplyPage(loc: Pick<Location, 'href' | 'pathname'>): boolean {
  return /\/apply(\/|$|\?)/.test(loc.pathname) || /\/apply\b/.test(loc.href);
}

export function getJobContext(doc: Document): { title: string | null; url: string } {
  const candidates = [
    '[data-automation="job-detail-title"]',
    '[data-automation="jobTitle"]',
    'h1',
  ];

  for (const selector of candidates) {
    const text = doc.querySelector(selector)?.textContent?.trim();
    if (text) return { title: text, url: doc.location?.href ?? '' };
  }

  const title = doc.title.replace(/\s*[-|]\s*SEEK.*$/i, '').trim();
  return { title: title || null, url: doc.location?.href ?? '' };
}

// ---------------------------------------------------------------------------
// Question discovery
// ---------------------------------------------------------------------------

const IGNORED_INPUT_TYPES = new Set([
  'hidden', 'submit', 'button', 'reset', 'image', 'file', 'password',
]);

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
}

/** Text of a <label for="id">, if one points at this control. */
function labelFor(doc: Document, el: Element): string {
  const id = el.getAttribute('id');
  if (!id) return '';
  // Escape the id: SEEK generates ids containing ':' which breaks querySelector.
  const escaped = (window.CSS?.escape ?? ((s: string) => s.replace(/[^\w-]/g, '\\$&')))(id);
  return cleanText(doc.querySelector(`label[for="${escaped}"]`)?.textContent);
}

/** Text of the elements named by aria-labelledby. */
function ariaLabelledBy(doc: Document, el: Element): string {
  const ids = el.getAttribute('aria-labelledby');
  if (!ids) return '';
  return cleanText(
    ids
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? '')
      .join(' '),
  );
}

/** Walk up for a wrapping <label>. */
function wrappingLabel(el: Element): string {
  const label = el.closest('label');
  return label ? cleanText(label.textContent) : '';
}

/**
 * Last resort: the nearest preceding text node above the control.
 *
 * Used when a portal renders a question as a bare <div> above an unlabelled
 * input. Bounded to a few hops so it cannot wander into unrelated copy.
 */
function questionTextAbove(el: Element): string {
  let node: Element | null = el;
  for (let hop = 0; hop < 4 && node; hop += 1) {
    let sibling = node.previousElementSibling;
    while (sibling) {
      const text = cleanText(sibling.textContent);
      if (text.length > 8 && text.length < 400) return text;
      sibling = sibling.previousElementSibling;
    }
    node = node.parentElement;
  }
  return '';
}

/** Resolve the question text for a control, most reliable strategy first. */
function resolveQuestionText(doc: Document, control: Element, container: Element): string {
  const fromLegend = cleanText(container.querySelector(':scope > legend')?.textContent);
  if (fromLegend) return fromLegend;

  return (
    ariaLabelledBy(doc, control) ||
    labelFor(doc, control) ||
    wrappingLabel(control) ||
    cleanText(control.getAttribute('aria-label')) ||
    cleanText(container.querySelector('legend')?.textContent) ||
    cleanText(control.getAttribute('placeholder')) ||
    questionTextAbove(container)
  );
}

function optionLabelFor(doc: Document, input: HTMLInputElement): string {
  return (
    labelFor(doc, input) ||
    wrappingLabel(input) ||
    cleanText(input.getAttribute('aria-label')) ||
    cleanText(input.value)
  );
}

/**
 * Never touch a form that also collects credentials or payment details — a
 * mis-detected question there would be far worse than a missed fill.
 */
/**
 * Credential/payment refusal for the SEEK adapter.
 *
 * Delegates to engine/safety.ts, which is the single implementation. The
 * version that used to live here was wrong in BOTH directions, proven by probe:
 *
 *   - `input[autocomplete*="cc-"]` has no `i` flag, so `autocomplete="CC-NUMBER"`
 *     did not match and the engine filled alongside a payment field.
 *   - `input[name*="card" i]` matched `whiteCardHolderName` — a legitimate
 *     Australian construction-industry screening question — so a real question
 *     was refused. A rail that cries wolf gets weakened by pressure.
 *
 * It also could not see into open shadow roots, and fell back to
 * `ownerDocument.body` (page-wide) rather than a scoped container.
 */
function isUnsafeForm(el: Element): boolean {
  return !checkScope(el).safe;
}

export function findQuestionBlocks(doc: Document): QuestionBlock[] {
  const blocks: QuestionBlock[] = [];
  const claimed = new Set<Element>();
  let counter = 0;
  const nextId = () => `jf-q${(counter += 1)}`;

  // --- 1. Grouped choices: <fieldset> wrapping radios/checkboxes. ------------
  // SEEK renders screening choice questions this way, with the question in the
  // <legend>. Handled first so the loose-input pass below cannot claim them.
  for (const fieldset of Array.from(doc.querySelectorAll('fieldset'))) {
    if (isUnsafeForm(fieldset)) continue;

    const inputs = Array.from(
      fieldset.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]'),
    );
    if (inputs.length === 0) continue;

    const first = inputs[0];
    if (!first) continue;

    const text = resolveQuestionText(doc, first, fieldset);
    if (!text) continue;

    inputs.forEach((input) => claimed.add(input));

    blocks.push({
      id: nextId(),
      text,
      kind: first.type === 'checkbox' ? 'checkbox' : 'radio',
      container: fieldset as HTMLElement,
      controls: inputs,
      options: inputs.map((input) => optionLabelFor(doc, input)),
    });
  }

  // --- 2. role="radiogroup" for ARIA widgets without a real fieldset. -------
  for (const group of Array.from(doc.querySelectorAll('[role="radiogroup"]'))) {
    if (isUnsafeForm(group)) continue;

    const inputs = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
      .filter((input) => !claimed.has(input));
    if (inputs.length === 0) continue;

    const first = inputs[0];
    if (!first) continue;

    const text =
      ariaLabelledBy(doc, group) ||
      cleanText(group.getAttribute('aria-label')) ||
      resolveQuestionText(doc, first, group);
    if (!text) continue;

    inputs.forEach((input) => claimed.add(input));

    blocks.push({
      id: nextId(),
      text,
      kind: 'radio',
      container: group as HTMLElement,
      controls: inputs,
      options: inputs.map((input) => optionLabelFor(doc, input)),
    });
  }

  // --- 3. Selects. ----------------------------------------------------------
  for (const select of Array.from(doc.querySelectorAll<HTMLSelectElement>('select'))) {
    if (claimed.has(select) || isUnsafeForm(select)) continue;

    const container = (select.closest('fieldset, [data-testid], div') ?? select) as HTMLElement;
    const text = resolveQuestionText(doc, select, container);
    if (!text) continue;

    claimed.add(select);

    blocks.push({
      id: nextId(),
      text,
      kind: 'select',
      container,
      controls: [select],
      options: Array.from(select.options)
        // Drop the "please choose" placeholder — it is not a real answer.
        .filter((opt) => opt.value !== '' && !/^\s*(select|choose|please)/i.test(opt.text))
        .map((opt) => cleanText(opt.text)),
    });
  }

  // --- 4. Free text and standalone toggles. --------------------------------
  const loose = Array.from(
    doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
  );

  for (const control of loose) {
    if (claimed.has(control)) continue;
    if (control instanceof HTMLInputElement && IGNORED_INPUT_TYPES.has(control.type)) continue;
    if (isUnsafeForm(control)) continue;

    const container = (control.closest('fieldset, [data-testid], div') ?? control) as HTMLElement;
    const text = resolveQuestionText(doc, control, container);
    if (!text) continue;

    claimed.add(control);

    let kind: QuestionKind = 'text';
    if (control instanceof HTMLTextAreaElement) kind = 'textarea';
    else if (control.type === 'radio') kind = 'radio';
    else if (control.type === 'checkbox') kind = 'checkbox';

    blocks.push({
      id: nextId(),
      text,
      kind,
      container,
      controls: [control],
      options:
        kind === 'checkbox' || kind === 'radio' ? [optionLabelFor(doc, control as HTMLInputElement)] : [],
    });
  }

  return blocks;
}

// ---------------------------------------------------------------------------
// Resume step
// ---------------------------------------------------------------------------

/**
 * Detect SEEK's resume picker so the panel can name which file to choose.
 * We never automate the file input — browsers forbid scripted writes to it,
 * and that restriction is a security feature, not an obstacle to route around.
 */
export function findResumeStep(doc: Document): HTMLElement | null {
  const direct = doc.querySelector<HTMLElement>(
    '[data-testid*="resume" i], [data-automation*="resume" i], input[type="file"]',
  );
  if (direct) return direct;

  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('legend, h2, h3, label'))) {
    if (/\bresum(e|é)|\bcv\b/i.test(el.textContent ?? '')) {
      return (el.closest('fieldset, section, div') as HTMLElement | null) ?? el;
    }
  }
  return null;
}

/** The submit control — identified only so the engine can stay away from it. */
export function findSubmitControl(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>(
    '[data-testid*="submit" i], button[type="submit"], [data-automation*="submit" i]',
  );
}
