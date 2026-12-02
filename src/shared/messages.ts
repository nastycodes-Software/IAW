import type { InvocationContext, SessionEvent, SessionState, SessionSummary } from './session';
import type { PageToolRequest } from './tools';

export const SESSION_PORT = 'iaw.session';

/** Client (overlay / workspace) → background over a long-lived port. */
export type ClientMessage =
  | { type: 'subscribe'; sessionId: string }
  | { type: 'subscribeTab'; tabId?: number }
  | { type: 'start'; instruction: string; context?: InvocationContext; sessionId?: string; tabId?: number }
  | { type: 'control'; sessionId: string; action: 'pause' | 'resume' | 'cancel' | 'retry' }
  | { type: 'confirm'; sessionId: string; requestId: string; approved: boolean }
  | { type: 'newSession'; tabId?: number };

/** Background → client. */
export type ServerMessage =
  | { type: 'snapshot'; session: SessionState | null; tabId?: number }
  | { type: 'event'; sessionId: string; event: SessionEvent }
  | { type: 'sessions'; sessions: SessionSummary[] }
  | { type: 'error'; message: string };

/** One-off runtime messages. */
export type RuntimeRequest =
  | { type: 'iaw.ensureOverlay' }
  | { type: 'iaw.openWorkspace'; sessionId?: string }
  | { type: 'iaw.openOptions'; section?: string }
  | { type: 'iaw.listSessions' }
  | { type: 'iaw.getSession'; sessionId: string }
  | { type: 'iaw.deleteSession'; sessionId: string }
  | { type: 'iaw.clearHistory' }
  | { type: 'iaw.applyLocalEndpointRules' };

/** Background → content script. */
export type ContentRequest = PageToolRequest | { type: 'iaw.invoke'; source: 'command' | 'action' } | { type: 'iaw.ping' } | { type: 'iaw.agentState'; active: boolean };
