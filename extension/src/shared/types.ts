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

export type Confidence = 'high' | 'medium' | 'low';

export interface FillOutcome {
  block: QuestionBlock;
  status: FillStatus;
  answer: string | null;
  ruleId: string | null;
  source: AnswerSource;
  /** Layer 2 only: how sure the engine was, and why. */
  confidence?: Confidence;
  reason?: string;
  /** True when the decision came from the server-side cache rather than a call. */
  cached?: boolean;
}

export interface DraftResponse {
  answer: string;
  source: 'ai';
  notice: string;
}

/** One question sent to POST /api/ext/ai/decide. */
export interface DecideQuestionPayload {
  id: string;
  text: string;
  kind: 'choice' | 'select' | 'freetext';
  options: string[];
  maxLength?: number;
}

export interface DecideResponse {
  decisions: Array<{
    id: string;
    answer: string | null;
    confidence: Confidence;
    reason: string;
    source: 'cache' | 'ai';
  }>;
  usage: {
    cacheHits: number;
    cacheMisses: number;
    decideCalls: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    estimatedCostMicros: number;
  };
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
  /** Ask the service worker what this origin may do. The SW derives the host
   *  from sender.origin — the content script never supplies one. */
  | { type: 'siteGate' }
  | { type: 'getProfile' }
  | { type: 'testConnection'; baseUrl: string; token: string }
  | { type: 'learn'; question: string; answer: string }
  | { type: 'draft'; question: string }
  | {
      type: 'decide';
      jobTitle: string | null;
      jobUrl: string | null;
      jobDescription: string | null;
      questions: DecideQuestionPayload[];
    }
  | {
      type: 'logApplication';
      site: string;
      jobTitle: string | null;
      jobUrl: string | null;
      filledCount: number;
      reviewCount: number;
      usedRuleIds: string[];
      layer1Count: number;
      layer2Count: number;
      layer3Count: number;
      cacheHits: number;
      cacheMisses: number;
      decideCalls: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      estimatedCostMicros: number;
    };

export type BgResponse<T = unknown> =
  | { ok: true; data: T }
  /** `code` is a stable machine-readable reason, e.g. "ai_disabled". */
  | { ok: false; error: string; code?: string };

export interface Settings {
  baseUrl: string;
  token: string;
  aiDrafting: boolean;
}
