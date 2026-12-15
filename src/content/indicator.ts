import { IAW_ROOT_ATTR } from './dom/semantics';

/**
 * The "agent cursor": a lightweight, non-interactive layer that shows where
 * IAW is looking or acting. Lives in its own closed shadow root so page CSS
 * cannot affect it and it never intercepts pointer events.
 */

const CSS = `
:host { all: initial; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
.glow { position: fixed; inset: 0; pointer-events: none; opacity: 0; transition: opacity 400ms ease;
  box-shadow: inset 0 0 0 2px rgb(var(--a) / 0.55), inset 0 0 28px 0 rgb(var(--a) / 0.22); }
.glow.on { opacity: 1; }
.ring { position: fixed; left: 0; top: 0; width: 0; height: 0; border-radius: 8px; opacity: 0;
  box-shadow: 0 0 0 2px rgb(var(--a)), 0 0 0 6px rgb(var(--a) / 0.18);
  transition: transform 320ms cubic-bezier(.22,1,.36,1), width 320ms cubic-bezier(.22,1,.36,1), height 320ms cubic-bezier(.22,1,.36,1), opacity 180ms ease; }
.ring.on { opacity: 1; }
.ring.pulse { animation: pulse 700ms ease-out 1; }
.dot { position: fixed; left: 0; top: 0; width: 18px; height: 18px; opacity: 0;
  transition: transform 320ms cubic-bezier(.22,1,.36,1), opacity 180ms ease; filter: drop-shadow(0 2px 4px rgb(0 0 0 / .35)); }
.dot.on { opacity: 1; }
.label { position: fixed; left: 0; top: 0; max-width: 320px; padding: 3px 10px; border-radius: 9999px; opacity: 0;
  font: 500 10.5px/16px "IAW Mono", "JetBrains Mono", SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: 0.08em; text-transform: uppercase; color: #fff7f2; background: rgb(var(--a));
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: transform 320ms cubic-bezier(.22,1,.36,1), opacity 180ms ease; }
.label.on { opacity: 1; }
@keyframes pulse { 0% { box-shadow: 0 0 0 2px rgb(var(--a)), 0 0 0 0 rgb(var(--a) / .5); } 100% { box-shadow: 0 0 0 2px rgb(var(--a)), 0 0 0 14px rgb(var(--a) / 0); } }
.reduced .ring, .reduced .dot, .reduced .label, .reduced .glow { transition: none; animation: none; }
`;

export const ACCENTS: Record<string, string> = {
  signal: '255 74 28',
  indigo: '99 102 241',
  violet: '139 92 246',
  sky: '14 165 233',
  emerald: '16 185 129',
  amber: '245 158 11',
  rose: '244 63 94',
};

export class AgentIndicator {
  private host: HTMLElement | null = null;
  private layer!: HTMLElement;
  private ring!: HTMLElement;
  private dot!: HTMLElement;
  private label!: HTMLElement;
  private glow!: HTMLElement;
  private hideTimer: number | undefined;
  enabled = true;
  reducedMotion = false;
  accent = ACCENTS.signal!;

  private ensure() {
    if (this.host?.isConnected) return;
    this.host = document.createElement('iaw-indicator');
    this.host.setAttribute(IAW_ROOT_ATTR, 'indicator');
    const root = this.host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style><div class="layer"><div class="glow"></div><div class="ring"></div><svg class="dot" viewBox="0 0 18 18"><path d="M2 1.5 L2 15 L6 11.2 L8.8 17 L11.2 16 L8.5 10.3 L14 10.3 Z" fill="#fff7f2" stroke="rgb(var(--a))" stroke-width="1.4" stroke-linejoin="round"/></svg><div class="label"></div></div>`;
    this.layer = root.querySelector('.layer')!;
    this.glow = root.querySelector('.glow')!;
    this.ring = root.querySelector('.ring')!;
    this.dot = root.querySelector('.dot') as unknown as HTMLElement;
    this.label = root.querySelector('.label')!;
    document.documentElement.appendChild(this.host);
  }

  private applyVars() {
    this.layer.style.setProperty('--a', this.accent);
    this.layer.classList.toggle('reduced', this.reducedMotion);
  }

  setActive(active: boolean) {
    if (!this.enabled && active) return;
    if (!active && !this.host) return;
    this.ensure();
    this.applyVars();
    this.glow.classList.toggle('on', active);
    if (!active) this.hide();
  }

  pointAt(el: Element, text: string) {
    if (!this.enabled) return;
    this.ensure();
    this.applyVars();
    window.clearTimeout(this.hideTimer);
    const r = el.getBoundingClientRect();
    const pad = 4;
    this.ring.style.transform = `translate(${r.left - pad}px, ${r.top - pad}px)`;
    this.ring.style.width = `${r.width + pad * 2}px`;
    this.ring.style.height = `${r.height + pad * 2}px`;
    this.ring.classList.add('on');
    this.ring.classList.remove('pulse');
    void this.ring.offsetWidth;
    this.ring.classList.add('pulse');
    const cx = Math.min(innerWidth - 20, r.left + r.width / 2);
    const cy = Math.min(innerHeight - 20, r.top + r.height / 2);
    this.dot.style.transform = `translate(${cx}px, ${cy}px)`;
    this.dot.classList.add('on');
    this.label.textContent = text;
    const ly = r.top - 26 > 4 ? r.top - 26 : r.bottom + 8;
    this.label.style.transform = `translate(${Math.max(4, Math.min(innerWidth - 330, r.left))}px, ${ly}px)`;
    this.label.classList.add('on');
    this.hideTimer = window.setTimeout(() => this.hide(), 2200);
  }

  hide() {
    if (!this.host) return;
    this.ring.classList.remove('on');
    this.dot.classList.remove('on');
    this.label.classList.remove('on');
  }
}
