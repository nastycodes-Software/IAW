import { resolveLocale, setLocale } from '../shared/i18n';
import { SESSION_PORT, type ClientMessage, type ContentRequest, type RuntimeRequest } from '../shared/messages';
import { createLogger, setLogLevel } from '../shared/logger';
import { loadSettings, onSettingsChanged } from '../platform/settingsStore';
import { history } from '../platform/history';
import { audit } from '../platform/audit';
import type { Settings } from '../shared/settings';
import { localEndpointHosts } from '../shared/localEndpoints';
import { PROVIDER_PRESETS } from '../providers/registry';
import { SessionManager } from './sessions';
import { ensureContentScript, forgetFrameTokens, isScriptableUrl, recordFrameToken, trustedInput } from './tabTools';

const log = createLogger('bg');
const sessions = new SessionManager();

// ---------- side panel & action ----------
void chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);

async function openWorkspace(tab: chrome.tabs.Tab | undefined, sessionId?: string) {
  try {
    if (tab?.windowId !== undefined && chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      return;
    }
  } catch (err) {
    log.debug('sidePanel.open failed, falling back to a tab', err);
  }
  const url = new URL(chrome.runtime.getURL('workspace/index.html'));
  if (tab?.id !== undefined) url.searchParams.set('tab', String(tab.id));
  if (sessionId) url.searchParams.set('session', sessionId);
  await chrome.tabs.create({ url: url.toString() });
}

// ---------- local endpoints (Ollama / LM Studio) ----------
/**
 * Local model servers often reject requests carrying a chrome-extension://
 * Origin header (CORS allow-lists). For endpoints on this machine or in the
 * local network we strip the Origin header for requests initiated by IAW only.
 */
async function applyLocalEndpointRules(settings: Settings) {
  if (!chrome.declarativeNetRequest) return;
  const hosts = localEndpointHosts(settings.providers, (kind) => PROVIDER_PRESETS[kind].defaultBaseUrl);
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const rules: chrome.declarativeNetRequest.Rule[] = hosts.length
    ? [
        {
          id: 1,
          priority: 1,
          action: {
            type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
            requestHeaders: [{ header: 'origin', operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation }],
          },
          condition: {
            requestDomains: hosts,
            initiatorDomains: [chrome.runtime.id],
            resourceTypes: ['xmlhttprequest' as chrome.declarativeNetRequest.ResourceType, 'other' as chrome.declarativeNetRequest.ResourceType],
          },
        },
      ]
    : [];
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: existing.map((r) => r.id), addRules: rules });
}

async function init() {
  const settings = await loadSettings();
  setLocale(resolveLocale(settings.appearance.language));
  setLogLevel(settings.logging.level);
  await applyLocalEndpointRules(settings).catch((err: unknown) => log.warn('dnr rules failed', err));
  await history.prune(settings.history.retentionDays, settings.history.maxSessions).catch(() => 0);
  await audit.prune(settings.history.retentionDays).catch(() => 0);
}
void init();
onSettingsChanged((s) => {
  setLocale(resolveLocale(s.appearance.language));
  setLogLevel(s.logging.level);
  if (!s.agent.trustedInput) void trustedInput.release();
  void applyLocalEndpointRules(s).catch((err: unknown) => log.warn('dnr rules failed', err));
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') void chrome.runtime.openOptionsPage();
});

// ---------- commands ----------
chrome.commands.onCommand.addListener((command, tab) => {
  void (async () => {
    const active = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (command === 'open-workspace') return openWorkspace(active);
    if (command === 'invoke' && active?.id !== undefined) {
      if (!isScriptableUrl(active.url)) return openWorkspace(active);
      await ensureContentScript(active.id);
      const msg: ContentRequest = { type: 'iaw.invoke', source: 'command' };
      await chrome.tabs.sendMessage(active.id, msg, { frameId: 0 });
    }
  })().catch((err: unknown) => log.warn('command failed', err));
});

// ---------- tabs ----------
chrome.tabs.onRemoved.addListener((tabId) => {
  forgetFrameTokens(tabId);
  void trustedInput.release(tabId);
  sessions.onTabRemoved(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete') void sessions.onTabLoaded(tabId);
});

// ---------- one-off messages ----------
/**
 * An extension page of its own: the side panel, a popup, or settings and the
 * workspace opened as a tab (top frame). Not the overlay frame inside web pages.
 */
const isExtensionPage = (sender: chrome.runtime.MessageSender) => !!sender.url?.startsWith(chrome.runtime.getURL('')) && (!sender.tab || sender.frameId === 0);

chrome.runtime.onMessage.addListener((msg: RuntimeRequest, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const reply = (p: Promise<unknown>) => {
    p.then(sendResponse, (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  };
  switch (msg.type) {
    case 'iaw.ensureOverlay': {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return false;
      return reply(chrome.scripting.executeScript({ target: { tabId, frameIds: [sender.frameId ?? 0] }, files: ['overlay.js'] }).then(() => ({ ok: true })));
    }
    case 'iaw.openWorkspace':
      return reply(openWorkspace(sender.tab, msg.sessionId).then(() => ({ ok: true })));
    case 'iaw.openOptions':
      return reply(chrome.runtime.openOptionsPage().then(() => ({ ok: true })));
    case 'iaw.listSessions':
      return reply(sessions.listSessions());
    case 'iaw.getSession':
      return reply(history.get(msg.sessionId).then((s) => s?.state ?? null));
    case 'iaw.deleteSession':
      if (!isExtensionPage(sender)) return false;
      return reply(sessions.deleteSession(msg.sessionId).then(() => ({ ok: true })));
    case 'iaw.clearHistory':
      if (!isExtensionPage(sender)) return false;
      return reply(sessions.clearHistory().then(() => ({ ok: true })));
    case 'iaw.frameToken':
      if (sender.tab?.id !== undefined && sender.frameId) recordFrameToken(sender.tab.id, sender.frameId, msg.token);
      return false;
    case 'iaw.trustedInput': {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return false;
      return reply(trustedInput.perform(tabId, sender.frameId ?? 0, msg.action).then(() => ({ ok: true })));
    }
    case 'iaw.invokeTop': {
      const tabId = sender.tab?.id;
      if (tabId === undefined || !sender.frameId) return false;
      const invoke: ContentRequest = { type: 'iaw.invoke', source: 'command' };
      return reply(chrome.tabs.sendMessage(tabId, invoke, { frameId: 0 }).then(() => ({ ok: true })));
    }
    case 'iaw.applyLocalEndpointRules':
      return reply(loadSettings().then(applyLocalEndpointRules).then(() => ({ ok: true })));
    default:
      return false;
  }
});

// ---------- session ports ----------
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== SESSION_PORT || port.sender?.id !== chrome.runtime.id) return;
  const sub = sessions.addPort(port);
  port.onMessage.addListener((msg: ClientMessage) => {
    switch (msg.type) {
      case 'subscribe':
        if (sub.inTab) break;
        void sessions.subscribeSession(sub, msg.sessionId);
        break;
      case 'subscribeTab':
        void sessions.subscribeTab(sub, msg.tabId);
        break;
      case 'start':
        void sessions.start(sub, msg.instruction, msg.context, msg.tabId, msg.sessionId, msg.files);
        break;
      case 'control':
        if (sessions.canAccess(sub, msg.sessionId)) sessions.control(msg.sessionId, msg.action);
        break;
      case 'confirm':
        if (sessions.canAccess(sub, msg.sessionId)) sessions.confirm(msg.sessionId, msg.requestId, msg.approved, msg.remember === true);
        break;
      case 'newSession':
        sessions.newSession(sub, msg.tabId);
        break;
      case 'ping':
        // Heartbeat from an open IAW view: receiving it keeps the service worker awake.
        break;
    }
  });
});
