/** Structured logger that never prints secrets. */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';
const ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };
const SECRET_KEY = /(api[-_]?key|authorization|token|secret|password|x-api-key|cookie)/i;

let current: LogLevel = 'warn';
export function setLogLevel(level: LogLevel) {
  current = level;
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[…]';
  if (typeof value === 'string') {
    return value
      .replace(/\b(sk-[A-Za-z0-9_-]{8})[A-Za-z0-9_-]+/g, '$1…')
      .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1…')
      .slice(0, 2000);
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: redact(value.message) };
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

export function createLogger(scope: string) {
  const log = (level: LogLevel, msg: string, data?: unknown) => {
    if (ORDER[level] > ORDER[current]) return;
    const line = `[IAW:${scope}] ${msg}`;
    const args = data === undefined ? [line] : [line, redact(data)];
    if (level === 'error') console.error(...args);
    else if (level === 'warn') console.warn(...args);
    else if (level === 'info') console.info(...args);
    else console.debug(...args);
  };
  return {
    error: (m: string, d?: unknown) => log('error', m, d),
    warn: (m: string, d?: unknown) => log('warn', m, d),
    info: (m: string, d?: unknown) => log('info', m, d),
    debug: (m: string, d?: unknown) => log('debug', m, d),
  };
}
