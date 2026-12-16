import type { InvocationContext, SessionEvent, SessionState, SessionSummary } from './session';
import type { PageToolRequest, RepostFrameTokensRequest } from './tools';

export const SESSION_PORT = 'iaw.session';

/** Client (overlay / workspace) → background over a long-lived port. */
export type ClientMessage =
  | { type: 'subscribe'; sessionId: string }
  | { type: 'subscribeTab'; tabId?: number }
  | { type: 'start'; instruction: string; context?: InvocationContext; sessionId?: string; tabId?: number }
  | { type: 'control'; sessionId: string; action: 'pause' | 'resume' | 'cancel' | 'retry' }
  | { type: 'confirm'; sessionId: string; requestId: string; approved: boolean }
  | { type: 'newSession'; tabId?: number }
  /** Heartbeat while a view is open, so the service worker is not stopped under it. */
  | { type: 'ping' };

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
  | { type: 'iaw.applyLocalEndpointRules' }
  /** Invocation hotkey pressed inside a subframe: open IAW in the top frame. */
  | { type: 'iaw.invokeTop' }
  /** A subframe reports the token its parent gave it (sender.frameId identifies the frame). */
  | { type: 'iaw.frameToken'; token: string };

/** Background → content script. */
export type ContentRequest = PageToolRequest | RepostFrameTokensRequest | { type: 'iaw.invoke'; source: 'command' | 'action' } | { type: 'iaw.ping' } | { type: 'iaw.agentState'; active: boolean };
