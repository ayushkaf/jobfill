/**
 * Detection-only mode.
 *
 * THE GATE IS ON TRANSMISSION, NOT ON DOM WRITES.
 *
 * The tempting reading of "detection-only" is "look but do not fill", i.e. a
 * write gate. That is the wrong boundary and it is wrong in the direction that
 * matters. Before the user has confirmed that JobFill has correctly identified
 * the questions on a page, we do not know what the page IS. `scrapeJobDescription`
 * takes the first `article`/`main` it finds; on `intranet.acme.com` that is a
 * colleague's performance review, and a write gate would happily post it into
 * an Anthropic prompt while proudly not filling anything.
 *
 * So in `detect` mode the pass runs entirely locally: discovery, outlines, the
 * panel, Confirm and Report-wrong. Nothing describing the page leaves the
 * browser. The server enforces the same rule independently — `/ai/decide`,
 * `/ai/draft` and `/applications/log` all resolve policy from the sender-derived
 * host and refuse — because a client-side gate alone is a promise, not a
 * control.
 *
 * Report-wrong is the ONE thing that transmits in detect mode, and it is
 * exactly why the allow-list stripper exists: it carries structure, never
 * values.
 */

export type SiteMode = 'fill' | 'detect' | 'off';

/**
 * Message types that carry something about the page to the server.
 *
 * An allow-list would be wrong here: a new message type must be classified
 * deliberately, and the safe default for something unclassified is "this
 * transmits". So the non-transmitting set is the short, closed one.
 */
const NON_TRANSMITTING = new Set([
  'getProfile',
  'testConnection',
  'siteGate',
  'listSites',
  'enableSite',
  'disableSite',
  'verifySite',
  // Report-wrong. It transmits STRUCTURE ONLY, already through the stripper,
  // and it is the one channel detection-only exists to feed.
  'adapterFeedback',
]);

export function carriesPageContent(type: string): boolean {
  return !NON_TRANSMITTING.has(type);
}

export type PassPlan = {
  /** Run discovery and paint outlines. */
  discover: boolean;
  /** Write answers into the page. */
  fill: boolean;
  /** Send anything describing the page to the server. */
  transmit: boolean;
  /** Show Confirm / Report-wrong instead of the normal panel actions. */
  confirmUi: boolean;
};

export function planPass(mode: SiteMode): PassPlan {
  switch (mode) {
    case 'fill':
      return { discover: true, fill: true, transmit: true, confirmUi: false };
    case 'detect':
      return { discover: true, fill: false, transmit: false, confirmUi: true };
    default:
      // `off` means genuinely nothing: no discovery, no DOM read beyond the
      // gate call itself, no outlines.
      return { discover: false, fill: false, transmit: false, confirmUi: false };
  }
}

export type SendFn = (msg: { type: string } & Record<string, unknown>) => Promise<unknown>;

export type BlockedSend = {
  send: SendFn;
  /** Message types this pass refused to send. Surfaced in the panel. */
  blocked: string[];
};

/**
 * Wrap a send function so that, in a mode which may not transmit, anything
 * carrying page content is refused before it reaches the network.
 *
 * Returns the refusals rather than swallowing them: a message that vanishes
 * silently is indistinguishable from one that was never attempted, and the
 * panel needs to be able to say "AI answering is paused until you confirm this
 * site" rather than appearing broken.
 */
export function gateSend(plan: PassPlan, send: SendFn): BlockedSend {
  const blocked: string[] = [];
  if (plan.transmit) return { send, blocked };

  return {
    blocked,
    send: async (msg) => {
      if (carriesPageContent(msg.type)) {
        blocked.push(msg.type);
        return { ok: false, error: 'not-confirmed', code: 'site_not_verified' };
      }
      return send(msg);
    },
  };
}
