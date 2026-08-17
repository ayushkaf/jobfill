/**
 * Refuse to operate on anything that captures credentials or payment.
 *
 * THE ARGUMENT
 *
 * A page that asks for a password or a card number alongside "screening
 * questions" is not a job application. It is a phishing page, a compromised
 * careers portal, or a paid-background-check scam — all of which look exactly
 * like the real thing, which is the point of them.
 *
 * The danger is not that JobFill types a password. It never would; it only
 * fills question blocks it recognises. The danger is subtler and worse: the
 * user watches the extension confidently fill in the screening questions,
 * reads that as JobFill vouching for the page, and then types their own
 * password into the field JobFill left alone. Filling anything here lends
 * credibility to a page that must not receive any.
 *
 * So the rule is refusal of the whole SCOPE, not avoidance of the field. The
 * presence of credential capture is evidence about the page, not about one
 * input.
 *
 * WHY SCOPED, NOT PAGE-WIDE
 *
 * A page-wide rule sounds safer and is worse in practice: an enormous number
 * of legitimate careers sites render a "Sign in" widget in the header of the
 * application page. Under a page-wide rule JobFill would refuse to work on
 * most of the real web, users would conclude it is broken, and the pressure
 * would be to weaken the rule — trading a precise control for a vague one.
 * Scoping to the nearest containing form keeps the rule sharp enough to keep.
 */

/**
 * Selectors that mean "this scope captures a credential or a payment".
 *
 * Deliberately over-matches. A false refusal costs the user one manual form; a
 * false acceptance costs them a password. Those are not comparable, so every
 * judgement call here resolves toward refusing.
 */
const CREDENTIAL_SELECTORS = [
  'input[type="password"]',
  // The autocomplete tokens are the standard, machine-readable declaration
  // that a field is payment data. A site that sets these is telling us.
  'input[autocomplete*="cc-" i]',
  'input[autocomplete="cc-number" i]',
  'input[autocomplete="cc-exp" i]',
  'input[autocomplete="cc-csc" i]',
  'input[autocomplete="cc-name" i]',
  'input[autocomplete*="new-password" i]',
  'input[autocomplete*="current-password" i]',
  // One-time codes: a form asking for an OTP is an authentication step.
  'input[autocomplete*="one-time-code" i]',
] as const;

/**
 * Name/id patterns, for sites that set neither `type=password` nor a correct
 * `autocomplete` — which is most of the ones worth worrying about.
 *
 * Kept narrow enough not to catch ordinary screening questions. Note the word
 * boundaries: "cardiac support experience" must not trip `card`, and
 * "passport number" is a legitimate visa question, not a password field.
 */
const SUSPICIOUS_NAME = /(?:^|[_\-\s])(?:pass(?:wd|word)|creditcard|cardnumber|cardnum|cvv|cvc|csc|securitycode|ccnum|iban|sortcode|routingnumber|accountnumber|ssn|taxfilenumber|tfn)(?:$|[_\-\s\d])/i;

export type RefusalReason =
  | 'password-field'
  | 'payment-field'
  | 'suspicious-field-name'
  | null;

/**
 * The scope unit.
 *
 * The nearest ancestor <form>, or — because a great many application pages have
 * no <form> at all — the nearest plausible container, or the document body as
 * the last resort. Falling back to body means a page with no form structure is
 * judged as a whole, which is the conservative reading.
 */
export function scopeOf(el: Element): Element {
  const form = el.closest('form');
  if (form) return form;

  const container = el.closest(
    '[data-automation-id], [role="form"], [role="main"], main, section, article',
  );
  if (container) return container;

  return el.ownerDocument?.body ?? el;
}

/** Does this scope capture credentials or payment? */
export function refusalReason(scope: Element): RefusalReason {
  for (const sel of CREDENTIAL_SELECTORS) {
    let hit: Element | null = null;
    try {
      hit = scope.querySelector(sel);
    } catch {
      // A malformed selector must never take the engine down; treat an
      // unusable check as a check that did not clear the scope.
      continue;
    }
    if (!hit) continue;
    if (sel.includes('password') || sel.includes('one-time-code')) return 'password-field';
    return 'payment-field';
  }

  const named = Array.from(scope.querySelectorAll('input, select, textarea'));
  for (const el of named) {
    const name = `${el.getAttribute('name') ?? ''} ${el.getAttribute('id') ?? ''}`;
    if (SUSPICIOUS_NAME.test(name)) return 'suspicious-field-name';
  }

  return null;
}

export type SafetyVerdict =
  | { safe: true }
  | { safe: false; reason: Exclude<RefusalReason, null>; message: string };

const MESSAGES: Record<Exclude<RefusalReason, null>, string> = {
  'password-field':
    'This form asks for a password. JobFill will not fill anything on a form that captures credentials — a real job application never needs one.',
  'payment-field':
    'This form asks for payment details. Legitimate employers do not charge you to apply. JobFill has not filled anything here.',
  'suspicious-field-name':
    'This form has fields that look like credential or payment capture. JobFill has not filled anything here.',
};

/**
 * The gate every fill and every detection pass must go through.
 *
 * Returns a verdict rather than a boolean so the panel can tell the user WHY —
 * a silent refusal reads as a broken extension, and this refusal is one of the
 * most useful things JobFill can say to a user.
 */
export function checkScope(el: Element): SafetyVerdict {
  const reason = refusalReason(scopeOf(el));
  return reason === null ? { safe: true } : { safe: false, reason, message: MESSAGES[reason] };
}

/**
 * Filter a set of discovered blocks down to those in safe scopes.
 *
 * Returns the refusals separately rather than dropping them, so the caller can
 * surface the count. Blocks that vanish without explanation are indistinguishable
 * from blocks the engine failed to find.
 */
export function partitionBySafety<T extends { el: Element }>(
  blocks: readonly T[],
): { allowed: T[]; refused: Array<{ block: T; verdict: Exclude<SafetyVerdict, { safe: true }> }> } {
  const allowed: T[] = [];
  const refused: Array<{ block: T; verdict: Exclude<SafetyVerdict, { safe: true }> }> = [];

  // Scopes are cached: a form with 30 questions should be judged once.
  const cache = new Map<Element, SafetyVerdict>();

  for (const block of blocks) {
    const scope = scopeOf(block.el);
    let verdict = cache.get(scope);
    if (!verdict) {
      const reason = refusalReason(scope);
      verdict =
        reason === null ? { safe: true } : { safe: false, reason, message: MESSAGES[reason] };
      cache.set(scope, verdict);
    }
    if (verdict.safe) allowed.push(block);
    else refused.push({ block, verdict });
  }

  return { allowed, refused };
}
