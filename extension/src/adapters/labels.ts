/**
 * Working out what a control is ASKING. Shared by every adapter.
 *
 * Extracted from `seek.ts` unchanged in behaviour, with two corrections that
 * only matter once an adapter runs somewhere other than SEEK. Both are noted
 * where they occur.
 */

/** Roots that scope an id lookup. A shadow root is not a Document. */
export type LookupRoot = Document | ShadowRoot;

/**
 * The tree an element's ids resolve in.
 *
 * THIS IS THE CORRECTION THAT MATTERS. `label[for]` and `getElementById` are
 * TREE-SCOPED: an element inside a shadow root does not see the light DOM, and
 * the light DOM does not see into it. Passing the top document an element that
 * lives in a shadow root either silently degrades to `questionTextAbove`, or —
 * far worse — matches an UNRELATED light-DOM element that happens to share the
 * id, producing wrong question text, a wrong `matchRule` hit, and a
 * confidently wrong answer in a stranger's form.
 *
 * SEEK has no shadow DOM, so the old `doc`-taking helpers were correct there
 * and are still correct now: for a light-DOM element this returns the document.
 */
export function rootOf(el: Element): LookupRoot {
  const root = el.getRootNode() as LookupRoot | null;
  // Duck-typed, never `instanceof Document`. An element inside a same-origin
  // iframe belongs to a DIFFERENT realm, so it is not an instance of the top
  // frame's Document constructor and the check silently takes the wrong branch.
  // (It also is not a global in every host environment.)
  if (root && typeof (root as Document).querySelector === 'function') return root;
  return el.ownerDocument as Document;
}

const isShadowRoot = (r: LookupRoot): r is ShadowRoot =>
  (r as ShadowRoot).host !== undefined;

export function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
}

/**
 * Escape an id for use in a selector.
 *
 * `doc.defaultView`, not the global `window`. Inside a same-origin iframe the
 * element belongs to a different window, and the global `window.CSS` is the
 * TOP frame's — reading it there is a cross-document assumption that happens
 * to work only because both frames are same-origin. `filler.ts` already does
 * it this way; this brings the label path in line.
 */
function escapeId(root: LookupRoot, id: string): string {
  const doc = isShadowRoot(root) ? root.ownerDocument : (root as Document);
  const css = doc?.defaultView?.CSS?.escape;
  return css ? css(id) : id.replace(/[^\w-]/g, '\\$&');
}

/** Text of a `<label for="id">`, if one points at this control. */
export function labelFor(el: Element): string {
  const id = el.getAttribute('id');
  if (!id) return '';
  const root = rootOf(el);
  // SEEK generates ids containing ':', which breaks an unescaped selector.
  const escaped = escapeId(root, id);
  try {
    return cleanText(root.querySelector(`label[for="${escaped}"]`)?.textContent);
  } catch {
    // A selector this engine cannot parse must not take the whole pass down.
    return '';
  }
}

/** Text of the elements named by aria-labelledby, resolved in the same tree. */
export function ariaLabelledBy(el: Element): string {
  const ids = el.getAttribute('aria-labelledby');
  if (!ids) return '';
  const root = rootOf(el);
  const lookup = (id: string): Element | null => {
    const byId = (root as Document | ShadowRoot & { getElementById?: (i: string) => Element | null })
      .getElementById;
    if (typeof byId === 'function') return byId.call(root, id) as Element | null;
    return root.querySelector(`#${escapeId(root, id)}`);
  };
  return cleanText(
    ids
      .split(/\s+/)
      .map((id) => {
        try {
          return lookup(id)?.textContent ?? '';
        } catch {
          return '';
        }
      })
      .join(' '),
  );
}

/** Walk up for a wrapping `<label>`. */
export function wrappingLabel(el: Element): string {
  const label = el.closest('label');
  return label ? cleanText(label.textContent) : '';
}

/**
 * Last resort: the nearest preceding text above the control.
 *
 * For the portal case — a question rendered as a bare `<div>` above an
 * unlabelled input. Bounded to a few hops so it cannot wander into unrelated
 * copy, which is also why this is LAST: it is the strategy most likely to be
 * wrong, and being wrong here means answering a question nobody asked.
 */
export function questionTextAbove(el: Element): string {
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
export function resolveQuestionText(control: Element, container: Element): string {
  const fromLegend = cleanText(container.querySelector(':scope > legend')?.textContent);
  if (fromLegend) return fromLegend;

  return (
    ariaLabelledBy(control) ||
    labelFor(control) ||
    wrappingLabel(control) ||
    cleanText(control.getAttribute('aria-label')) ||
    cleanText(container.querySelector('legend')?.textContent) ||
    cleanText(control.getAttribute('placeholder')) ||
    questionTextAbove(container)
  );
}

/**
 * The visible label of one radio/checkbox option.
 *
 * `includeValueFallback` exists because the two adapters need different
 * answers. SEEK keeps `input.value` as a last resort — its values are the
 * literal option text. The GENERIC adapter must not: `block.options` flows into
 * the `/decide` payload and therefore to Anthropic, and on an arbitrary site
 * `input.value` is as likely to be `opt_47a9` or a prefilled user answer as it
 * is to be a label.
 */
export function optionLabelFor(
  input: HTMLInputElement,
  { includeValueFallback }: { includeValueFallback: boolean },
): string {
  return (
    labelFor(input) ||
    wrappingLabel(input) ||
    cleanText(input.getAttribute('aria-label')) ||
    (includeValueFallback ? cleanText(input.value) : '')
  );
}
