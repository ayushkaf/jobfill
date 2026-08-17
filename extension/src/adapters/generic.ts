import type { QuestionBlock, QuestionKind } from '../shared/types';
import { partitionBySafety } from '../engine/safety';
import {
  cleanText,
  optionLabelFor,
  questionTextAbove,
  resolveQuestionText,
  rootOf,
  type LookupRoot,
} from './labels';

/**
 * The default adapter: any site the user has enabled and confirmed.
 *
 * WHAT IT WILL NOT DO
 *
 * It never clicks. Not to open a dropdown, not to reveal a step, not once. See
 * CQ-1 in docs/PHASE-9-PLAN.md — a click on an unknown page is an ACTION, and
 * the product's entire promise is that it never acts. A control that can only
 * be operated by clicking is discovered, outlined orange, and handed to the
 * human. That is a worse fill rate and the correct behaviour.
 *
 * WHAT IT IS CAREFUL ABOUT
 *
 * Everything here runs on pages nobody has reviewed. So the traversal is
 * budgeted, every selector is wrapped, every label lookup is tree-scoped, and
 * anything it cannot read back after writing is reported blue ("typed — may
 * need you") rather than green. A green field the site's state never received
 * is how somebody submits an empty application believing it was filled.
 */

export type ScanBudget = {
  /** Wall-clock ceiling for the whole discovery pass. */
  budgetMs: number;
  maxElements: number;
  maxRoots: number;
  maxShadowDepth: number;
};

export const DEFAULT_BUDGET: ScanBudget = {
  // Named budgetMs, and the deadline is computed from it at the single call
  // site. A field called `deadlineMs` holding a duration is a budget that
  // never trips.
  budgetMs: 250,
  maxElements: 20_000,
  maxRoots: 50,
  maxShadowDepth: 4,
};

const IGNORED_INPUT_TYPES = new Set([
  'hidden', 'submit', 'button', 'reset', 'image', 'file', 'password',
  'checkbox-toggle-only',
]);

/** Inputs that are site furniture, not questions. */
function isFurniture(el: Element): boolean {
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (IGNORED_INPUT_TYPES.has(type)) return true;
  if (type === 'search') return true;
  const name = `${el.getAttribute('name') ?? ''} ${el.getAttribute('id') ?? ''}`.toLowerCase();
  return /(^|[_\-\s])(search|csrf|token|captcha|honeypot)([_\-\s\d]|$)/.test(name);
}

/** Collect scan roots: the document plus every reachable OPEN shadow root. */
function scanRoots(doc: Document, budget: ScanBudget): LookupRoot[] {
  const roots: LookupRoot[] = [doc];
  const queue: Array<{ root: LookupRoot; depth: number }> = [{ root: doc, depth: 0 }];

  while (queue.length > 0 && roots.length < budget.maxRoots) {
    const next = queue.shift();
    if (!next || next.depth >= budget.maxShadowDepth) continue;
    let hosts: Element[];
    try {
      hosts = Array.from(next.root.querySelectorAll('*'));
    } catch {
      continue;
    }
    for (const el of hosts) {
      const open = (el as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
      if (!open) continue;
      roots.push(open);
      queue.push({ root: open, depth: next.depth + 1 });
      if (roots.length >= budget.maxRoots) break;
    }
  }

  // Same-origin frames.
  //
  // The origin is checked from the frame's SRC against location.origin, and
  // then contentDocument is null-checked. We deliberately never read
  // `frame.contentWindow.location` — a cross-origin read throws SecurityError,
  // and even caught, Chrome logs it to the console and any window.onerror the
  // site installed can see it. Being quiet on someone else's page matters.
  let frames: HTMLIFrameElement[] = [];
  try {
    frames = Array.from(doc.querySelectorAll('iframe'));
  } catch {
    frames = [];
  }
  for (const frame of frames) {
    if (roots.length >= budget.maxRoots) break;
    try {
      const src = frame.getAttribute('src');
      if (!src) continue;
      const origin = new URL(src, doc.baseURI).origin;
      if (origin !== doc.defaultView?.location.origin) continue;
      const inner = frame.contentDocument;
      if (inner) roots.push(inner);
    } catch {
      continue;
    }
  }

  return roots;
}

const q = <T extends Element>(root: ParentNode, sel: string): T[] => {
  try {
    return Array.from(root.querySelectorAll<T>(sel));
  } catch {
    // A selector this engine cannot parse (or one injected from a config)
    // must never take the whole pass down and fill nothing, silently.
    return [];
  }
};

/**
 * Is this element a freetext answer box?
 *
 * Attribute-based, like engine/sanitise.ts and for the same reason:
 * `isContentEditable` is computed and is not implemented in every host, so a
 * property-only check passes tests while missing the real case.
 */
function isEditable(el: Element): boolean {
  const attr = el.getAttribute('contenteditable');
  if (attr !== null && attr.toLowerCase() !== 'false') return true;
  return el.getAttribute('role') === 'textbox';
}

/** The container a question's parts live in. */
function containerFor(el: Element): Element {
  return (
    el.closest('fieldset, [role="group"], [role="radiogroup"], .field, .question, li, tr') ??
    el.parentElement ??
    el
  );
}

export type GenericBlock = QuestionBlock & {
  /** True when the control can only be operated by opening something. */
  needsDisclosure?: boolean;
};

export function findQuestionBlocksGeneric(
  doc: Document,
  budget: ScanBudget = DEFAULT_BUDGET,
): GenericBlock[] {
  // Date.now(), not performance.now(): millisecond resolution is ample for a
  // 250ms ceiling, and it avoids depending on a per-document performance object
  // that not every host provides identically.
  const deadline = Date.now() + budget.budgetMs;
  const outOfTime = () => Date.now() > deadline;

  const blocks: GenericBlock[] = [];
  const claimed = new Set<Element>();
  let seen = 0;
  let counter = 0;
  const nextId = () => `jf-g${(counter += 1)}`;

  for (const root of scanRoots(doc, budget)) {
    if (outOfTime()) break;

    // --- 1. Native grouped choices ------------------------------------------
    for (const group of q<HTMLElement>(root, 'fieldset, [role="radiogroup"]')) {
      if (outOfTime() || seen++ > budget.maxElements) break;
      const inputs = q<HTMLInputElement>(group, 'input[type="radio"], input[type="checkbox"]');
      if (inputs.length === 0) continue;
      const first = inputs[0];
      if (!first || claimed.has(first)) continue;

      const text = resolveQuestionText(first, group);
      if (!text) continue;

      inputs.forEach((i) => claimed.add(i));
      blocks.push({
        id: nextId(),
        text,
        kind: (first.getAttribute('type') === 'checkbox' ? 'checkbox' : 'radio') as QuestionKind,
        container: group,
        controls: inputs,
        options: inputs
          .map((i) => optionLabelFor(i, { includeValueFallback: false }))
          .filter(Boolean),
      });
    }

    // --- 2. Native single controls ------------------------------------------
    for (const control of q<HTMLElement>(root, 'input, textarea, select')) {
      if (outOfTime() || seen++ > budget.maxElements) break;
      if (claimed.has(control) || isFurniture(control)) continue;

      const container = containerFor(control);
      const text = resolveQuestionText(control, container);
      if (!text) continue;

      claimed.add(control);
      const tag = control.tagName;
      const kind: QuestionKind =
        tag === 'SELECT' ? 'select' : tag === 'TEXTAREA' ? 'textarea' : 'text';

      const options =
        tag === 'SELECT'
          ? q<HTMLOptionElement>(control, 'option')
              .map((o) => cleanText(o.textContent))
              .filter((t) => t.length > 0)
          : [];

      blocks.push({
        id: nextId(),
        text,
        kind,
        container: container as HTMLElement,
        controls: [control],
        options,
      });
    }

    // --- 3. contenteditable, treated as freetext ----------------------------
    for (const box of q<HTMLElement>(root, '[contenteditable], [role="textbox"]')) {
      if (outOfTime() || seen++ > budget.maxElements) break;
      if (claimed.has(box) || !isEditable(box)) continue;
      const container = containerFor(box);
      const text = resolveQuestionText(box, container) || questionTextAbove(box);
      if (!text) continue;
      claimed.add(box);
      blocks.push({
        id: nextId(),
        text,
        kind: 'textarea' as QuestionKind,
        container: container as HTMLElement,
        controls: [box],
        options: [],
      });
    }

    // --- 4. ARIA widgets: READ-ONLY, never operated -------------------------
    //
    // A div[role=combobox] or div[role=radio] cannot be set without clicking.
    // We discover it so the user is told a question exists, mark it
    // needsDisclosure, and leave it. Native controls claimed first above, so a
    // styled <select> is not counted twice here.
    for (const widget of q<HTMLElement>(root, '[role="combobox"], [role="radio"], [role="listbox"]')) {
      if (outOfTime() || seen++ > budget.maxElements) break;
      if (claimed.has(widget)) continue;
      // A native control carrying the role is already handled.
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(widget.tagName)) continue;

      const container = containerFor(widget);
      const text = resolveQuestionText(widget, container);
      if (!text) continue;

      claimed.add(widget);
      blocks.push({
        id: nextId(),
        text,
        kind: 'select' as QuestionKind,
        container: container as HTMLElement,
        controls: [],
        // Options are READ from role=option descendants — reading is fine;
        // it is operating them that is forbidden.
        options: q<HTMLElement>(container, '[role="option"]')
          .map((o) => cleanText(o.textContent))
          .filter(Boolean),
        needsDisclosure: true,
      });
    }
  }

  // The credential/payment rail applies here exactly as it does on SEEK.
  // The credential/payment rail is keyed on `.el`; blocks carry `.container`.
  const { allowed } = partitionBySafety(blocks.map((b) => ({ el: b.container, block: b })));
  return allowed.map((a) => a.block);
}
