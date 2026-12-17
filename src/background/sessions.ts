import { resolveLocale, setLocale, t } from '../shared/i18n';
import { AgentRuntime } from '../agent/runtime';
import { apiFormatOf, createModelClient } from '../providers/registry';
import { OLLAMA_DEFAULT_CONTEXT } from '../providers/ollama';
import type { ContentRequest, ServerMessage } from '../shared/messages';
import { newId } from '../shared/ids';
import { createLogger } from '../shared/logger';
import {
  applySessionEvent,
  createSessionState,
  isActive,
  summarize,
  type ConfirmationAnswer,
  type InvocationContext,
  type SessionEvent,
  type SessionState,
  type SessionSummary,
} from '../shared/session';
import { loadSettings, updateSettings } from '../platform/settingsStore';
import { audit } from '../platform/audit';
import { approvalsCover } from '../agent/policy';
import { secrets } from '../platform/secrets';
import { history, type StoredSession } from '../platform/history';
import { dailyAllowance } from '../platform/usage';
import { TabToolHost, ensureContentScript, type TaskTabsState } from './tabTools';
import type { FileAttachment } from '../shared/tools';
import { acceptAttachments } from './attachments';

const log = createLogger('sessions');

interface LiveSession {
  state: SessionState;
  runtime: AgentRuntime | null;
  /** The tabs the task works in (created with the runtime). */
  tools?: TabToolHost;
  pendingConfirm: { id: string; resolve: (answer: ConfirmationAnswer) => void } | null;
  persistTimer?: ReturnType<typeof setTimeout>;
  /** Set when the task was deleted: pending writes must not bring it back. */
  discarded?: boolean;
  agentSnapshot?: StoredSession['agent'];
  /** Files the user attached to the task, by name. Kept in memory only, never in history. */
  files?: Map<string, FileAttachment>;
}


interface Subscriber {
  port: chrome.runtime.Port;
  sessionId?: string;
  tabId?: number;
  /** Overlay ports live inside the tab; workspace ports do not. */
  inTab: boolean;
}

/** chrome.storage.session key: survives service-worker restarts, cleared when the browser closes. */
const TAB_SESSIONS_KEY = 'iaw.tabSessions';
/** chrome.storage.session key: each task's tabs, so a retry after a worker restart keeps them. */
const TASK_TABS_KEY = 'iaw.taskTabs';

async function loadTaskTabs(sessionId: string): Promise<TaskTabsState | undefined> {
  const stored: Record<string, unknown> = await chrome.storage.session.get(TASK_TABS_KEY).catch(() => ({}));
  const all = stored[TASK_TABS_KEY] as Record<string, TaskTabsState> | undefined;
  return all?.[sessionId];
}

async function saveTaskTabs(sessionId: string, state: TaskTabsState) {
  const all = ((await chrome.storage.session.get(TASK_TABS_KEY))[TASK_TABS_KEY] as Record<string, TaskTabsState> | undefined) ?? {};
  if (state.tabs.length > 1) all[sessionId] = state;
  else delete all[sessionId];
  await chrome.storage.session.set({ [TASK_TABS_KEY]: all });
}

const titleFrom = (instruction: string) => {
  const t = instruction.replace(/\s+/g, ' ').trim();
  return t.length > 70 ? `${t.slice(0, 69)}…` : t || 'New task';
};

export class SessionManager {
  private sessions = new Map<string, LiveSession>();
  private tabSession = new Map<number, string>();
  private subscribers = new Set<Subscriber>();
  /** Tabs whose overlay should re-open after the agent navigates. */
  private overlayWanted = new Set<number>();
  private keepAlive: ReturnType<typeof setInterval> | undefined;
  /**
   * The tab → session map must survive service-worker restarts: MV3 workers are
   * stopped after ~30 s idle, and without it reconnecting clients got an empty
   * snapshot – the chat seemed to vanish.
   */
  private readonly ready: Promise<void>;

  constructor() {
    this.ready = this.loadTabSessions();
  }

  private async loadTabSessions() {
    try {
      const stored = (await chrome.storage.session.get(TAB_SESSIONS_KEY))[TAB_SESSIONS_KEY] as Record<string, string> | undefined;
      for (const [tab, sid] of Object.entries(stored ?? {})) {
        // Entries set before loading finished are newer.
        if (!this.tabSession.has(Number(tab))) this.tabSession.set(Number(tab), sid);
      }
    } catch (err) {
      log.warn('could not load tab sessions', err);
    }
  }

  private setTabSession(tabId: number, sessionId: string | undefined) {
    if (sessionId === undefined) {
      if (!this.tabSession.delete(tabId)) return;
    } else {
      if (this.tabSession.get(tabId) === sessionId) return;
      this.tabSession.set(tabId, sessionId);
    }
    const data = Object.fromEntries([...this.tabSession].map(([t, sid]) => [String(t), sid]));
    void chrome.storage.session.set({ [TAB_SESSIONS_KEY]: data }).catch((err: unknown) => log.warn('could not save tab sessions', err));
  }

  /** Session shown in a tab, restored from history after a service-worker restart. */
  private async sessionForTab(tabId: number | undefined): Promise<LiveSession | undefined> {
    await this.ready;
    const sid = tabId !== undefined ? this.tabSession.get(tabId) : undefined;
    if (!sid) return undefined;
    return this.sessions.get(sid) ?? (await this.restore(sid));
  }

  // ---------- subscriptions ----------

  addPort(port: chrome.runtime.Port) {
    // Content scripts report the web page URL; extension pages opened in a tab (workspace fallback) do not count as in-page.
    const inTab = !!port.sender?.tab && !port.sender.url?.startsWith(chrome.runtime.getURL(''));
    const sub: Subscriber = { port, inTab, tabId: inTab ? port.sender?.tab?.id : undefined };
    this.subscribers.add(sub);
    port.onDisconnect.addListener(() => {
      this.subscribers.delete(sub);
      // Overlay went away while the agent is working in that tab (likely a navigation).
      if (sub.inTab && sub.tabId !== undefined) {
        const sid = this.tabSession.get(sub.tabId);
        const s = sid ? this.sessions.get(sid) : undefined;
        if (s && isActive(s.state.status)) this.overlayWanted.add(sub.tabId);
      }
    });
    return sub;
  }

  async subscribeTab(sub: Subscriber, tabId: number | undefined) {
    // In-page clients may only ever see their own tab.
    const tid = sub.inTab ? sub.port.sender?.tab?.id : (tabId ?? sub.tabId);
    sub.tabId = tid;
    sub.sessionId = undefined;
    if (sub.inTab && tid !== undefined) this.overlayWanted.delete(tid);
    const s = await this.sessionForTab(tid);
    // The client may have switched to something else meanwhile.
    if (sub.sessionId !== undefined || sub.tabId !== tid) return;
    this.send(sub.port, { type: 'snapshot', session: s?.state ?? null, tabId: tid });
  }

  async subscribeSession(sub: Subscriber, sessionId: string) {
    sub.sessionId = sessionId;
    const live = this.sessions.get(sessionId) ?? (await this.restore(sessionId));
    this.send(sub.port, { type: 'snapshot', session: live?.state ?? null });
  }

  newSession(sub: Subscriber, tabId?: number) {
    const tid = tabId ?? sub.tabId;
    if (tid !== undefined) this.setTabSession(tid, undefined);
    sub.sessionId = undefined;
    this.send(sub.port, { type: 'snapshot', session: null, tabId: tid });
  }

  private send(port: chrome.runtime.Port, msg: ServerMessage) {
    try {
      port.postMessage(msg);
    } catch {
      /* port closed */
    }
  }

  private broadcast(s: LiveSession, msg: ServerMessage) {
    for (const sub of this.subscribers) {
      if (sub.sessionId === s.state.id || (!sub.sessionId && sub.tabId !== undefined && sub.tabId === s.state.tabId && this.tabSession.get(sub.tabId) === s.state.id)) {
        this.send(sub.port, msg);
      }
    }
  }

  private hasViewer(s: LiveSession): boolean {
    for (const sub of this.subscribers) if (sub.sessionId === s.state.id || (sub.tabId === s.state.tabId && !sub.sessionId)) return true;
    return false;
  }

  /** In-page clients may only control sessions running in their own tab. */
  canAccess(sub: Subscriber, sessionId: string): boolean {
    if (!sub.inTab) return true;
    return this.sessions.get(sessionId)?.state.tabId === sub.port.sender?.tab?.id;
  }

  // ---------- lifecycle ----------

  async start(sub: Subscriber, instruction: string, context: InvocationContext | undefined, tabId: number | undefined, sessionId?: string, files?: unknown) {
    const tid = sub.inTab ? sub.port.sender?.tab?.id : (tabId ?? sub.tabId);
    if (sub.inTab && sessionId && this.sessions.get(sessionId)?.state.tabId !== tid) sessionId = undefined;
    if (!instruction.trim()) return;
    await this.ready;
    let live = sessionId ? (this.sessions.get(sessionId) ?? (await this.restore(sessionId))) : undefined;
    if (live?.runtime?.isBusy) {
      this.send(sub.port, { type: 'error', message: t('This task is still running. Wait, pause or cancel it first.') });
      return;
    }
    if (tid === undefined && !live?.state.tabId) {
      this.send(sub.port, { type: 'error', message: t('No browser tab to work in.') });
      return;
    }
    const workTab = live?.state.tabId ?? tid!;
    const taskFiles = live?.files ?? new Map<string, FileAttachment>();
    const attached = acceptAttachments(taskFiles, files);
    if (attached.error) {
      this.send(sub.port, { type: 'error', message: attached.error });
      return;
    }

    if (!live) {
      const state = createSessionState({ id: newId('s_'), title: titleFrom(instruction), tabId: workTab, url: context?.url ?? '', createdAt: Date.now(), providerName: '', model: '' });
      live = { state, runtime: null, pendingConfirm: null };
      this.sessions.set(state.id, live);
    } else if (live.state.tabId !== workTab) {
      // Follow-up from another tab: continue the conversation there.
      this.applyEvent(live, { type: 'meta', patch: { tabId: workTab } });
    }
    live.files = taskFiles;
    if (attached.added.length) context = { ...(context ?? { url: '', title: '' }), files: attached.added.map(({ name, type, size }) => ({ name, type, size })) };
    this.setTabSession(workTab, live.state.id);
    if (!sub.sessionId) sub.tabId = workTab;
    this.broadcast(live, { type: 'snapshot', session: live.state });
    if (sub.inTab && sub.tabId === workTab) this.overlayWanted.delete(workTab);

    try {
      live.runtime ??= await this.createRuntime(live);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.applyEvent(live, { type: 'item', item: { id: newId('n_'), kind: 'user', at: Date.now(), text: instruction, context } });
      this.applyEvent(live, { type: 'item', item: { id: newId('n_'), kind: 'notice', at: Date.now(), level: 'error', text: message } });
      this.applyEvent(live, { type: 'status', status: 'failed', error: message });
      return;
    }
    const tab = await chrome.tabs.get(workTab).catch(() => null);
    this.applyEvent(live, { type: 'meta', patch: { url: tab?.url ?? context?.url ?? live.state.url } });
    void live.runtime.run(instruction, context).catch((err: unknown) => log.error('run failed', err));
  }

  control(sessionId: string, action: 'pause' | 'resume' | 'cancel' | 'retry') {
    const live = this.sessions.get(sessionId);
    if (!live) return;
    const rt = live.runtime;
    switch (action) {
      case 'pause':
        rt?.pause();
        break;
      case 'resume':
        rt?.resume();
        break;
      case 'cancel':
        if (live.pendingConfirm) {
          live.pendingConfirm.resolve({ approved: false });
          live.pendingConfirm = null;
        }
        rt?.cancel();
        break;
      case 'retry':
        void (async () => {
          try {
            live.runtime ??= await this.createRuntime(live);
            if (!live.runtime.isBusy) await live.runtime.retry();
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.applyEvent(live, { type: 'item', item: { id: newId('n_'), kind: 'notice', at: Date.now(), level: 'error', text: message } });
            this.applyEvent(live, { type: 'status', status: 'failed', error: message });
          }
        })();
        break;
    }
  }

  confirm(sessionId: string, requestId: string, approved: boolean, remember = false) {
    const live = this.sessions.get(sessionId);
    if (live?.pendingConfirm?.id === requestId) {
      live.pendingConfirm.resolve({ approved, remember });
      live.pendingConfirm = null;
    }
  }

  onTabRemoved(tabId: number) {
    const sid = this.tabSession.get(tabId);
    this.setTabSession(tabId, undefined);
    this.overlayWanted.delete(tabId);
    const live = sid ? this.sessions.get(sid) : undefined;
    // Closing a tab the task opened only removes it from the task.
    if (live && live.state.tabId !== tabId) return live.tools?.forgetTab(tabId);
    if (sid) this.control(sid, 'cancel');
  }

  /** Called when a tab finished loading: restores the overlay and the activity indicator for running tasks. */
  async onTabLoaded(tabId: number) {
    const sid = this.tabSession.get(tabId);
    const live = sid ? this.sessions.get(sid) : undefined;
    if (!live || !isActive(live.state.status)) return;
    try {
      await ensureContentScript(tabId);
      await this.notifyTab(tabId, { type: 'iaw.agentState', active: true });
      if (this.overlayWanted.has(tabId)) {
        this.overlayWanted.delete(tabId);
        await this.notifyTab(tabId, { type: 'iaw.invoke', source: 'action' });
      }
    } catch {
      /* protected page */
    }
  }

  async listSessions(): Promise<SessionSummary[]> {
    const stored = await history.list().catch(() => [] as SessionSummary[]);
    const live = [...this.sessions.values()].map((s) => summarize(s.state));
    const byId = new Map(stored.map((s) => [s.id, s]));
    for (const s of live) byId.set(s.id, s);
    return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async deleteSession(id: string) {
    const live = this.sessions.get(id);
    if (live) {
      this.control(id, 'cancel');
      this.discard(live);
      this.sessions.delete(id);
      for (const [tab, sid] of [...this.tabSession]) if (sid === id) this.setTabSession(tab, undefined);
    }
    await history.remove(id);
  }

  async clearHistory() {
    for (const [id, s] of this.sessions) {
      if (isActive(s.state.status)) continue;
      this.discard(s);
      this.sessions.delete(id);
    }
    await history.clear();
  }

  private discard(live: LiveSession) {
    live.discarded = true;
    clearTimeout(live.persistTimer);
  }

  // ---------- internals ----------

  private async notifyTab(tabId: number, msg: ContentRequest) {
    await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => undefined);
  }

  private async restore(sessionId: string): Promise<LiveSession | undefined> {
    const stored = await history.get(sessionId).catch(() => undefined);
    if (!stored) return undefined;
    const state = isActive(stored.state.status) ? { ...stored.state, status: 'failed' as const, error: 'Interrupted (the browser or extension restarted).', pendingConfirmation: null } : stored.state;
    const live: LiveSession = { state, runtime: null, pendingConfirm: null, agentSnapshot: stored.agent };
    this.sessions.set(sessionId, live);
    return live;
  }

  private async createRuntime(live: LiveSession): Promise<AgentRuntime> {
    const settings = await loadSettings();
    setLocale(resolveLocale(settings.appearance.language));
    const provider = settings.providers.find((p) => p.id === settings.activeProviderId);
    if (!provider) throw new Error(t('No AI provider is configured. Open IAW settings → AI providers to add one.'));
    if (!provider.defaultModel) throw new Error(t('No model selected for {provider}. Choose a model in IAW settings → AI providers.', { provider: provider.name }));
    const apiKey = await secrets.get(provider.id);
    const client = createModelClient(provider, { apiKey });
    const tabId = live.state.tabId;
    if (tabId === null) throw new Error(t('This task is not attached to a tab.'));
    this.applyEvent(live, { type: 'meta', patch: { providerName: provider.name, model: provider.defaultModel } });
    const sessionId = live.state.id;
    let known = new Set<number>([tabId]);
    live.tools = new TabToolHost(tabId, {
      title: live.state.title,
      restore: await loadTaskTabs(sessionId),
      attachment: (name) => live.files?.get(name),
      onTabsChanged: (state) => {
        // The side panel of every task tab shows this task.
        const ids = new Set(state.tabs.map((t) => t.id));
        for (const id of ids) {
          if (known.has(id)) continue;
          this.setTabSession(id, sessionId);
          if (isActive(live.state.status)) void this.notifyTab(id, { type: 'iaw.agentState', active: true });
        }
        for (const id of known) if (!ids.has(id) && this.tabSession.get(id) === sessionId) this.setTabSession(id, undefined);
        known = ids;
        void saveTaskTabs(sessionId, state).catch((err: unknown) => log.warn('could not save task tabs', err));
      },
    });
    for (const id of live.tools.tabIds) known.add(id);
    return new AgentRuntime(
      {
        client,
        tools: live.tools,
        allowance: dailyAllowance(provider.id, provider.name, provider.params.dailyTokenBudget),
        approvals: {
          covers: async (host, keys) => approvalsCover((await loadSettings()).agent.siteApprovals, host, keys),
          remember: async (host, keys) => {
            await updateSettings((s) => {
              for (const key of keys) if (!s.agent.siteApprovals.some((r) => r.host === host && r.key === key)) s.agent.siteApprovals.push({ host, key, createdAt: Date.now() });
            });
          },
        },
        audit: (e) => void audit.add({ ...e, at: Date.now(), sessionId, sessionTitle: live.state.title }).catch((err: unknown) => log.warn('audit failed', err)),
        config: {
          model: provider.defaultModel,
          temperature: provider.params.temperature,
          maxTokens: provider.params.maxTokens,
          contextWindow: provider.params.contextWindow ?? (apiFormatOf(provider) === 'ollama' ? OLLAMA_DEFAULT_CONTEXT : undefined),
          maxSteps: settings.agent.maxSteps,
          maxDurationMs: settings.agent.maxDurationSec * 1000,
          policy: { autonomy: settings.agent.autonomy, confirm: settings.agent.confirm },
          customInstructions: settings.agent.customInstructions,
          allowScreenshots: settings.agent.allowScreenshots,
          // Anthropic needs explicit breakpoints; OpenAI caches automatically but benefits from a stable prefix and key.
          promptCaching: apiFormatOf(provider) === 'anthropic' || provider.kind === 'openai',
          taskTokenBudget: provider.params.taskTokenBudget,
        },
        emit: (e) => this.applyEvent(live, e),
        confirm: (request, signal) =>
          new Promise<ConfirmationAnswer>((resolve) => {
            live.pendingConfirm = { id: request.id, resolve };
            signal.addEventListener('abort', () => resolve({ approved: false }), { once: true });
            // Make sure the user sees the request even if no IAW UI is open.
            if (!this.hasViewer(live) && live.state.tabId !== null) void this.notifyTab(live.state.tabId, { type: 'iaw.invoke', source: 'action' });
          }),
      },
      live.agentSnapshot,
    );
  }

  private applyEvent(live: LiveSession, event: SessionEvent) {
    live.state = applySessionEvent(live.state, event);
    this.broadcast(live, { type: 'event', sessionId: live.state.id, event });
    if (event.type === 'status') this.onStatus(live);
    this.schedulePersist(live, event.type === 'status' && !isActive(event.status));
  }

  private onStatus(live: LiveSession) {
    const active = isActive(live.state.status);
    const tabs = live.tools?.tabIds ?? (live.state.tabId !== null ? [live.state.tabId] : []);
    for (const id of tabs) {
      void this.notifyTab(id, { type: 'iaw.agentState', active });
      // Every frame: the dialog guard may be armed in subframes too.
      if (!active) void chrome.tabs.sendMessage(id, { type: 'iaw.dialogsOff' } satisfies ContentRequest).catch(() => undefined);
    }
    if (!active && live.state.tabId !== null) this.overlayWanted.delete(live.state.tabId);
    this.updateKeepAlive();
  }

  /** MV3 service workers sleep after ~30 s idle; extension API calls keep them alive while tasks run. */
  private updateKeepAlive() {
    const anyActive = [...this.sessions.values()].some((s) => isActive(s.state.status));
    if (anyActive && !this.keepAlive) this.keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
    if (!anyActive && this.keepAlive) {
      clearInterval(this.keepAlive);
      this.keepAlive = undefined;
    }
  }

  private schedulePersist(live: LiveSession, immediate: boolean) {
    clearTimeout(live.persistTimer);
    if (live.discarded) return;
    const run = async () => {
      const settings = await loadSettings();
      if (!settings.history.enabled || live.discarded) return;
      const agent = live.runtime?.snapshot() ?? live.agentSnapshot;
      await history.put({ id: live.state.id, updatedAt: live.state.updatedAt, state: { ...live.state, pendingConfirmation: null }, agent });
      if (immediate) await history.prune(settings.history.retentionDays, settings.history.maxSessions);
    };
    live.persistTimer = setTimeout(() => void run().catch((err: unknown) => log.warn('persist failed', err)), immediate ? 0 : 1000);
  }
}
