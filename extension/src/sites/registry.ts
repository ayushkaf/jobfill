import { planReconcile, scriptIdFor, type ServerSite } from './reconcile';
import { permissionPatternFor } from '../shared/host';

/**
 * The ONLY module that calls `chrome.scripting.*`.
 *
 * Everything it does is decided by `planReconcile`, which is pure and
 * table-tested. Keeping the API calls in one thin layer means the decisions can
 * be verified under jsdom (where the `chrome` namespace does not exist at all)
 * and only the mechanical execution is untested here.
 *
 * MV3 CONTENT SCRIPTS CANNOT CALL THIS. They get `chrome.i18n`,
 * `chrome.storage`, `chrome.dom`, `chrome.runtime` and part of
 * `chrome.extension` — nothing else. Any "the content script unregisters
 * itself when it sees a ban" path is dead code that throws TypeError, which is
 * why the ban path goes through the service worker and a local ban list the
 * content script merely READS.
 */

declare const chrome: any;

export async function registeredIds(): Promise<string[]> {
  try {
    const list = await chrome.scripting.getRegisteredContentScripts();
    return list.map((s: { id: string }) => s.id);
  } catch {
    return [];
  }
}

export async function grantedOrigins(): Promise<string[]> {
  try {
    const all = await chrome.permissions.getAll();
    return all.origins ?? [];
  } catch {
    return [];
  }
}

/** Register one host. Never called except from a plan. */
export async function registerHost(host: string): Promise<boolean> {
  const pattern = permissionPatternFor(host);
  if (pattern === null) return false;
  try {
    await chrome.scripting.registerContentScripts([
      {
        id: scriptIdFor(host),
        matches: [pattern],
        js: ['content.js'],
        runAt: 'document_idle',
        // Top frame only. A same-origin iframe is reached from the top
        // document; allFrames would run a second copy in every ad frame.
        allFrames: false,
        persistAcrossSessions: true,
        world: 'ISOLATED',
      },
    ]);
    return true;
  } catch {
    // Already registered, or a bad pattern. Either way the caller must not
    // conclude it succeeded.
    return false;
  }
}

export async function unregisterHost(host: string): Promise<boolean> {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [scriptIdFor(host)] });
    return true;
  } catch {
    // unregisterContentScripts rejects on an unknown id. That is fine when we
    // are tidying up, and NOT fine during a disable — see disableSite.
    return false;
  }
}

/**
 * Bring local registrations in line with the server.
 *
 * Runs on startup and on install. Registers only where the permission is
 * ALREADY granted, so the server can say "stop" but never "start".
 */
export async function reconcile(server: readonly ServerSite[] | null): Promise<void> {
  const [granted, registered] = await Promise.all([grantedOrigins(), registeredIds()]);
  const plan = planReconcile({ granted, registered, server });

  for (const host of plan.toRegister) await registerHost(host);
  for (const id of plan.toUnregister) {
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    } catch {
      /* already gone */
    }
  }
}

/**
 * Disable a site, in an order where every step leaves capability no greater
 * than it was.
 *
 *   1. unregister  — local, near-infallible, stops code running NOW.
 *                    On failure ABORT: never continue and appear to have
 *                    disabled while the script is still live.
 *   2. server POST — what stops the user's other devices.
 *   3. permissions.remove — CHECK THE BOOLEAN. It cannot subtract one origin
 *                    from a broad "On all sites" grant and refuses to remove a
 *                    required permission, so a disable flow that assumes it
 *                    worked is built on sand.
 */
export async function disableSite(
  host: string,
  postDisable: (host: string) => Promise<boolean>,
): Promise<{ ok: boolean; permissionRetained: boolean; message?: string }> {
  const unregistered = await unregisterHost(host);
  const stillRegistered = (await registeredIds()).includes(scriptIdFor(host));
  if (!unregistered && stillRegistered) {
    return {
      ok: false,
      permissionRetained: true,
      message: 'Could not stop JobFill running on this site. Nothing was changed.',
    };
  }

  await postDisable(host).catch(() => false);

  const pattern = permissionPatternFor(host);
  let permissionRetained = false;
  if (pattern !== null) {
    const removed = await chrome.permissions
      .remove({ origins: [pattern] })
      .catch(() => false);
    if (!removed) {
      permissionRetained = await chrome.permissions
        .contains({ origins: [pattern] })
        .catch(() => false);
    }
  }

  return {
    ok: true,
    permissionRetained,
    message: permissionRetained
      ? 'JobFill has stopped running here. Chrome kept the site permission because it was granted as part of a broader "on all sites" access setting — remove it in chrome://extensions if you want it gone.'
      : undefined,
  };
}
