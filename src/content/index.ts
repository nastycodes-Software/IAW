import type { ContentRequest, RuntimeRequest } from '../shared/messages';
import { DEFAULT_SETTINGS, hotkeyMatches, isSiteDisabled, type Settings } from '../shared/settings';
import { loadSettings, onSettingsChanged } from '../platform/settingsStore';
import type { ContentBridge, OpenRequest, TargetInfo } from './bridge';
import { RefRegistry } from './dom/refs';
import { describeElement, isOwnUi } from './dom/semantics';
import { meaningfulTargetAt, selectionInfo } from './dom/text';
import { ACCENTS, AgentIndicator } from './indicator';
import { handleToolRequest } from './tools';

/**
 * Content bootstrap – injected into every http(s) page. Deliberately small:
 * no UI framework. It listens for the invocation shortcut, hosts the page
 * tools and loads the overlay bundle on first use.
 */
(() => {
  if (globalThis.__iawContentLoaded) return;
  globalThis.__iawContentLoaded = true;

  let settings: Settings = DEFAULT_SETTINGS;
  const listeners = new Set<(s: Settings) => void>();
  const refs = new RefRegistry();
  const indicator = new AgentIndicator();
  const pointer = { x: innerWidth / 2, y: innerHeight / 3 };
  const reducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');

  const applySettings = (s: Settings) => {
    settings = s;
    indicator.enabled = s.cursor.showAgentCursor;
    indicator.accent = ACCENTS[s.appearance.accent] ?? ACCENTS.indigo!;
    indicator.reducedMotion = s.appearance.reducedMotion === 'on' || (s.appearance.reducedMotion === 'system' && reducedMotionQuery.matches);
    for (const l of listeners) l(s);
  };
  void loadSettings().then(applySettings).catch(() => undefined);
  onSettingsChanged(applySettings);

  const targetAt = (x: number, y: number): TargetInfo | null => {
    const el = meaningfulTargetAt(x, y);
    if (!el) return null;
    return { el, ref: refs.refFor(el), description: describeElement(el) };
  };

  const bridge: ContentBridge = {
    settings: () => settings,
    onSettings: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    targetAt,
    describe: describeElement,
  };
  globalThis.__iawBridge = bridge;

  addEventListener(
    'pointermove',
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    },
    { passive: true, capture: true },
  );

  const disabledHere = () => isSiteDisabled(settings, location.hostname);

  async function ensureOverlay(): Promise<boolean> {
    if (globalThis.__iawOverlay) return true;
    const req: RuntimeRequest = { type: 'iaw.ensureOverlay' };
    const res = (await chrome.runtime.sendMessage(req).catch(() => null)) as { ok?: boolean } | null;
    return !!res?.ok && !!globalThis.__iawOverlay;
  }

  async function invoke(source: OpenRequest['source']) {
    if (disabledHere()) return;
    if (globalThis.__iawOverlay?.isOpen()) {
      globalThis.__iawOverlay.close();
      return;
    }
    const sel = settings.privacy.includeSelection ? selectionInfo() : null;
    const target = settings.privacy.includeTargetElement && source !== 'action' ? targetAt(pointer.x, pointer.y) : null;
    if (!(await ensureOverlay())) {
      console.warn('[IAW] Could not load the overlay on this page.');
      return;
    }
    const anchor = settings.cursor.anchor === 'center' || source === 'action' ? { x: innerWidth / 2, y: innerHeight / 3 } : pointer;
    globalThis.__iawOverlay!.open({ x: anchor.x, y: anchor.y, target: target ?? undefined, selection: sel?.text, source });
  }

  addEventListener(
    'keydown',
    (e) => {
      if (!settings.shortcuts.enabled || e.repeat || !hotkeyMatches(settings.shortcuts.invoke, e)) return;
      if (e.target instanceof Element && isOwnUi(e.target) && !globalThis.__iawOverlay?.isOpen()) return;
      if (disabledHere()) return;
      e.preventDefault();
      e.stopPropagation();
      void invoke('hotkey');
    },
    { capture: true },
  );

  chrome.runtime.onMessage.addListener((msg: ContentRequest, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    switch (msg.type) {
      case 'iaw.ping':
        sendResponse({ ok: true, url: location.href });
        return false;
      case 'iaw.invoke':
        void invoke(msg.source);
        sendResponse({ ok: true });
        return false;
      case 'iaw.agentState':
        indicator.setActive(msg.active);
        sendResponse({ ok: true });
        return false;
      case 'iaw.tool':
        void handleToolRequest({ refs, indicator, redactValues: () => settings.privacy.redactFormValues }, msg.name, msg.args ?? {}, msg.preflight === true).then(sendResponse);
        return true;
      default:
        return false;
    }
  });
})();
