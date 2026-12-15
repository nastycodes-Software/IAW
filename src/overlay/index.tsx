import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OpenRequest } from '../content/bridge';
import { IAW_ROOT_ATTR } from '../content/dom/semantics';
import { loadFonts } from '../ui/fonts';
import css from '../ui/styles.css?inline';
import { Overlay } from './Overlay';

/**
 * Overlay bundle – injected on demand by the background into the content
 * script's isolated world. Renders into a closed shadow root so page styles and
 * scripts cannot reach it.
 */
(() => {
  if (globalThis.__iawOverlay) return;
  const bridge = globalThis.__iawBridge;
  if (!bridge) {
    console.warn('[IAW] overlay loaded without content bootstrap');
    return;
  }

  loadFonts();
  const host = document.createElement('iaw-overlay');
  host.setAttribute(IAW_ROOT_ATTR, 'overlay');
  host.style.cssText = 'all: initial; position: fixed; inset: 0 auto auto 0; width: 0; height: 0; z-index: 2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = css;
  shadow.appendChild(style);
  const mount = document.createElement('div');
  shadow.appendChild(mount);

  // Keep keystrokes typed into IAW away from page shortcut handlers.
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());

  const attach = () => {
    if (!host.isConnected) document.documentElement.appendChild(host);
  };
  attach();
  // Some SPAs replace <html> children; re-attach if removed.
  new MutationObserver(attach).observe(document.documentElement, { childList: true });

  let setRequest: (r: OpenRequest | null) => void = () => undefined;
  let current: OpenRequest | null = null;
  let ready = false;
  let pending: OpenRequest | null = null;

  function App() {
    const [request, set] = useState<OpenRequest | null>(null);
    useEffect(() => {
      setRequest = (r) => {
        current = r;
        set(r);
      };
      ready = true;
      if (pending) {
        setRequest(pending);
        pending = null;
      }
    }, []);
    return <Overlay bridge={bridge!} request={request} onClose={() => setRequest(null)} />;
  }

  createRoot(mount).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  globalThis.__iawOverlay = {
    open: (req) => {
      attach();
      // The React tree may not have mounted yet on first injection.
      if (ready) setRequest({ ...req });
      else {
        pending = req;
        current = req;
      }
    },
    close: () => setRequest(null),
    isOpen: () => current !== null,
  };
})();
