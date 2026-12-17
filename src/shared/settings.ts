import { LOCALES, msg, t, type LanguagePreference } from './i18n';
import type { CapabilityOverride, ProviderConfig, ProviderKind } from '../providers/types';

export type Autonomy = 'confirm_all' | 'confirm_consequential' | 'autonomous';

/** Categories of consequential actions the permission system recognises. */
export const RISK_CATEGORIES = [
  'submit',
  'send',
  'purchase',
  'payment',
  'delete',
  'account',
  'credentials',
  'external_navigation',
] as const;
export type RiskCategory = (typeof RISK_CATEGORIES)[number];

/** English source strings: show them with riskLabel(), riskShortLabel() and riskDescription(). */
export const RISK_CATEGORY_LABELS: Record<RiskCategory, { label: string; short: string; description: string; locked?: boolean }> = {
  submit: { label: msg('Submitting forms'), short: msg('Submitting'), description: msg('Pressing submit buttons or Enter in forms.') },
  send: { label: msg('Sending messages'), short: msg('Sending'), description: msg('Emails, chat messages, comments, posts, invitations and file uploads.') },
  purchase: { label: msg('Purchases'), short: msg('Purchases'), description: msg('Checkout, ordering, subscribing, booking.'), locked: true },
  payment: { label: msg('Payments & financial data'), short: msg('Payments'), description: msg('Payment forms, transfers, card or bank fields.'), locked: true },
  delete: { label: msg('Deleting data'), short: msg('Deleting'), description: msg('Delete, remove, discard, unsubscribe and similar.') },
  account: { label: msg('Account & security changes'), short: msg('Account'), description: msg('Passwords, sign-out, account settings, permissions.') },
  credentials: { label: msg('Credentials'), short: msg('Credentials'), description: msg('Typing into password or one-time-code fields.'), locked: true },
  external_navigation: { label: msg('Leaving the site with data'), short: msg('Leaving'), description: msg('Navigating to another site with query parameters.') },
};

export const riskLabel = (c: RiskCategory) => t(RISK_CATEGORY_LABELS[c].label);
export const riskShortLabel = (c: RiskCategory) => t(RISK_CATEGORY_LABELS[c].short);
export const riskDescription = (c: RiskCategory) => t(RISK_CATEGORY_LABELS[c].description);

/**
 * What a remembered approval covers: a risk category, or "action" for
 * actions without one (asked only under "confirm every action").
 */
export type ApprovalKey = Exclude<RiskCategory, 'purchase' | 'payment' | 'credentials'> | 'action';
export const APPROVAL_KEYS: ApprovalKey[] = ['submit', 'send', 'delete', 'account', 'external_navigation', 'action'];

export const approvalKeyLabel = (k: ApprovalKey): string => (k === 'action' ? t('Other actions') : riskLabel(k));

/** An approval the user chose to remember for a site ("Always allow on …"). */
export interface SiteApproval {
  /** Hostname without "www.". */
  host: string;
  key: ApprovalKey;
  createdAt: number;
}

export interface Hotkey {
  key: string;
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
}

export type ThemePreference = 'system' | 'light' | 'dark';
export type Accent = 'signal' | 'indigo' | 'violet' | 'sky' | 'emerald' | 'amber' | 'rose';

export interface Settings {
  version: 1;
  providers: ProviderConfig[];
  activeProviderId: string | null;
  agent: {
    maxSteps: number;
    maxDurationSec: number;
    autonomy: Autonomy;
    confirm: Record<RiskCategory, boolean>;
    customInstructions: string;
    allowScreenshots: boolean;
    /**
     * Drive clicks, hovers, typing and key presses through chrome.debugger, so
     * pages receive trusted (isTrusted) input. Needs the optional "debugger"
     * permission; falls back to synthetic events when it is unavailable.
     */
    trustedInput: boolean;
    /** Remembered approvals; never for purchases, payments or credentials. */
    siteApprovals: SiteApproval[];
  };
  shortcuts: {
    enabled: boolean;
    invoke: Hotkey;
  };
  cursor: {
    anchor: 'cursor' | 'center';
    highlightTarget: boolean;
    showAgentCursor: boolean;
  };
  privacy: {
    includePageContext: boolean;
    includeSelection: boolean;
    includeTargetElement: boolean;
    redactFormValues: boolean;
    disabledSites: string[];
  };
  appearance: {
    theme: ThemePreference;
    reducedMotion: 'system' | 'on' | 'off';
    accent: Accent;
    /** UI language; "auto" follows the browser. */
    language: LanguagePreference;
  };
  history: {
    enabled: boolean;
    retentionDays: number;
    maxSessions: number;
  };
  logging: {
    level: 'error' | 'warn' | 'info' | 'debug';
  };
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  providers: [],
  activeProviderId: null,
  agent: {
    maxSteps: 30,
    maxDurationSec: 600,
    autonomy: 'confirm_consequential',
    confirm: {
      submit: true,
      send: true,
      purchase: true,
      payment: true,
      delete: true,
      account: true,
      credentials: true,
      external_navigation: true,
    },
    customInstructions: '',
    allowScreenshots: true,
    trustedInput: false,
    siteApprovals: [],
  },
  shortcuts: {
    enabled: true,
    invoke: { key: 'i', alt: true, ctrl: false, shift: false, meta: false },
  },
  cursor: { anchor: 'cursor', highlightTarget: true, showAgentCursor: true },
  privacy: {
    includePageContext: true,
    includeSelection: true,
    includeTargetElement: true,
    redactFormValues: false,
    disabledSites: [],
  },
  appearance: { theme: 'system', reducedMotion: 'system', accent: 'signal', language: 'auto' },
  history: { enabled: true, retentionDays: 30, maxSessions: 200 },
  logging: { level: 'warn' },
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const pick = <T>(v: unknown, guard: (x: unknown) => x is T, fallback: T): T => (guard(v) ? v : fallback);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isStr = (v: unknown): v is string => typeof v === 'string';
const oneOf =
  <T extends string>(...vals: T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (vals as string[]).includes(v);
const clampNum = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

const PROVIDER_KINDS: ProviderKind[] = ['openai', 'anthropic', 'ollama', 'lmstudio', 'openai-compatible', 'custom'];
const isOverride = oneOf<CapabilityOverride>('auto', 'on', 'off');

function normalizeProvider(raw: unknown): ProviderConfig | null {
  if (!isObj(raw) || !isStr(raw.id) || !oneOf(...PROVIDER_KINDS)(raw.kind)) return null;
  const params = isObj(raw.params) ? raw.params : {};
  const overrides = isObj(raw.overrides) ? raw.overrides : {};
  const headers: Record<string, string> = {};
  if (isObj(raw.headers)) for (const [k, v] of Object.entries(raw.headers)) if (isStr(v)) headers[k] = v;
  return {
    id: raw.id,
    kind: raw.kind,
    name: pick(raw.name, isStr, raw.kind),
    baseUrl: pick(raw.baseUrl, isStr, ''),
    apiFormat: oneOf('openai', 'anthropic', 'ollama')(raw.apiFormat) ? raw.apiFormat : undefined,
    chatPath: isStr(raw.chatPath) ? raw.chatPath : undefined,
    headers,
    defaultModel: pick(raw.defaultModel, isStr, ''),
    params: {
      temperature: typeof params.temperature === 'number' ? Math.min(2, Math.max(0, params.temperature)) : undefined,
      maxTokens: typeof params.maxTokens === 'number' ? clampNum(params.maxTokens, 64, 200_000, 4096) : undefined,
      contextWindow: typeof params.contextWindow === 'number' ? clampNum(params.contextWindow, 2048, 1_048_576, 16_384) : undefined,
      taskTokenBudget: typeof params.taskTokenBudget === 'number' && params.taskTokenBudget > 0 ? clampNum(params.taskTokenBudget, 1000, 1_000_000_000, 200_000) : undefined,
      dailyTokenBudget: typeof params.dailyTokenBudget === 'number' && params.dailyTokenBudget > 0 ? clampNum(params.dailyTokenBudget, 1000, 1_000_000_000, 1_000_000) : undefined,
    },
    overrides: {
      streaming: pick(overrides.streaming, isOverride, 'auto'),
      toolCalling: pick(overrides.toolCalling, isOverride, 'auto'),
      vision: pick(overrides.vision, isOverride, 'auto'),
    },
    hasApiKey: raw.hasApiKey === true,
  };
}

function normalizeApprovals(raw: unknown): SiteApproval[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SiteApproval[] = [];
  for (const r of raw) {
    if (!isObj(r) || !isStr(r.host) || !(APPROVAL_KEYS as unknown[]).includes(r.key)) continue;
    const host = r.host.trim().toLowerCase().replace(/^www\./, '');
    if (!host || seen.has(`${host} ${String(r.key)}`)) continue;
    seen.add(`${host} ${String(r.key)}`);
    out.push({ host, key: r.key as ApprovalKey, createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0 });
  }
  return out.slice(0, 500);
}

function normalizeHotkey(raw: unknown, fallback: Hotkey): Hotkey {
  if (!isObj(raw) || !isStr(raw.key) || !raw.key) return fallback;
  const hk = { key: raw.key, alt: raw.alt === true, ctrl: raw.ctrl === true, shift: raw.shift === true, meta: raw.meta === true };
  // A shortcut without modifiers would hijack normal typing.
  return hk.alt || hk.ctrl || hk.meta ? hk : fallback;
}

/** Validates and migrates arbitrary stored data into a complete Settings object. */
export function normalizeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  if (!isObj(raw)) return structuredClone(d);
  const agent = isObj(raw.agent) ? raw.agent : {};
  const confirmRaw = isObj(agent.confirm) ? agent.confirm : {};
  const confirm = { ...d.agent.confirm };
  for (const c of Object.keys(confirm) as RiskCategory[]) {
    confirm[c] = RISK_CATEGORY_LABELS[c].locked ? true : pick(confirmRaw[c], isBool, d.agent.confirm[c]);
  }
  const shortcuts = isObj(raw.shortcuts) ? raw.shortcuts : {};
  const cursor = isObj(raw.cursor) ? raw.cursor : {};
  const privacy = isObj(raw.privacy) ? raw.privacy : {};
  const appearance = isObj(raw.appearance) ? raw.appearance : {};
  const history = isObj(raw.history) ? raw.history : {};
  const logging = isObj(raw.logging) ? raw.logging : {};
  const providers = Array.isArray(raw.providers) ? raw.providers.map(normalizeProvider).filter((p): p is ProviderConfig => !!p) : [];
  const activeProviderId = isStr(raw.activeProviderId) && providers.some((p) => p.id === raw.activeProviderId) ? raw.activeProviderId : (providers[0]?.id ?? null);
  return {
    version: 1,
    providers,
    activeProviderId,
    agent: {
      maxSteps: clampNum(agent.maxSteps, 1, 200, d.agent.maxSteps),
      maxDurationSec: clampNum(agent.maxDurationSec, 30, 3600, d.agent.maxDurationSec),
      autonomy: pick(agent.autonomy, oneOf<Autonomy>('confirm_all', 'confirm_consequential', 'autonomous'), d.agent.autonomy),
      confirm,
      customInstructions: pick(agent.customInstructions, isStr, '').slice(0, 4000),
      allowScreenshots: pick(agent.allowScreenshots, isBool, d.agent.allowScreenshots),
      trustedInput: pick(agent.trustedInput, isBool, d.agent.trustedInput),
      siteApprovals: normalizeApprovals(agent.siteApprovals),
    },
    shortcuts: {
      enabled: pick(shortcuts.enabled, isBool, d.shortcuts.enabled),
      invoke: normalizeHotkey(shortcuts.invoke, d.shortcuts.invoke),
    },
    cursor: {
      anchor: pick(cursor.anchor, oneOf<'cursor' | 'center'>('cursor', 'center'), d.cursor.anchor),
      highlightTarget: pick(cursor.highlightTarget, isBool, d.cursor.highlightTarget),
      showAgentCursor: pick(cursor.showAgentCursor, isBool, d.cursor.showAgentCursor),
    },
    privacy: {
      includePageContext: pick(privacy.includePageContext, isBool, d.privacy.includePageContext),
      includeSelection: pick(privacy.includeSelection, isBool, d.privacy.includeSelection),
      includeTargetElement: pick(privacy.includeTargetElement, isBool, d.privacy.includeTargetElement),
      redactFormValues: pick(privacy.redactFormValues, isBool, d.privacy.redactFormValues),
      disabledSites: Array.isArray(privacy.disabledSites) ? privacy.disabledSites.filter(isStr).map((s) => s.trim().toLowerCase()).filter(Boolean) : [],
    },
    appearance: {
      theme: pick(appearance.theme, oneOf<ThemePreference>('system', 'light', 'dark'), d.appearance.theme),
      reducedMotion: pick(appearance.reducedMotion, oneOf<'system' | 'on' | 'off'>('system', 'on', 'off'), d.appearance.reducedMotion),
      accent: pick(appearance.accent, oneOf<Accent>('signal', 'indigo', 'violet', 'sky', 'emerald', 'amber', 'rose'), d.appearance.accent),
      language: pick(appearance.language, oneOf<LanguagePreference>('auto', ...LOCALES), d.appearance.language),
    },
    history: {
      enabled: pick(history.enabled, isBool, d.history.enabled),
      retentionDays: clampNum(history.retentionDays, 1, 3650, d.history.retentionDays),
      maxSessions: clampNum(history.maxSessions, 10, 5000, d.history.maxSessions),
    },
    logging: { level: pick(logging.level, oneOf<'error' | 'warn' | 'info' | 'debug'>('error', 'warn', 'info', 'debug'), d.logging.level) },
  };
}

export function hotkeyMatches(hk: Hotkey, e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'metaKey'>): boolean {
  if (e.altKey !== hk.alt || e.ctrlKey !== hk.ctrl || e.shiftKey !== hk.shift || e.metaKey !== hk.meta) return false;
  const want = hk.key.toLowerCase();
  // With Alt held, e.key may be a special character on some layouts, so compare the physical key too.
  const code = e.code.toLowerCase();
  return e.key.toLowerCase() === want || code === `key${want}` || code === `digit${want}` || (want === ' ' && code === 'space');
}

export function formatHotkey(hk: Hotkey, mac = false): string {
  const parts: string[] = [];
  if (hk.ctrl) parts.push(mac ? '⌃' : 'Ctrl');
  if (hk.alt) parts.push(mac ? '⌥' : 'Alt');
  if (hk.shift) parts.push(mac ? '⇧' : 'Shift');
  if (hk.meta) parts.push(mac ? '⌘' : 'Win');
  parts.push(hk.key === ' ' ? 'Space' : hk.key.length === 1 ? hk.key.toUpperCase() : hk.key);
  return parts.join(mac ? '' : '+');
}

export function isSiteDisabled(settings: Settings, hostname: string): boolean {
  const h = hostname.toLowerCase();
  return settings.privacy.disabledSites.some((s) => h === s || h.endsWith(`.${s}`));
}
