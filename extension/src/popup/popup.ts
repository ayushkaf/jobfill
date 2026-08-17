import { normaliseHost, permissionPatternFor, isBuiltinHost } from '../shared/host';
import { scriptIdFor } from '../sites/reconcile';

/**
 * The popup is where a user grants a site permission, and it is the ONLY place
 * `chrome.permissions.request` may be called — that API needs a user gesture,
 * and a gesture only exists in a UI context.
 *
 * THE GESTURE RULE: `permissions.request` must be the FIRST async call in the
 * click handler. Any `await` before it discards the gesture and Chrome rejects
 * the request. So the freshness check below is a SYNCHRONOUS read of state the
 * popup captured when it opened, never a fresh `await` on tab state.
 */

declare const chrome: any;

const body = () => document.getElementById('body') as HTMLElement;

/** Captured once, synchronously usable inside the click handler afterwards. */
let currentHost: string | null = null;

function render(html: string): void {
  body().innerHTML = html;
}

function button(id: string, label: string, cls = ''): string {
  return `<button id="${id}" class="${cls}">${label}</button>`;
}

async function activeTabUrl(): Promise<string | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.url ?? null;
  } catch {
    return null;
  }
}

async function serverSites(): Promise<Array<{ host: string; status: string; verifiedAt: string | null }> | null> {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'listSites' });
    return res?.ok ? res.sites : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const url = await activeTabUrl();
  const host = url === null ? null : normaliseHost(url);
  currentHost = host;

  if (host === null) {
    render(
      '<p class="note">JobFill only works on https pages. This page is not one.</p>',
    );
    return;
  }

  if (isBuiltinHost(host)) {
    render(
      `<p>Built in for <span class="host">${host}</span>.</p>` +
        '<p class="note">SEEK support ships with the extension and does not need enabling.</p>',
    );
    return;
  }

  const pattern = permissionPatternFor(host);
  if (pattern === null) {
    render('<p class="note">JobFill cannot be enabled on this address.</p>');
    return;
  }

  const [granted, sites, registered] = await Promise.all([
    chrome.permissions.contains({ origins: [pattern] }).catch(() => false),
    serverSites(),
    chrome.scripting
      .getRegisteredContentScripts()
      .then((l: Array<{ id: string }>) => l.map((s) => s.id))
      .catch(() => [] as string[]),
  ]);

  const row = sites?.find((s) => s.host === host);
  const enabledHere = registered.includes(scriptIdFor(host));

  // THE REPAIR PATH, and it is the primary recovery rather than a fallback.
  // A second permissions.request for an already-granted permission resolves
  // true WITHOUT firing permissions.onAdded, so a design that waits for that
  // event deadlocks silently and the button does nothing, forever.
  if (granted && (!row || row.status !== 'enabled' || !enabledHere)) {
    render(
      `<p>Permission for <span class="host">${host}</span> is already granted, but setup did not finish.</p>` +
        button('finish', 'Finish enabling', 'primary'),
    );
    document.getElementById('finish')?.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'finishEnable', host }).then(close);
    });
    return;
  }

  if (row?.status === 'enabled') {
    const verified = row.verifiedAt !== null;
    render(
      `<p>JobFill is on for <span class="host">${host}</span>.</p>` +
        (verified
          ? '<p class="note">Confirmed. It fills saved answers here.</p>'
          : '<p class="note warn">Not confirmed yet — it will outline what it thinks are questions and fill nothing until you confirm.</p>') +
        button('disable', 'Turn off for this site', 'danger'),
    );
    document.getElementById('disable')?.addEventListener('click', () => {
      const btn = document.getElementById('disable') as HTMLButtonElement;
      btn.disabled = true;
      void chrome.runtime.sendMessage({ type: 'disableSite', host }).then((r: { message?: string }) => {
        render(`<p>JobFill is off for <span class="host">${host}</span>.</p>` +
          (r?.message ? `<p class="note warn">${r.message}</p>` : ''));
      });
    });
    return;
  }

  render(
    `<p>Enable JobFill on <span class="host">${host}</span>?</p>` +
      '<p class="note">It will outline what it thinks are the questions and fill nothing until you confirm they are right. It never submits.</p>' +
      button('enable', 'Enable JobFill on this site', 'primary'),
  );

  document.getElementById('enable')?.addEventListener('click', () => {
    // FIRST async call in the handler. No await before this line, or the
    // gesture is gone and Chrome refuses.
    void chrome.permissions
      .request({ origins: [pattern] })
      .then(async (ok: boolean) => {
        if (!ok) {
          render('<p class="note">Not enabled. Nothing changed.</p>');
          return;
        }
        await chrome.runtime.sendMessage({ type: 'finishEnable', host: currentHost });
        render(
          `<p>JobFill is on for <span class="host">${host}</span>.</p>` +
            '<p class="note">Reload the page — it will outline the questions it finds.</p>',
        );
      })
      .catch(() => render('<p class="note">Could not enable this site.</p>'));
  });
}

void main();
