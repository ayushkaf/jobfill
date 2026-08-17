import { BUILTIN_HOSTS } from '../shared/host';

/**
 * What should be registered, given what Chrome says is granted, what is
 * currently registered, and what the server says is enabled.
 *
 * PURE. No `chrome` reference anywhere in this file — that is what makes the
 * decision table testable under jsdom, where the `chrome.*` namespace does not
 * exist at all. `registry.ts` is the only module allowed to call the APIs, and
 * it does exactly what this function returns.
 *
 * THE RULE THAT MATTERS: a script is registered only when the permission is
 * ALREADY granted for that exact host. This function never proposes acquiring
 * a permission, so no server response can widen what the extension can reach.
 * The server is allowed to say "stop", never "start".
 */

export type ServerSite = { host: string; status: 'enabled' | 'disabled' };

export type ReconcileInput = {
  /** `chrome.permissions.getAll().origins` — exact pattern strings. */
  granted: readonly string[];
  /** Ids from `chrome.scripting.getRegisteredContentScripts()`. */
  registered: readonly string[];
  /** The server's list, or `null` when it could not be reached. */
  server: readonly ServerSite[] | null;
};

export type ReconcilePlan = {
  toRegister: string[];
  toUnregister: string[];
};

export const scriptIdFor = (host: string): string => `jf:site:${host}`;
export const hostFromScriptId = (id: string): string | null =>
  id.startsWith('jf:site:') ? id.slice('jf:site:'.length) : null;

/**
 * Is this exact host granted?
 *
 * Membership is EXACT STRING EQUALITY against the exact pattern for that
 * host, never subsumption. A user who selects "On all sites" in chrome://extensions holds
 * the all-sites pattern, which technically covers every host — and treating that as
 * "granted" for every host the server lists would register content scripts
 * across the web from a setting the user believed was about convenience.
 * Chrome offers that setting only because we declare `optional_host_permissions`,
 * so we must not treat it as consent for any particular site.
 */
function isGranted(granted: readonly string[], host: string): boolean {
  return granted.includes(`https://${host}/*`);
}

export function planReconcile(input: ReconcileInput): ReconcilePlan {
  const { granted, registered, server } = input;

  // Server unreachable: change NOTHING. Unregistering would break working
  // sites on a transient network blip; registering would act on stale data.
  if (server === null) return { toRegister: [], toUnregister: [] };

  const enabled = new Map<string, ServerSite>();
  for (const s of server) enabled.set(s.host, s);

  const toRegister: string[] = [];
  const toUnregister: string[] = [];

  for (const s of server) {
    if (s.status !== 'enabled') continue;
    /**
     * BUILTIN EXCLUSION.
     *
     * `chrome.permissions.getAll().origins` includes the REQUIRED manifest
     * host permissions, so SEEK always looks granted. Without this row we
     * register a dynamic script for SEEK on top of the static content_scripts
     * entry: content.js injected twice per page, two observers, two panels,
     * and two logApplication POSTs per fill.
     */
    if (BUILTIN_HOSTS.includes(s.host)) continue;

    if (!isGranted(granted, s.host)) continue; // cross-device: never widen
    if (registered.includes(scriptIdFor(s.host))) continue;
    toRegister.push(s.host);
  }

  for (const id of registered) {
    const host = hostFromScriptId(id);
    if (host === null) continue; // not ours; leave it alone

    const row = enabled.get(host);
    const shouldRun =
      row !== undefined && row.status === 'enabled' && isGranted(granted, host);

    if (!shouldRun) toUnregister.push(id);
  }

  return { toRegister, toUnregister };
}
