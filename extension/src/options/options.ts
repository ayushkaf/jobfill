import type { ActiveProfileResponse, BgResponse, Settings } from '../shared/types';

const DEFAULTS: Settings = { baseUrl: '', token: '', aiDrafting: true };

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const baseUrlInput = $<HTMLInputElement>('baseUrl');
const tokenInput = $<HTMLInputElement>('token');
const aiInput = $<HTMLInputElement>('aiDrafting');
const statusEl = $<HTMLDivElement>('status');

function setStatus(message: string, tone: 'ok' | 'err'): void {
  statusEl.textContent = message;
  statusEl.className = tone;
}

/** Trailing slashes and a pasted-in `/profile/active` are both easy mistakes. */
function normalise(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/profile\/active$/, '');
}

async function load(): Promise<void> {
  const settings = (await chrome.storage.local.get(DEFAULTS)) as Settings;
  baseUrlInput.value = settings.baseUrl;
  tokenInput.value = settings.token;
  aiInput.checked = settings.aiDrafting;
}

$('save').addEventListener('click', async () => {
  await chrome.storage.local.set({
    baseUrl: normalise(baseUrlInput.value),
    token: tokenInput.value.trim(),
    aiDrafting: aiInput.checked,
  });
  baseUrlInput.value = normalise(baseUrlInput.value);
  setStatus('Saved.', 'ok');
});

$('test').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('test');
  const baseUrl = normalise(baseUrlInput.value);
  const token = tokenInput.value.trim();

  if (!baseUrl || !token) {
    setStatus('Enter both the API base URL and a token first.', 'err');
    return;
  }

  button.disabled = true;
  setStatus('Checking…', 'ok');

  const res: BgResponse<ActiveProfileResponse> = await chrome.runtime.sendMessage({
    type: 'testConnection',
    baseUrl,
    token,
  });

  button.disabled = false;

  if (!res.ok) {
    setStatus(res.error, 'err');
    return;
  }

  const resume = res.data.documents.find((d) => d.kind === 'resume' && d.isDefault);
  setStatus(
    `Connected. Active profile: ${res.data.profile.name} · ${res.data.rules.length} saved answers` +
      (resume ? ` · resume "${resume.label}"` : ''),
    'ok',
  );
});

void load();
