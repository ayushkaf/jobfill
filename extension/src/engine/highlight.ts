import type { FillOutcome } from '../shared/types';

const ATTR = 'data-jobfill-state';

/**
 * Outline styling is injected once as a stylesheet keyed off a data attribute,
 * rather than written to element.style, so clearing a pass is one attribute
 * removal and we never fight the site's own inline styles.
 */
const STYLES = `
[${ATTR}] { position: relative; }
[${ATTR}="filled"] {
  outline: 2px solid rgba(34,197,94,.9) !important;
  outline-offset: 2px !important;
  border-radius: 4px;
}
[${ATTR}="needs-you"] {
  outline: 2px dashed rgba(249,115,22,.95) !important;
  outline-offset: 2px !important;
  border-radius: 4px;
}
.jobfill-note {
  display: block;
  margin-top: 4px;
  font: 12px/1.4 ui-sans-serif, system-ui, sans-serif;
  color: rgb(249,115,22);
}
.jobfill-note[data-tone="filled"] { color: rgb(34,197,94); }
`;

export function injectStyles(doc: Document): void {
  if (doc.getElementById('jobfill-styles')) return;
  const style = doc.createElement('style');
  style.id = 'jobfill-styles';
  style.textContent = STYLES;
  (doc.head ?? doc.documentElement).appendChild(style);
}

export function clearHighlights(doc: Document): void {
  doc.querySelectorAll(`[${ATTR}]`).forEach((el) => el.removeAttribute(ATTR));
  doc.querySelectorAll('.jobfill-note').forEach((el) => el.remove());
}

export function applyHighlights(outcomes: FillOutcome[]): void {
  for (const outcome of outcomes) {
    outcome.block.container.setAttribute(ATTR, outcome.status === 'filled' ? 'filled' : 'needs-you');
  }
}

/** Small inline caption under a field, e.g. why it needs attention. */
export function annotate(outcome: FillOutcome, message: string): void {
  const doc = outcome.block.container.ownerDocument;
  const note = doc.createElement('span');
  note.className = 'jobfill-note';
  note.dataset.tone = outcome.status === 'filled' ? 'filled' : 'needs-you';
  note.textContent = message;
  outcome.block.container.appendChild(note);
}
