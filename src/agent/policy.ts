import { t } from '../shared/i18n';
import type { RiskAssessment, RiskLevel } from '../shared/session';
import { RISK_CATEGORY_LABELS, type ApprovalKey, type Autonomy, type RiskCategory, type SiteApproval } from '../shared/settings';
import type { ElementFacts, ToolPreflight } from '../shared/tools';
import { ACTION_TOOLS, NAVIGATION_TOOLS, fileNames } from './toolDefs';

/**
 * Permission policy. Classifies a proposed tool call using facts collected
 * from the page (untrusted, but only used to *raise* caution, never to lower
 * it) and decides whether it may run, needs confirmation, or is refused.
 */

const KEYWORDS: Record<Exclude<RiskCategory, 'credentials' | 'external_navigation' | 'submit'>, RegExp> = {
  purchase:
    /\b(buy|purchase|place (your )?order|order now|checkout|check out|pay now|complete (purchase|order)|subscribe now|start (your )?subscription|book now|confirm (booking|order|purchase)|add payment|upgrade( now| plan)?|start (free )?trial)\b|kaufen|bestellen|zahlungspflichtig|jetzt buchen|abo abschließen|kostenpflichtig/i,
  payment: /\b(pay|payment|transfer|send money|wire|withdraw|deposit|donate|tip)\b|bezahlen|überweisen|überweisung|zahlung/i,
  send: /\b(send|post|publish|reply|tweet|share|comment|submit (review|comment)|invite|message|forward|sent)\b|senden|absenden|veröffentlichen|antworten|teilen|einladen|weiterleiten/i,
  delete:
    /\b(delete|remove|discard|erase|destroy|trash|archive|unsubscribe|cancel (subscription|membership|account|order)|close account|deactivate|wipe|clear (all|history|data))\b|löschen|entfernen|kündigen|verwerfen|deaktivieren/i,
  account:
    /\b(sign ?out|log ?out|change password|reset password|2fa|two[- ]factor|security settings|revoke|grant access|permissions?|transfer ownership|make admin|delete account|privacy settings|rename|change (user ?name|repository name))\b|abmelden|passwort ändern|berechtigung|umbenennen/i,
};

const STRONG_FORM_SIGNALS = /\b(place (your )?order|pay now|complete purchase|confirm (order|purchase|payment)|delete (my )?account|close account|transfer funds)\b|zahlungspflichtig bestellen|kostenpflichtig bestellen|konto löschen/i;

const LEVEL_ORDER: RiskLevel[] = ['none', 'low', 'medium', 'high', 'critical'];
const maxLevel = (a: RiskLevel, b: RiskLevel): RiskLevel => (LEVEL_ORDER.indexOf(a) >= LEVEL_ORDER.indexOf(b) ? a : b);

const CATEGORY_LEVEL: Record<RiskCategory, RiskLevel> = {
  submit: 'medium',
  send: 'high',
  purchase: 'critical',
  payment: 'critical',
  delete: 'high',
  account: 'high',
  credentials: 'critical',
  external_navigation: 'medium',
};

const PASSWORD_AUTOCOMPLETE = /(current-password|new-password|one-time-code)/i;
const PAYMENT_AUTOCOMPLETE = /^cc-|(cc-number|cc-csc|cc-exp)/i;

function classifyElementText(text: string, add: (c: RiskCategory, reason: string) => void) {
  for (const [cat, re] of Object.entries(KEYWORDS) as [RiskCategory, RegExp][]) {
    const m = text.match(re);
    if (m) add(cat, t('Target text mentions “{text}”', { text: m[0].trim() }));
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function registrableDomain(host: string): string {
  const parts = host.split('.');
  return parts.slice(-2).join('.');
}

export interface ClassifyInput {
  tool: string;
  args: Record<string, unknown>;
  preflight?: ToolPreflight;
  /** Hosts the user already visited/approved during this task. */
  knownHosts?: Set<string>;
}

export function classifyToolCall({ tool, args, preflight, knownHosts }: ClassifyInput): RiskAssessment {
  const categories = new Set<RiskCategory>();
  const reasons: string[] = [];
  let level: RiskLevel = ACTION_TOOLS.has(tool) ? 'low' : 'none';
  const add = (c: RiskCategory, reason: string) => {
    categories.add(c);
    reasons.push(reason);
    level = maxLevel(level, CATEGORY_LEVEL[c]);
  };
  const f: ElementFacts | undefined = preflight?.facts;

  if (NAVIGATION_TOOLS.has(tool)) {
    const url = typeof args.url === 'string' ? args.url : '';
    const target = hostOf(url);
    const current = preflight ? hostOf(preflight.pageUrl) : null;
    const known = target && (knownHosts?.has(target) || (current && registrableDomain(target) === registrableDomain(current)));
    if (target && !known) {
      let hasData = false;
      try {
        const u = new URL(url);
        hasData = u.search.length > 1 || u.hash.length > 30 || /[?&=]/.test(u.pathname);
      } catch {
        /* ignore */
      }
      if (hasData) add('external_navigation', t('Opens {host} with data in the URL', { host: target }));
    }
    return { level, categories: [...categories], reasons };
  }

  // Accepting a native dialog: what the dialog asked counts like the target's own text.
  if (args.accept_dialog === true && (tool === 'click' || tool === 'press_key')) {
    level = maxLevel(level, 'medium');
    reasons.push(t('Answers OK to the page\'s dialog'));
    if (preflight?.dialogText) classifyElementText(preflight.dialogText, (c, r) => add(c, t('{reason} (in the dialog)', { reason: r })));
  }

  // Uploading sends the user's files to the site, whatever the element says.
  if (tool === 'upload_file') add('send', t('Uploads {files} to the page', { files: fileNames(args.files) }));

  if (!f) return { level, categories: [...categories], reasons };

  const isTextEntry = tool === 'type_text';
  const typesAndSubmits = isTextEntry && args.submit === true && !preflight?.submitHeld;
  const triggersActivation = tool === 'click' || (tool === 'press_key' && preflight?.submitsForm) || typesAndSubmits;

  if (isTextEntry) {
    if (f.inputType === 'password' || PASSWORD_AUTOCOMPLETE.test(f.autocomplete ?? '')) add('credentials', t('Field is a password or one-time-code field'));
    if (PAYMENT_AUTOCOMPLETE.test(f.autocomplete ?? '') || /card number|cvc|cvv|iban|kartennummer|prüfziffer/i.test(f.name)) add('payment', t('Field collects payment data'));
  }

  if (triggersActivation) {
    const text = `${f.name} ${f.href ?? ''}`;
    classifyElementText(text, add);
    const submitsForm = f.isSubmit || (tool === 'press_key' && preflight?.submitsForm) || (typesAndSubmits && preflight?.submitsForm);
    if (submitsForm) {
      if (!f.formIsSearch || f.formHasPassword || f.formHasPayment) add('submit', t('Submits a form'));
      else reasons.push(t('Submits a search form'));
      if (f.formHasPassword) add('credentials', t('Form contains a password field'));
      if (f.formHasPayment) add('payment', t('Form contains payment fields'));
      // Form text only contributes strong signals (labels like "Subscribe to newsletter" are not purchases).
      if (f.formText && STRONG_FORM_SIGNALS.test(f.formText)) classifyElementText(f.formText.match(STRONG_FORM_SIGNALS)![0], (c, r) => add(c, t('{reason} (in form)', { reason: r })));
      if (f.formAction && /(checkout|payment|purchase|order|delete|remove)/i.test(f.formAction)) classifyElementText(f.formAction.replace(/[/_-]/g, ' '), add);
    }
    if (f.inDialog && /^(ok|yes|confirm|continue|ja|bestätigen|weiter)$/i.test(f.name.trim())) {
      level = maxLevel(level, 'medium');
      reasons.push(t('Confirms a dialog'));
    }
  }
  return { level, categories: [...categories], reasons };
}

export type PermissionDecision = { kind: 'allow' } | { kind: 'confirm'; reason: string } | { kind: 'deny'; reason: string };

export interface PolicyConfig {
  autonomy: Autonomy;
  confirm: Record<RiskCategory, boolean>;
}

export function decide(tool: string, risk: RiskAssessment, cfg: PolicyConfig): PermissionDecision {
  if (!ACTION_TOOLS.has(tool)) return { kind: 'allow' };
  if (cfg.autonomy === 'confirm_all') return { kind: 'confirm', reason: 'You asked to confirm every action.' };
  const needs = risk.categories.filter((c) => cfg.confirm[c]);
  // Critical actions always require confirmation, regardless of autonomy.
  if (risk.level === 'critical') return { kind: 'confirm', reason: risk.reasons.join('; ') || t('Critical action') };
  if (cfg.autonomy === 'autonomous') return { kind: 'allow' };
  if (needs.length > 0) return { kind: 'confirm', reason: risk.reasons.join('; ') };
  return { kind: 'allow' };
}

/** Site key for remembered approvals: the hostname without "www.". */
export const approvalHost = (url: string | undefined): string | null => (url ? hostOf(url) : null);

/**
 * What an "always allow on this site" answer would cover for this action, or
 * null when it cannot be remembered: critical actions (purchases, payments,
 * credentials) always ask, and so do pages without a host.
 */
export function rememberableApproval(risk: RiskAssessment, pageUrl: string | undefined): { host: string; keys: ApprovalKey[] } | null {
  if (risk.level === 'critical') return null;
  if (risk.categories.some((c) => RISK_CATEGORY_LABELS[c].locked)) return null;
  const host = approvalHost(pageUrl);
  if (!host) return null;
  const keys: ApprovalKey[] = risk.categories.length ? (risk.categories as ApprovalKey[]) : ['action'];
  return { host, keys };
}

/** Whether remembered approvals cover every key of an action on a host. */
export function approvalsCover(rules: SiteApproval[], host: string, keys: ApprovalKey[]): boolean {
  return keys.length > 0 && keys.every((k) => rules.some((r) => r.host === host && r.key === k));
}

export function validateNavigationUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'Invalid URL. Provide an absolute http(s) URL.';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return `Navigation to ${u.protocol} URLs is not allowed.`;
  if (u.username || u.password) return 'URLs with embedded credentials are not allowed.';
  return null;
}
