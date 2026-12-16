import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings';
import { SESSION_PORT, type ClientMessage, type ServerMessage } from '../shared/messages';
import { applySessionEvent, type SessionState } from '../shared/session';
import { loadSettings, onSettingsChanged } from '../platform/settingsStore';

/** Live settings from chrome.storage.local. */
export function useSettings(): Settings {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => {
    void loadSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);
  return settings;
}

function mediaStore(query: string) {
  const mq = typeof matchMedia === 'function' ? matchMedia(query) : null;
  return {
    subscribe: (cb: () => void) => {
      mq?.addEventListener('change', cb);
      return () => mq?.removeEventListener('change', cb);
    },
    get: () => !!mq?.matches,
  };
}
const darkStore = mediaStore('(prefers-color-scheme: dark)');
const motionStore = mediaStore('(prefers-reduced-motion: reduce)');

export interface ThemeAttrs {
  'data-theme': 'light' | 'dark';
  'data-accent': string;
  'data-reduced-motion': 'true' | 'false';
}

/** Resolves theme/accent/motion preferences into attributes for the `.iaw-root` element. */
export function useThemeAttrs(settings: Settings): ThemeAttrs {
  const systemDark = useSyncExternalStore(darkStore.subscribe, darkStore.get);
  const systemReduced = useSyncExternalStore(motionStore.subscribe, motionStore.get);
  const a = settings.appearance;
  const dark = a.theme === 'dark' || (a.theme === 'system' && systemDark);
  const reduced = a.reducedMotion === 'on' || (a.reducedMotion === 'system' && systemReduced);
  return { 'data-theme': dark ? 'dark' : 'light', 'data-accent': a.accent, 'data-reduced-motion': reduced ? 'true' : 'false' };
}

export interface SessionClient {
  session: SessionState | null;
  connected: boolean;
  error: string | null;
  send: (msg: ClientMessage) => void;
  clearError: () => void;
}

/**
 * Connects to the background over a port and mirrors one session's state.
 * `initial` is sent on (re)connect – e.g. subscribeTab or subscribe.
 */
export function useSessionClient(initial: ClientMessage | null): SessionClient {
  const [session, setSession] = useState<SessionState | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const key = initial ? JSON.stringify(initial) : '';

  useEffect(() => {
    if (!initialRef.current) return;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // MV3 stops an idle service worker after ~30 s; port messages count as activity.
    const heartbeat = setInterval(() => {
      try {
        portRef.current?.postMessage({ type: 'ping' } satisfies ClientMessage);
      } catch {
        /* reconnect handles it */
      }
    }, 20_000);
    const connect = () => {
      if (disposed) return;
      let port: chrome.runtime.Port;
      try {
        port = chrome.runtime.connect({ name: SESSION_PORT });
      } catch {
        setConnected(false);
        setError('IAW was updated or reloaded. Reload this page to reconnect.');
        return;
      }
      portRef.current = port;
      setConnected(true);
      port.onMessage.addListener((msg: ServerMessage) => {
        switch (msg.type) {
          case 'snapshot':
            setSession(msg.session);
            break;
          case 'event':
            setSession((s) => (s && s.id === msg.sessionId ? applySessionEvent(s, msg.event) : s));
            break;
          case 'error':
            setError(msg.message);
            break;
        }
      });
      port.onDisconnect.addListener(() => {
        portRef.current = null;
        setConnected(false);
        // The service worker may have been restarted: reconnect and re-subscribe.
        if (!disposed) retry = setTimeout(connect, 400);
      });
      if (initialRef.current) port.postMessage(initialRef.current);
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [key]);

  const send = useCallback((msg: ClientMessage) => {
    setError(null);
    try {
      portRef.current?.postMessage(msg);
    } catch {
      setError('Connection to IAW lost. Reload the page.');
    }
  }, []);

  return { session, connected, error, send, clearError: () => setError(null) };
}

export function useElapsed(since: number | undefined, running: boolean): string {
  const [, force] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!since) return '';
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
