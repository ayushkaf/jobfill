import type { ActiveProfileResponse, BgRequest, BgResponse, Settings } from './shared/types';

/**
 * Service worker: the only place that talks to the JobFill server.
 *
 * Keeping fetches here rather than in the content script means the API token
 * never enters a job site's page context, and requests carry the extension's
 * own origin — which is exactly what the server's CORS policy allows.
 */

const DEFAULTS: Settings = { baseUrl: '', token: '', aiDrafting: true };

async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...stored } as Settings;
}

function normaliseBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

async function callApi<T>(
  path: string,
  init: RequestInit,
  override?: { baseUrl: string; token: string },
): Promise<BgResponse<T>> {
  const settings = override ?? (await getSettings());
  const base = normaliseBase(settings.baseUrl);

  if (!base || !settings.token) {
    return { ok: false, error: 'JobFill is not paired yet. Open the extension options.' };
  }

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${settings.token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    return { ok: false, error: `Could not reach ${base}. Is JobFill running?` };
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* handled below */
  }

  const obj = (payload ?? {}) as Record<string, unknown>;

  if (!res.ok) {
    const error =
      typeof obj.error === 'string'
        ? obj.error
        : res.status === 401
          ? 'Token rejected. Generate a new one in JobFill settings.'
          : res.status === 403
            ? 'This JobFill account is not permitted to do that.'
            : `Request failed (${res.status}).`;
    // The server sends a stable code for conditions the client must handle
    // differently from a generic failure — never string-match the prose.
    const code = typeof obj.code === 'string' ? obj.code : undefined;
    return { ok: false, error, code };
  }

  return { ok: true, data: obj as T };
}

async function handle(message: BgRequest, senderHostname: string | null = null): Promise<BgResponse> {
  /**
   * Derived by the listener from sender.origin — never from the message body.
   *
   * Stage D3: every endpoint that carries page content now sends it, and the
   * server resolves the per-site policy from it. Because it comes from
   * sender.origin rather than the payload, a content script cannot widen its
   * own reach by claiming to run on a site the user enabled — the listener
   * refuses a body-supplied host outright.
   */
  const needHost = (): string | null => senderHostname;
  switch (message.type) {
    case 'getProfile':
      return callApi<ActiveProfileResponse>('/profile/active', { method: 'GET' });

    case 'testConnection':
      return callApi<ActiveProfileResponse>(
        '/profile/active',
        { method: 'GET' },
        { baseUrl: message.baseUrl, token: message.token },
      );

    case 'learn': {
      const host = needHost();
      if (!host) return { ok: false, error: 'This action must come from a page.' };
      return callApi('/answers/learn', {
        method: 'POST',
        body: JSON.stringify({ host, question: message.question, answer: message.answer }),
      });
    }

    case 'decide': {
      const settings = await getSettings();
      if (!settings.aiDrafting) {
        return { ok: false, error: 'AI answering is switched off in the extension options.' };
      }
      const host = needHost();
      if (!host) return { ok: false, error: 'This action must come from a page.' };
      // ONE call for the whole page — never one per question.
      return callApi('/ai/decide', {
        method: 'POST',
        body: JSON.stringify({
          host,
          jobTitle: message.jobTitle,
          jobUrl: message.jobUrl,
          jobDescription: message.jobDescription,
          questions: message.questions,
        }),
      });
    }

    case 'draft': {
      // Respect the user's own toggle before spending their Anthropic credit.
      const settings = await getSettings();
      if (!settings.aiDrafting) {
        return { ok: false, error: 'AI drafting is switched off in the extension options.' };
      }
      const host = needHost();
      if (!host) return { ok: false, error: 'This action must come from a page.' };
      return callApi('/ai/draft', {
        method: 'POST',
        body: JSON.stringify({ host, question: message.question }),
      });
    }

    case 'logApplication': {
      const host = needHost();
      if (!host) return { ok: false, error: 'This action must come from a page.' };
      return callApi('/applications/log', {
        method: 'POST',
        body: JSON.stringify({
          host,
          site: message.site,
          jobTitle: message.jobTitle,
          jobUrl: message.jobUrl,
          filledCount: message.filledCount,
          reviewCount: message.reviewCount,
          usedRuleIds: message.usedRuleIds,
          layer1Count: message.layer1Count,
          layer2Count: message.layer2Count,
          layer3Count: message.layer3Count,
          cacheHits: message.cacheHits,
          cacheMisses: message.cacheMisses,
          decideCalls: message.decideCalls,
          inputTokens: message.inputTokens,
          outputTokens: message.outputTokens,
          cacheReadTokens: message.cacheReadTokens,
          cacheCreationTokens: message.cacheCreationTokens,
          estimatedCostMicros: message.estimatedCostMicros,
        }),
      });
    }

    default:
      return { ok: false, error: 'Unknown request.' };
  }
}

/**
 * The origin a content-script message came from is DERIVED FROM THE SENDER,
 * never read from the message body.
 *
 * Before Phase 9 the sender was ignored (`_sender`) because content.js only
 * ever ran on SEEK, so there was one possible origin. Once the script can be
 * registered on arbitrary hosts, a body-supplied origin would let a script
 * running on evil.example ask for — and receive — the site policy, selector
 * overrides and fill capability belonging to careers.acme.com.
 *
 * `sender.origin` is set by Chrome and cannot be forged by page script.
 */
function senderHost(sender: { tab?: unknown; origin?: string; url?: string }): string | null {
  // No tab means it did not come from a page context (popup, options). Those
  // are trusted surfaces and supply their own host explicitly.
  if (!sender.tab) return null;
  const raw = sender.origin ?? sender.url;
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

chrome.runtime.onMessage.addListener((message: BgRequest, sender, sendResponse) => {
  const fromPage = Boolean((sender as { tab?: unknown }).tab);
  const derivedHost = senderHost(sender as { tab?: unknown; origin?: string; url?: string });

  // A page-context message that carries its own host is refused outright
  // rather than quietly corrected: a client sending one is either an old
  // build or is probing, and both are worth failing loudly.
  if (fromPage && typeof (message as { host?: unknown }).host === 'string') {
    sendResponse({ ok: false, error: 'host is derived from the sender, not the body' });
    return true;
  }

  handle(message, fromPage ? derivedHost : null)
    .then(sendResponse)
    .catch((err: unknown) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Unexpected error.' }),
    );
  // Keeps the message channel open for the async response.
  return true;
});
