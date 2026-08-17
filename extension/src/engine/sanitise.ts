/**
 * Strip every user VALUE out of a block of HTML, leaving only structure.
 *
 * This runs before "report wrong" feedback leaves the browser. The promise it
 * implements is narrow and absolute: JobFill never transmits what a user typed
 * on an arbitrary website. What the admin queue needs in order to fix an
 * adapter is the SHAPE of the markup — tags, roles, classes, label text — and
 * nothing the user entered.
 *
 * GOVERNING RULE: allow-list, never deny-list.
 *
 * A deny-list of "attributes that hold values" is wrong the first time a site
 * uses `data-initial-value`, and wrong silently. So this walks the tree and
 * rebuilds it, copying across only attributes that are explicitly permitted.
 * An attribute nobody has thought about is dropped, which is the safe default.
 *
 * This is the FIRST of two lines of defence. The server re-runs an equivalent
 * strip on receipt, because a server that trusts a client to have sanitised is
 * not sanitising.
 */

/**
 * Attributes worth keeping, because an adapter is written against them.
 * Everything else is dropped, including anything `data-*`.
 *
 * Note what is NOT here: `value`, `checked`, `selected`, `placeholder`,
 * `title`, `alt`, `src`, `href`, `style`, and every event handler.
 *
 *   - `placeholder` is dropped even though it is often the only label, because
 *     on a prefilled form it is indistinguishable from a value and some sites
 *     put the user's own saved answer there. Losing a little diagnostic value
 *     is the correct trade.
 *   - `title` and `alt` routinely carry names ("Photo of Aayush Kafle").
 *   - `src` can be a `data:` URI containing an avatar — an image of the user
 *     smuggled through a field nobody thinks of as user data.
 */
const KEEP_ATTRS = new Set([
  'id',
  'class',
  'name',
  'type',
  'role',
  'for',
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-controls',
  'aria-expanded',
  'aria-required',
  'aria-invalid',
  'tabindex',
  'hidden',
  'disabled',
  'required',
  'multiple',
  'rows',
  'cols',
  'colspan',
  'rowspan',
]);

/** Elements whose text content is user input rather than page furniture. */
const VALUE_BEARING_TEXT = new Set(['TEXTAREA', 'OPTION']);

/** Elements that are dropped whole — they carry payload, not structure. */
const DROP_ELEMENTS = new Set(['SCRIPT', 'STYLE', 'IMG', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED']);

/**
 * Text that looks like it identifies a person, wherever it appears.
 *
 * Label text is kept because it is the whole point of the feedback, but a
 * "label" on a badly built page is sometimes a rendered value. These patterns
 * are the same shapes Phase 8 strips from question text, applied here so the
 * two pipelines agree.
 */
const TEXT_REDACTIONS: Array<[RegExp, string]> = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/(?:\+?\d[\d\s()-]{7,}\d)/g, '[phone]'],
  [/\b\d{5,}\b/g, '[number]'],
  [/https?:\/\/\S+/g, '[url]'],
];

function redactText(s: string): string {
  let out = s;
  for (const [re, to] of TEXT_REDACTIONS) out = out.replace(re, to);
  // Collapse whitespace so the payload is small and diffable.
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Rebuild `el` as a value-free clone.
 *
 * Rebuilding rather than mutating a clone is deliberate: mutation means
 * remembering to clear the live DOM properties (`.value`, `.checked`) as well
 * as the attributes, and `outerHTML` does not reflect those properties anyway,
 * so a mutation-based approach can look correct while leaking through a path
 * that never appears in the string.
 */
/**
 * Is this element a freetext answer box?
 *
 * Checks the ATTRIBUTE, not only `isContentEditable`. The property is computed
 * and inherited, which is correct in a real browser but is not implemented in
 * jsdom — so a property-only check passed every test while leaking the entire
 * contents of a contenteditable in the one environment that could verify it.
 * The attribute check is also the more robust of the two: it cannot be defeated
 * by a host that has not implemented the property.
 *
 * `contenteditable="false"` explicitly opts out, so it is honoured.
 */
function isEditable(el: Element): boolean {
  const attr = el.getAttribute('contenteditable');
  if (attr !== null && attr.toLowerCase() !== 'false') return true;
  if (el.getAttribute('role') === 'textbox') return true;
  return (el as HTMLElement).isContentEditable === true;
}

function rebuild(el: Element, doc: Document, depth: number): Element | null {
  if (DROP_ELEMENTS.has(el.tagName)) return null;
  // A runaway nesting depth is a malformed page, not a useful report.
  if (depth > 40) return null;

  const out = doc.createElement(el.tagName.toLowerCase());

  for (const attr of Array.from(el.attributes)) {
    if (!KEEP_ATTRS.has(attr.name)) continue;
    // Even a kept attribute gets its text redacted: aria-label is frequently
    // "Answer for Aayush Kafle" or contains an address.
    out.setAttribute(attr.name, redactText(attr.value).slice(0, 200));
  }

  if (VALUE_BEARING_TEXT.has(el.tagName)) {
    // A textarea's text IS the user's answer. An <option>'s text is a site
    // label, but a selected option is a value, and telling them apart from the
    // string alone is not reliable — so option text is kept only as a count.
    if (el.tagName === 'OPTION') out.textContent = '[option]';
    return out;
  }

  if (isEditable(el)) {
    // contenteditable is a freetext answer box. Its entire subtree is input.
    out.textContent = '[contenteditable]';
    return out;
  }

  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3 /* text */) {
      const t = redactText(child.textContent ?? '');
      if (t) out.appendChild(doc.createTextNode(t.slice(0, 300)));
    } else if (child.nodeType === 1 /* element */) {
      const built = rebuild(child as Element, doc, depth + 1);
      if (built) out.appendChild(built);
    }
    // Comments and everything else are dropped.
  }

  return out;
}

/** Hard ceiling on what may be transmitted, after stripping. */
export const MAX_FEEDBACK_HTML = 20_000;

/**
 * Produce the structure-only HTML for one question block.
 *
 * Returns `null` when there is nothing safe to send, which the caller must
 * treat as "do not transmit" rather than "send an empty string".
 */
export function structureOnly(el: Element): string | null {
  const doc = el.ownerDocument;
  if (!doc) return null;

  const built = rebuild(el, doc, 0);
  if (!built) return null;

  const html = built.outerHTML;
  if (html.length === 0) return null;
  // Over the cap returns NULL, never a slice. Slicing produced a half-open tag
  // fragment — precisely the thing the server must never attempt to parse —
  // and the caller already treats null as "do not transmit".
  return html.length > MAX_FEEDBACK_HTML ? null : html;
}

/**
 * Belt-and-braces assertion used by the tests and by the caller before send.
 *
 * If any of these appear in the output, something upstream regressed and the
 * payload must not leave the machine.
 */
export function looksSanitised(html: string): boolean {
  return !/\svalue\s*=|\schecked\b|\sselected\b|\ssrc\s*=|\splaceholder\s*=|\stitle\s*=|\salt\s*=/i.test(
    html,
  );
}
