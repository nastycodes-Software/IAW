import { msg, t, tn } from './i18n';
import { isActive, type PlanStep, type RiskLevel, type SessionState, type SessionStatus, type TimelineItem } from './session';
import { normalizeSettings, RISK_CATEGORY_LABELS, riskLabel, type RiskCategory, type Settings } from './settings';

/**
 * Backup formats: settings (never API keys, which live in IndexedDB and are
 * not part of Settings), task history, and a readable transcript of one task.
 * Imports are untrusted files: everything is validated and normalized.
 */

export const SETTINGS_FORMAT = 'iaw.settings';
export const HISTORY_FORMAT = 'iaw.history';
const VERSION = 1;
const MAX_FILE_CHARS = 50_000_000;
const MAX_SESSIONS = 5000;
const MAX_ITEMS = 2000;
const MAX_TEXT = 100_000;

export class BackupError extends Error {}

export interface SettingsBackup {
  format: typeof SETTINGS_FORMAT;
  version: number;
  exportedAt: string;
  settings: Settings;
}

export interface HistoryBackup {
  format: typeof HISTORY_FORMAT;
  version: number;
  exportedAt: string;
  sessions: SessionState[];
}

export function settingsBackup(settings: Settings, now = new Date()): SettingsBackup {
  const s = normalizeSettings(settings);
  // Keys are not exported, so the file must not claim any.
  s.providers = s.providers.map((p) => ({ ...p, hasApiKey: false }));
  return { format: SETTINGS_FORMAT, version: VERSION, exportedAt: now.toISOString(), settings: s };
}

export function historyBackup(sessions: SessionState[], now = new Date()): HistoryBackup {
  return { format: HISTORY_FORMAT, version: VERSION, exportedAt: now.toISOString(), sessions };
}

function parseFile(text: string, format: string): Record<string, unknown> {
  if (text.length > MAX_FILE_CHARS) throw new BackupError(t('The file is too large.'));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError(t('The file is not valid JSON.'));
  }
  if (!isObj(raw) || raw.format !== format) {
    const other = isObj(raw) && typeof raw.format === 'string' ? raw.format : null;
    throw new BackupError(
      other === SETTINGS_FORMAT
        ? t('This is an IAW settings file. Import it there.')
        : other === HISTORY_FORMAT
          ? t('This is an IAW task history file. Import it there.')
          : t('This is not an IAW backup file.'),
    );
  }
  if (typeof raw.version !== 'number' || raw.version > VERSION) throw new BackupError(t('This backup was made by a newer version of IAW.'));
  return raw;
}

/**
 * Parses a settings backup. API keys are never part of it, so every provider
 * comes back with hasApiKey false. Providers keep their ids: the caller marks
 * those whose key is still stored in this browser.
 */
export function parseSettingsBackup(text: string): Settings {
  const raw = parseFile(text, SETTINGS_FORMAT);
  if (!isObj(raw.settings)) throw new BackupError(t('The backup contains no settings.'));
  const s = normalizeSettings(raw.settings);
  s.providers = s.providers.map((p) => ({ ...p, hasApiKey: false }));
  return s;
}

/** What an import would change, for the confirmation before it is applied. */
export function describeSettingsImport(next: Settings): string[] {
  const autonomy = { confirm_all: t('Ask before every action'), confirm_consequential: t('Ask for consequential actions'), autonomous: t('Autonomous') }[next.agent.autonomy];
  const sites = [...new Set(next.agent.siteApprovals.map((r) => r.host))];
  const off = Object.entries(next.agent.confirm)
    .filter(([c, on]) => !on && !RISK_CATEGORY_LABELS[c as RiskCategory].locked)
    .map(([c]) => riskLabel(c as RiskCategory));
  const names = next.providers.map((p) => p.name).join(', ');
  const hosts = `${sites.slice(0, 5).join(', ')}${sites.length > 5 ? ', …' : ''}`;
  return [
    next.providers.length ? tn(next.providers.length, '{n} provider: {names}', '{n} providers: {names}', { names }) : t('No providers'),
    t('Autonomy: {autonomy}', { autonomy }),
    ...(off.length ? [t('No approval for: {categories}', { categories: off.join(', ') })] : []),
    sites.length ? tn(sites.length, '“Always allow” on {n} site: {hosts}', '“Always allow” on {n} sites: {hosts}', { hosts }) : t('“Always allow” on no sites'),
  ];
}

const STATUSES: SessionStatus[] = ['idle', 'running', 'paused', 'awaiting_confirmation', 'completed', 'failed', 'cancelled'];
const PLAN_STATUSES: PlanStep['status'][] = ['pending', 'in_progress', 'done', 'skipped', 'failed'];
const TOOL_STATUSES = ['proposed', 'awaiting_confirmation', 'executing', 'succeeded', 'failed', 'denied'];

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

const LEVELS: RiskLevel[] = ['none', 'low', 'medium', 'high', 'critical'];

function sanitizeRisk(r: Record<string, unknown>) {
  return {
    level: LEVELS.includes(r.level as RiskLevel) ? (r.level as RiskLevel) : 'none',
    categories: Array.isArray(r.categories) ? (r.categories.filter((c) => typeof c === 'string' && c in RISK_CATEGORY_LABELS) as RiskCategory[]) : [],
    reasons: Array.isArray(r.reasons) ? r.reasons.filter((x): x is string => typeof x === 'string').map((x) => str(x)) : [],
  };
}

function sanitizeItem(raw: unknown): TimelineItem | null {
  if (!isObj(raw) || typeof raw.id !== 'string') return null;
  const base = { id: raw.id, at: num(raw.at) };
  switch (raw.kind) {
    case 'user':
      return { ...base, kind: 'user', text: str(raw.text) };
    case 'assistant':
      return { ...base, kind: 'assistant', text: str(raw.text), streaming: false };
    case 'notice':
      return { ...base, kind: 'notice', level: raw.level === 'warn' || raw.level === 'error' ? raw.level : 'info', text: str(raw.text) };
    case 'tool': {
      const status = TOOL_STATUSES.includes(raw.status as string) ? (raw.status as Extract<TimelineItem, { kind: 'tool' }>['status']) : 'failed';
      return {
        ...base,
        kind: 'tool',
        callId: str(raw.callId),
        name: str(raw.name),
        title: str(raw.title),
        args: isObj(raw.args) ? (JSON.parse(JSON.stringify(raw.args)) as Record<string, unknown>) : {},
        // An imported step that never finished did not run to completion.
        status: status === 'executing' || status === 'proposed' || status === 'awaiting_confirmation' ? 'failed' : status,
        ...(isObj(raw.risk) ? { risk: sanitizeRisk(raw.risk) } : {}),
        ...(typeof raw.approvedByRule === 'string' ? { approvedByRule: str(raw.approvedByRule).slice(0, 253) } : {}),
        ...(typeof raw.summary === 'string' ? { summary: str(raw.summary) } : {}),
        ...(typeof raw.detail === 'string' ? { detail: str(raw.detail) } : {}),
        ...(typeof raw.durationMs === 'number' ? { durationMs: num(raw.durationMs) } : {}),
      };
    }
    default:
      return null;
  }
}

/**
 * Parses a task-history backup into finished, read-only tasks: no tab, no
 * pending approval, and tasks that were still running count as cancelled.
 */
export function parseHistoryBackup(text: string): SessionState[] {
  const raw = parseFile(text, HISTORY_FORMAT);
  if (!Array.isArray(raw.sessions)) throw new BackupError(t('The backup contains no tasks.'));
  const out: SessionState[] = [];
  const seen = new Set<string>();
  for (const s of raw.sessions.slice(0, MAX_SESSIONS)) {
    if (!isObj(s) || typeof s.id !== 'string' || !s.id || seen.has(s.id) || !Array.isArray(s.timeline)) continue;
    seen.add(s.id);
    const status = STATUSES.includes(s.status as SessionStatus) ? (s.status as SessionStatus) : 'cancelled';
    const usage = isObj(s.usage) ? s.usage : {};
    const createdAt = num(s.createdAt);
    out.push({
      id: s.id,
      title: str(s.title).slice(0, 200) || t('Imported task'),
      tabId: null,
      url: str(s.url),
      status: isActive(status) || status === 'idle' ? 'cancelled' : status,
      createdAt,
      updatedAt: num(s.updatedAt, createdAt),
      providerName: str(s.providerName),
      model: str(s.model),
      timeline: s.timeline.slice(0, MAX_ITEMS).map(sanitizeItem).filter((i): i is TimelineItem => i !== null),
      plan: Array.isArray(s.plan)
        ? s.plan
            .filter(isObj)
            .slice(0, 50)
            .map((p) => ({ text: str(p.text), status: PLAN_STATUSES.includes(p.status as PlanStep['status']) ? (p.status as PlanStep['status']) : 'pending' }))
        : [],
      pendingConfirmation: null,
      ...(typeof s.error === 'string' ? { error: str(s.error) } : {}),
      steps: num(s.steps),
      usage: { inputTokens: num(usage.inputTokens), outputTokens: num(usage.outputTokens), cachedTokens: num(usage.cachedTokens) },
    });
  }
  return out;
}

const STATUS_TEXT: Record<SessionStatus, string> = {
  idle: msg('Ready'),
  running: msg('Working'),
  paused: msg('Paused'),
  awaiting_confirmation: msg('Needs your approval'),
  completed: msg('Done'),
  failed: msg('Stopped with an error'),
  cancelled: msg('Cancelled'),
};

const PLAN_MARK: Record<PlanStep['status'], string> = { pending: '[ ]', in_progress: '[~]', done: '[x]', skipped: '[-]', failed: '[!]' };

/** A plain-text quote block; page-derived text cannot break out of it. */
const quote = (text: string) =>
  text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

const fence = (text: string) => {
  const ticks = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}\n${text}\n${ticks}`;
};

/** A readable Markdown transcript of one task. Tool details are included; screenshots never are. */
export function transcriptMarkdown(s: SessionState): string {
  const when = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines: string[] = [
    `# ${s.title.replace(/\n/g, ' ')}`,
    '',
    `- ${t('Site: {url}', { url: s.url || t('unknown') })}`,
    `- ${t('Started: {time}', { time: when(s.createdAt) })}`,
    `- ${t('Status: {status}', { status: t(STATUS_TEXT[s.status]) })}${s.error ? ` (${s.error.replace(/\n/g, ' ')})` : ''}`,
    `- ${t('Model: {model}', { model: [s.providerName, s.model].filter(Boolean).join(' · ') || t('unknown') })}`,
    `- ${
      s.usage.cachedTokens
        ? t('Usage: {input} input ({cached} cached) / {output} output tokens, {steps} steps', { input: s.usage.inputTokens, cached: s.usage.cachedTokens, output: s.usage.outputTokens, steps: s.steps })
        : t('Usage: {input} input / {output} output tokens, {steps} steps', { input: s.usage.inputTokens, output: s.usage.outputTokens, steps: s.steps })
    }`,
  ];
  if (s.plan.length) lines.push('', `## ${t('Plan')}`, '', ...s.plan.map((p) => `- ${PLAN_MARK[p.status]} ${p.text.replace(/\n/g, ' ')}`));
  lines.push('', `## ${t('Transcript')}`);
  for (const i of s.timeline) {
    lines.push('');
    if (i.kind === 'user') {
      lines.push(`### ${t('You')} · ${when(i.at)}`, '', quote(i.text));
      if (i.context?.files?.length) lines.push('', t('Attached: {files}', { files: i.context.files.map((f) => f.name).join(', ') }));
    }
    else if (i.kind === 'assistant') lines.push(`### IAW · ${when(i.at)}`, '', quote(i.text));
    else if (i.kind === 'notice') lines.push(`**${i.level === 'info' ? t('Note') : i.level === 'warn' ? t('Warning') : t('Error')}:** ${i.text.replace(/\n/g, ' ')}`);
    else {
      const risk = i.risk?.categories.length ? ` · ${t('risk: {categories}', { categories: i.risk.categories.join(', ') })}` : '';
      lines.push(`- **${i.title.replace(/\n/g, ' ')}** (\`${i.name}\`, ${i.status}${risk})${i.summary ? `: ${i.summary.replace(/\n/g, ' ')}` : ''}`);
      if (i.detail) lines.push('', fence(i.detail));
    }
  }
  return `${lines.join('\n')}\n`;
}

/** A file name for a download: lowercase words from the title, plus the date. */
export function backupFileName(kind: string, title: string | null, ext: string, now = new Date()): string {
  const slug = (title ?? '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `iaw-${kind}${slug ? `-${slug}` : ''}-${now.toISOString().slice(0, 10)}.${ext}`;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
