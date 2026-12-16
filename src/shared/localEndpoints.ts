import type { ProviderConfig } from '../providers/types';

/**
 * Local model servers (Ollama, LM Studio) reject requests whose Origin header is
 * chrome-extension://… unless they were configured to allow it. IAW strips the
 * Origin header for its own requests to such servers – on this machine and in
 * the local network (e.g. Ollama on a desktop, IAW on a laptop).
 */

const LOCAL_NAME = /^(localhost|[^.]+|.+\.(localhost|local|lan|home|home\.arpa|internal|intranet|corp|fritz\.box))$/i;

function isPrivateIPv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

function isPrivateIPv6(host: string): boolean {
  const h = host.toLowerCase();
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
}

/** True for hosts on this machine or in a private network. */
export function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (/^[\d.]+$/.test(host)) return isPrivateIPv4(host);
  if (host.includes(':')) return isPrivateIPv6(host);
  return LOCAL_NAME.test(host);
}

/** Hosts whose requests from IAW get the Origin header removed. */
export function localEndpointHosts(providers: Pick<ProviderConfig, 'kind' | 'baseUrl'>[], defaultBaseUrl: (kind: ProviderConfig['kind']) => string): string[] {
  const hosts = new Set<string>();
  for (const p of providers) {
    try {
      const h = new URL(p.baseUrl || defaultBaseUrl(p.kind)).hostname.replace(/^\[|\]$/g, '');
      // Ollama/LM Studio behind any address (e.g. a DynDNS name) need it too.
      if (isLocalNetworkHost(h) || p.kind === 'ollama' || p.kind === 'lmstudio') hosts.add(h);
    } catch {
      /* invalid url */
    }
  }
  return [...hosts].sort();
}
