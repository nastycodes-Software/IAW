import type { ApprovalKey, RiskCategory } from './settings';

export type SessionStatus = 'idle' | 'running' | 'paused' | 'awaiting_confirmation' | 'completed' | 'failed' | 'cancelled';

export const ACTIVE_STATUSES: SessionStatus[] = ['running', 'paused', 'awaiting_confirmation'];
export const isActive = (s: SessionStatus) => ACTIVE_STATUSES.includes(s);

export type RiskLevel = 'none' | 'low' | 'medium' | 'high' | 'critical';

export interface RiskAssessment {
  level: RiskLevel;
  categories: RiskCategory[];
  reasons: string[];
}

export type ToolStatus = 'proposed' | 'awaiting_confirmation' | 'executing' | 'succeeded' | 'failed' | 'denied';

export interface PlanStep {
  text: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';
}

/** What the user pointed at when invoking IAW. */
export interface InvocationContext {
  url: string;
  title: string;
  selection?: string;
  /** Element ref (resolvable by the page tools) and a human description. */
  target?: { ref: string; description: string };
  /** Files the user attached with this message (the content stays in the background). */
  files?: AttachedFile[];
}

export interface AttachedFile {
  name: string;
  type: string;
  size: number;
}

export type TimelineItem =
  | { id: string; kind: 'user'; at: number; text: string; context?: InvocationContext }
  | { id: string; kind: 'assistant'; at: number; text: string; streaming: boolean }
  | {
      id: string;
      kind: 'tool';
      at: number;
      callId: string;
      name: string;
      title: string;
      args: Record<string, unknown>;
      status: ToolStatus;
      risk?: RiskAssessment;
      /** Set when a remembered approval for this site let the action run without asking. */
      approvedByRule?: string;
      /** Short, human readable outcome. */
      summary?: string;
      /** Full (truncated) tool output shown on expand. */
      detail?: string;
      durationMs?: number;
    }
  | { id: string; kind: 'notice'; at: number; level: 'info' | 'warn' | 'error'; text: string };

export interface ConfirmationRequest {
  id: string;
  itemId: string;
  toolName: string;
  title: string;
  /** Page-derived description of the target (untrusted, display only). */
  target?: string;
  risk: RiskAssessment;
  args: Record<string, unknown>;
  /** Set when the user may answer "always allow on this site". */
  rememberable?: { host: string; keys: ApprovalKey[] };
}

/** The user's answer to a confirmation request. */
export interface ConfirmationAnswer {
  approved: boolean;
  /** Remember the approval for the request's site and categories. */
  remember?: boolean;
}

export interface SessionSummary {
  id: string;
  title: string;
  tabId: number | null;
  url: string;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  providerName: string;
  model: string;
}

export interface SessionState extends SessionSummary {
  timeline: TimelineItem[];
  plan: PlanStep[];
  pendingConfirmation: ConfirmationRequest | null;
  error?: string;
  steps: number;
  /** cachedTokens: input tokens served from the provider's prompt cache (absent in older sessions). */
  usage: { inputTokens: number; outputTokens: number; cachedTokens?: number };
}

export type SessionEvent =
  | { type: 'item'; item: TimelineItem }
  | { type: 'delta'; itemId: string; text: string }
  | { type: 'status'; status: SessionStatus; error?: string }
  | { type: 'plan'; plan: PlanStep[] }
  | { type: 'confirmation'; request: ConfirmationRequest | null }
  | { type: 'step'; steps: number }
  | { type: 'usage'; inputTokens: number; outputTokens: number; cachedTokens?: number }
  | { type: 'meta'; patch: Partial<Pick<SessionSummary, 'title' | 'url' | 'tabId' | 'providerName' | 'model'>> };

export function createSessionState(init: Omit<SessionSummary, 'status' | 'updatedAt'>): SessionState {
  return { ...init, status: 'idle', updatedAt: init.createdAt, timeline: [], plan: [], pendingConfirmation: null, steps: 0, usage: { inputTokens: 0, outputTokens: 0 } };
}

/** Pure reducer shared by the background (canonical state) and every UI client. */
export function applySessionEvent(s: SessionState, e: SessionEvent, now = Date.now()): SessionState {
  switch (e.type) {
    case 'item': {
      const idx = s.timeline.findIndex((i) => i.id === e.item.id);
      const timeline = idx >= 0 ? s.timeline.map((i, n) => (n === idx ? e.item : i)) : [...s.timeline, e.item];
      return { ...s, timeline, updatedAt: now };
    }
    case 'delta': {
      const timeline = s.timeline.map((i) => (i.id === e.itemId && i.kind === 'assistant' ? { ...i, text: i.text + e.text } : i));
      return { ...s, timeline, updatedAt: now };
    }
    case 'status':
      return { ...s, status: e.status, error: e.status === 'failed' ? e.error : undefined, updatedAt: now };
    case 'plan':
      return { ...s, plan: e.plan, updatedAt: now };
    case 'confirmation':
      return { ...s, pendingConfirmation: e.request, updatedAt: now };
    case 'step':
      return { ...s, steps: e.steps };
    case 'usage':
      return {
        ...s,
        usage: { inputTokens: s.usage.inputTokens + e.inputTokens, outputTokens: s.usage.outputTokens + e.outputTokens, cachedTokens: (s.usage.cachedTokens ?? 0) + (e.cachedTokens ?? 0) },
      };
    case 'meta':
      return { ...s, ...e.patch, updatedAt: now };
  }
}

export function summarize(s: SessionState): SessionSummary {
  const { id, title, tabId, url, status, createdAt, updatedAt, providerName, model } = s;
  return { id, title, tabId, url, status, createdAt, updatedAt, providerName, model };
}
