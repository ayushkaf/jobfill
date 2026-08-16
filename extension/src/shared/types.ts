export type QuestionKind = 'text' | 'textarea' | 'select' | 'radio' | 'checkbox';

export interface QuestionBlock {
  /** Stable within one scan; used to correlate panel rows with fields. */
  id: string;
  text: string;
  kind: QuestionKind;
  /** The container element, outlined to show status. */
  container: HTMLElement;
  /** The control(s) that actually receive the answer. */
  controls: HTMLElement[];
  /** Selectable labels for radio/checkbox/select; empty for free text. */
  options: string[];
}

export type FillStatus = 'filled' | 'needs-you' | 'failed';

/** Where an answer came from — drives the outline colour and the review copy. */
export type AnswerSource = 'rule' | 'existing' | 'ai' | null;

export interface FillOutcome {
  block: QuestionBlock;
  status: FillStatus;
  answer: string | null;
  ruleId: string | null;
  source: AnswerSource;
}

export interface DraftResponse {
  answer: string;
  source: 'ai';
  notice: string;
}

export interface ProfileRule {
  id: string;
  keywords: string[];
  answer: string;
  source: string;
  timesUsed: number;
}

export interface ProfileDocument {
  id: string;
  kind: string;
  label: string;
  filename: string;
  isDefault: boolean;
}

export interface ActiveProfileResponse {
  profile: {
    id: string;
    name: string;
    title: string | null;
    firstName: string | null;
    lastName: string | null;
    phone: string | null;
    suburb: string | null;
    postcode: string | null;
    workRights: string | null;
    noticePeriod: string | null;
    expectedSalary: string | null;
    currentRole: string | null;
    skills: string | null;
    aiNotes: string | null;
  };
  documents: ProfileDocument[];
  rules: ProfileRule[];
  capabilities: { aiDrafting: boolean };
}

/** Messages the content script and options page send to the service worker. */
export type BgRequest =
  | { type: 'getProfile' }
  | { type: 'testConnection'; baseUrl: string; token: string }
  | { type: 'learn'; question: string; answer: string }
  | { type: 'draft'; question: string }
  | {
      type: 'logApplication';
      site: string;
      jobTitle: string | null;
      jobUrl: string | null;
      filledCount: number;
      reviewCount: number;
      usedRuleIds: string[];
    };

export type BgResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface Settings {
  baseUrl: string;
  token: string;
  aiDrafting: boolean;
}
