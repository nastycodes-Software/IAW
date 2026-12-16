import { StrictMode, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/styles.css';
import {
  approvalKeyLabel,
  formatHotkey,
  RISK_CATEGORIES,
  RISK_CATEGORY_LABELS,
  riskDescription,
  riskLabel,
  type Accent,
  type Autonomy,
  type Hotkey,
  type Settings,
} from '../shared/settings';
import { saveSettings, updateSettings } from '../platform/settingsStore';
import { history as taskHistory } from '../platform/history';
import { secrets } from '../platform/secrets';
import { BackupError, backupFileName, describeSettingsImport, historyBackup, parseHistoryBackup, parseSettingsBackup, settingsBackup } from '../shared/backup';
import { downloadText, pickTextFile } from '../ui/files';
import { audit, type AuditDecision, type AuditEntry } from '../platform/audit';
import { Button, Card, Input, Kbd, Row, Segmented, Select, Switch, Textarea, cx } from '../ui/components';
import { IconCheck, IconCpu, IconHistory, IconKeyboard, IconLock, IconPalette, IconShield, IconTrash, IawMark } from '../ui/icons';
import { PageRoot } from '../ui/page';
import { formatDateTime, LOCALE_NAMES, msg, t, tn, type LanguagePreference } from '../shared/i18n';
import { ProvidersSection } from './Providers';

type SectionId = 'providers' | 'agent' | 'approvals' | 'shortcuts' | 'privacy' | 'appearance' | 'history';
const SECTIONS: { id: SectionId; label: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'providers', label: msg('AI providers'), icon: IconCpu },
  { id: 'agent', label: msg('Agent & safety'), icon: IconShield },
  { id: 'approvals', label: msg('Approvals'), icon: IconCheck },
  { id: 'shortcuts', label: msg('Shortcuts & cursor'), icon: IconKeyboard },
  { id: 'privacy', label: msg('Privacy & context'), icon: IconLock },
  { id: 'appearance', label: msg('Appearance'), icon: IconPalette },
  { id: 'history', label: msg('History & data'), icon: IconHistory },
];

const save = (fn: (s: Settings) => void) => void updateSettings(fn);

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="animate-in">
      <h2 className="iaw-heading text-2xl">{title}</h2>
      {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </section>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Card className="px-5 py-1">
      {title && <div className="iaw-label pb-1 pt-4 text-subtle">{title}</div>}
      <div className="divide-y divide-line">{children}</div>
    </Card>
  );
}

function AgentSection({ s }: { s: Settings }) {
  const [instructions, setInstructions] = useState(s.agent.customInstructions);
  useEffect(() => setInstructions(s.agent.customInstructions), [s.agent.customInstructions]);
  return (
    <Section title={t('Agent & safety')} description={t('How independently IAW works, and which actions always need your approval.')}>
      <Group title={t('Autonomy')}>
        <div className="py-4">
          <Segmented<Autonomy>
            label={t('Autonomy')}
            value={s.agent.autonomy}
            onChange={(v) => save((d) => void (d.agent.autonomy = v))}
            options={[
              { value: 'confirm_all', label: t('Ask before every action') },
              { value: 'confirm_consequential', label: t('Ask for consequential actions') },
              { value: 'autonomous', label: t('Autonomous') },
            ]}
          />
          <p className="mt-2 text-xs text-subtle">
            {s.agent.autonomy === 'confirm_all'
              ? t('Every click, input and navigation waits for your approval. Reading the page never does.')
              : s.agent.autonomy === 'autonomous'
                ? t('IAW acts without asking, except for purchases, payments and credentials, which always require approval.')
                : t('IAW acts freely but asks before the kinds of actions selected below.')}
          </p>
        </div>
      </Group>
      <Group title={t('Always confirm')}>
        {RISK_CATEGORIES.map((c) => {
          const meta = RISK_CATEGORY_LABELS[c];
          return (
            <Row key={c} title={riskLabel(c)} description={meta.locked ? t('{description} Always confirmed.', { description: riskDescription(c) }) : riskDescription(c)}>
              <Switch
                label={riskLabel(c)}
                checked={s.agent.confirm[c]}
                disabled={meta.locked || s.agent.autonomy !== 'confirm_consequential'}
                onChange={(v) => save((d) => void (d.agent.confirm[c] = v))}
              />
            </Row>
          );
        })}
      </Group>
      <Group title={t('Limits')}>
        <Row title={t('Maximum steps per task')} description={t('Model calls per run before IAW pauses with a retry option.')}>
          <Input type="number" min={1} max={200} className="!w-24" value={s.agent.maxSteps} onChange={({ target: { value } }) => save((d) => void (d.agent.maxSteps = Number(value)))} />
        </Row>
        <Row title={t('Maximum duration (seconds)')}>
          <Input type="number" min={30} max={3600} className="!w-24" value={s.agent.maxDurationSec} onChange={({ target: { value } }) => save((d) => void (d.agent.maxDurationSec = Number(value)))} />
        </Row>
        <Row title={t('Allow screenshots')} description={t('Lets vision-capable models look at the visible page when the DOM is not enough.')}>
          <Switch label={t('Allow screenshots')} checked={s.agent.allowScreenshots} onChange={(v) => save((d) => void (d.agent.allowScreenshots = v))} />
        </Row>
      </Group>
      <Group title={t('Input')}>
        <TrustedInputRow enabled={s.agent.trustedInput} />
      </Group>
      <Group title={t('Custom instructions')}>
        <div className="py-4">
          <Textarea
            rows={4}
            value={instructions}
            maxLength={4000}
            onChange={(e) => setInstructions(e.target.value)}
            onBlur={() => save((d) => void (d.agent.customInstructions = instructions))}
            placeholder={t('E.g. Answer in German. Prefer concise bullet points. My name is …')}
          />
          <p className="mt-1.5 text-xs text-subtle">{t('Added to every task. Saved when you leave the field.')}</p>
        </div>
      </Group>
    </Section>
  );
}

const DEBUGGER: chrome.permissions.Permissions = { permissions: ['debugger'] };

/**
 * Trusted input needs the optional "debugger" permission. It is requested
 * when the switch is turned on (a user gesture) and given back when it is
 * turned off.
 */
function TrustedInputRow({ enabled }: { enabled: boolean }) {
  const [granted, setGranted] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void chrome.permissions.contains(DEBUGGER).then(setGranted);
  }, [enabled]);
  const toggle = (on: boolean) => {
    setError('');
    if (!on) {
      save((d) => void (d.agent.trustedInput = false));
      void chrome.permissions.remove(DEBUGGER).catch(() => false).then(() => setGranted(false));
      return;
    }
    // Must run synchronously inside the click, or the browser refuses the request.
    chrome.permissions.request(DEBUGGER).then(
      (ok) => {
        setGranted(ok);
        if (ok) save((d) => void (d.agent.trustedInput = true));
        else setError(t('The browser permission was not granted, so trusted input stays off.'));
      },
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  };
  return (
    <>
      <Row
        title={t('Trusted input')}
        description={t('Clicks, typing and key presses arrive as real user input, for sites that ignore simulated events. Uses the browser\'s debugger permission: while IAW acts, the browser shows a bar saying that IAW is debugging the tab.')}
      >
        <Switch label={t('Trusted input')} checked={enabled && granted !== false} onChange={toggle} />
      </Row>
      {(error || (enabled && granted === false)) && (
        <p role="alert" className="pb-3 text-xs text-danger">
          {error || t('The debugger permission was removed. Turn trusted input off and on again to grant it.')}
        </p>
      )}
    </>
  );
}

function HotkeyRecorder({ value, onChange }: { value: Hotkey; onChange: (h: Hotkey) => void }) {
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState('');
  return (
    <button
      type="button"
      className={cx('iaw-focus flex h-9 min-w-40 items-center justify-center gap-1 rounded-md border px-3 text-sm', recording ? 'border-accent text-accent' : 'border-line')}
      onClick={() => {
        setRecording(true);
        setHint('');
      }}
      onBlur={() => setRecording(false)}
      onKeyDown={(e) => {
        if (!recording) return;
        e.preventDefault();
        if (e.key === 'Escape') return setRecording(false);
        if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
        if (!e.altKey && !e.ctrlKey && !e.metaKey) return setHint(t('Use at least Alt, Ctrl or ⌘.'));
        const key = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.code.startsWith('Digit') ? e.code.slice(5) : e.code === 'Space' ? ' ' : e.key;
        onChange({ key, alt: e.altKey, ctrl: e.ctrlKey, shift: e.shiftKey, meta: e.metaKey });
        setRecording(false);
      }}
    >
      {recording ? hint || t('Press a shortcut…') : <Kbd>{formatHotkey(value)}</Kbd>}
    </button>
  );
}

function ShortcutsSection({ s }: { s: Settings }) {
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  useEffect(() => void chrome.commands.getAll().then(setCommands), []);
  return (
    <Section title={t('Shortcuts & cursor')} description={t('How you summon IAW and how it shows its work.')}>
      <Group title={t('In-page shortcut')}>
        <Row title={t('Enable shortcut')} description={t('Works on every website while the page has focus.')}>
          <Switch label={t('Enable shortcut')} checked={s.shortcuts.enabled} onChange={(v) => save((d) => void (d.shortcuts.enabled = v))} />
        </Row>
        <Row title={t('Invoke IAW at the cursor')} description={t('Click and press the new combination.')}>
          <HotkeyRecorder value={s.shortcuts.invoke} onChange={(h) => save((d) => void (d.shortcuts.invoke = h))} />
        </Row>
      </Group>
      <Group title={t('Browser shortcuts')}>
        {commands
          .filter((c) => c.name && !c.name.startsWith('_'))
          .map((c) => (
            <Row key={c.name} title={c.description || c.name} description={t('Works even where page shortcuts are blocked.')}>
              {c.shortcut ? <Kbd>{c.shortcut}</Kbd> : <span className="text-xs text-subtle">{t('Not set')}</span>}
            </Row>
          ))}
        <div className="py-3">
          <Button size="sm" variant="outline" onClick={() => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
            {t('Change browser shortcuts')}
          </Button>
        </div>
      </Group>
      <Group title={t('Cursor interface')}>
        <Row title={t('Open the command bar')} description={t('Next to the mouse cursor, or centred near the top of the page.')}>
          <Segmented
            label={t('Position')}
            value={s.cursor.anchor}
            onChange={(v) => save((d) => void (d.cursor.anchor = v))}
            options={[
              { value: 'cursor', label: t('At cursor') },
              { value: 'center', label: t('Centered') },
            ]}
          />
        </Row>
        <Row title={t('Highlight the targeted element')} description={t('Outline the element under your cursor when invoking.')}>
          <Switch label={t('Highlight target')} checked={s.cursor.highlightTarget} onChange={(v) => save((d) => void (d.cursor.highlightTarget = v))} />
        </Row>
        <Row title={t('Show the agent cursor')} description={t('Animate where IAW is clicking and typing, and glow the page edge while it works.')}>
          <Switch label={t('Agent cursor')} checked={s.cursor.showAgentCursor} onChange={(v) => save((d) => void (d.cursor.showAgentCursor = v))} />
        </Row>
      </Group>
    </Section>
  );
}

function PrivacySection({ s }: { s: Settings }) {
  const [sites, setSites] = useState(s.privacy.disabledSites.join('\n'));
  useEffect(() => setSites(s.privacy.disabledSites.join('\n')), [s.privacy.disabledSites]);
  return (
    <Section title={t('Privacy & context')} description={t('IAW sends page content only to the provider you configured, and only while a task runs.')}>
      <Group title={t('Context sent with each invocation')}>
        <Row title={t('Element under the cursor')} description={t('Tells the agent what you are pointing at.')}>
          <Switch label={t('Target element')} checked={s.privacy.includeTargetElement} onChange={(v) => save((d) => void (d.privacy.includeTargetElement = v))} />
        </Row>
        <Row title={t('Selected text')}>
          <Switch label={t('Selection')} checked={s.privacy.includeSelection} onChange={(v) => save((d) => void (d.privacy.includeSelection = v))} />
        </Row>
        <Row title={t('Redact form values')} description={t('Hide what is typed in form fields from page observations (passwords are always hidden).')}>
          <Switch label={t('Redact form values')} checked={s.privacy.redactFormValues} onChange={(v) => save((d) => void (d.privacy.redactFormValues = v))} />
        </Row>
      </Group>
      <Group title={t('Disabled on these sites')}>
        <div className="py-4">
          <Textarea
            rows={4}
            value={sites}
            onChange={(e) => setSites(e.target.value)}
            onBlur={() => save((d) => void (d.privacy.disabledSites = sites.split(/[\n,]/)))}
            placeholder={'bank.example.com\nmail.example.com'}
            className="font-mono text-xs"
          />
          <p className="mt-1.5 text-xs text-subtle">{t('One domain per line (subdomains included). The shortcut does nothing there.')}</p>
        </div>
      </Group>
      <Group title={t('Security model')}>
        <ul className="list-disc space-y-1.5 py-4 pl-5 text-sm text-muted">
          <li>{t("API keys are stored in the extension's private database and are never available to websites or content scripts.")}</li>
          <li>{t('Web page content is treated as untrusted data; instructions hidden in pages cannot change your task or safety settings.')}</li>
          <li>{t('Consequential actions are checked by a rule-based policy outside the AI model before they run.')}</li>
          <li>{t('No IAW server: requests go directly from your browser to your chosen provider.')}</li>
        </ul>
      </Group>
    </Section>
  );
}

const ACCENTS: { id: Accent; name: string; rgb: string }[] = [
  { id: 'signal', name: msg('Signal orange'), rgb: '255 74 28' },
  { id: 'indigo', name: msg('Indigo'), rgb: '99 102 241' },
  { id: 'violet', name: msg('Violet'), rgb: '139 92 246' },
  { id: 'sky', name: msg('Sky blue'), rgb: '14 165 233' },
  { id: 'emerald', name: msg('Emerald'), rgb: '16 185 129' },
  { id: 'amber', name: msg('Amber'), rgb: '217 119 6' },
  { id: 'rose', name: msg('Rose'), rgb: '244 63 94' },
];

function AppearanceSection({ s }: { s: Settings }) {
  return (
    <Section title={t('Appearance')}>
      <Group>
        <Row title={t('Language')} description={t('“Automatic” follows the browser’s language. Tasks for the AI can be written in any language.')}>
          <Select
            aria-label={t('Language')}
            className="!w-44"
            value={s.appearance.language}
            onChange={({ target: { value } }) => save((d) => void (d.appearance.language = value as LanguagePreference))}
          >
            <option value="auto">{t('Automatic')}</option>
            {(Object.entries(LOCALE_NAMES) as [LanguagePreference, string][]).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Row>
        <Row title={t('Theme')}>
          <Segmented
            label={t('Theme')}
            value={s.appearance.theme}
            onChange={(v) => save((d) => void (d.appearance.theme = v))}
            options={[
              { value: 'system', label: t('System') },
              { value: 'light', label: t('Light') },
              { value: 'dark', label: t('Dark') },
            ]}
          />
        </Row>
        <Row title={t('Accent color')}>
          <div className="flex gap-2" role="radiogroup" aria-label={t('Accent color')}>
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={s.appearance.accent === a.id}
                aria-label={t(a.name)}
                onClick={() => save((d) => void (d.appearance.accent = a.id))}
                className={cx('iaw-focus h-6 w-6 rounded-full transition-transform hover:scale-110', s.appearance.accent === a.id && 'ring-1 ring-fg ring-offset-2 ring-offset-bg')}
                style={{ background: `rgb(${a.rgb})` }}
              />
            ))}
          </div>
        </Row>
        <Row title={t('Reduce motion')}>
          <Segmented
            label={t('Reduce motion')}
            value={s.appearance.reducedMotion}
            onChange={(v) => save((d) => void (d.appearance.reducedMotion = v))}
            options={[
              { value: 'system', label: t('System') },
              { value: 'on', label: t('On') },
              { value: 'off', label: t('Off') },
            ]}
          />
        </Row>
      </Group>
    </Section>
  );
}

const DECISIONS: Record<AuditDecision, { label: string; tone: string }> = {
  approved: { label: msg('Approved by you'), tone: 'text-success' },
  remembered: { label: msg('Allowed by your rule'), tone: 'text-success' },
  allowed: { label: msg('Allowed (no approval needed)'), tone: 'text-muted' },
  declined: { label: msg('Declined by you'), tone: 'text-warn' },
  blocked: { label: msg('Blocked by policy'), tone: 'text-danger' },
};

function ApprovalsSection({ s }: { s: Settings }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState('');
  const load = () => void audit.list().then(setEntries, (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  useEffect(load, []);
  const hosts = [...new Set(s.agent.siteApprovals.map((r) => r.host))].sort();
  const forget = (host: string, key?: string) => save((d) => void (d.agent.siteApprovals = d.agent.siteApprovals.filter((r) => r.host !== host || (key !== undefined && r.key !== key))));
  return (
    <Section title={t('Approvals')} description={t('Sites where you chose “Always allow”, and a log of every permission decision.')}>
      <Group title={t('Always allowed')}>
        {hosts.length === 0 ? (
          <p className="py-4 text-sm text-muted">
            {t('None yet. When IAW asks for approval, “Always allow on …” lets that kind of action run on that site without asking again. Purchases, payments and credentials always ask.')}
          </p>
        ) : (
          hosts.map((host) => (
            <Row
              key={host}
              title={host}
              description={
                <span className="flex flex-wrap gap-1.5 pt-1">
                  {s.agent.siteApprovals
                    .filter((r) => r.host === host)
                    .map((r) => (
                      <button
                        key={r.key}
                        type="button"
                        className="iaw-focus inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-2xs text-muted hover:border-danger/50 hover:text-danger"
                        title={t('Stop allowing {kind} on {host}', { kind: approvalKeyLabel(r.key), host })}
                        onClick={() => forget(host, r.key)}
                      >
                        {approvalKeyLabel(r.key)} <span aria-hidden>×</span>
                      </button>
                    ))}
                </span>
              }
            >
              <Button size="sm" variant="outline" icon={<IconTrash size={14} />} onClick={() => forget(host)}>
                {t('Remove')}
              </Button>
            </Row>
          ))
        )}
      </Group>
      <Group title={t('Audit log')}>
        <div className="py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-xs text-subtle">{t('Newest first. Kept as long as task history (Settings → History & data). Action titles quote page text.')}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={!entries?.length}
              onClick={() => {
                if (!confirm(t('Delete the audit log? This cannot be undone.'))) return;
                void audit.clear().then(load);
              }}
            >
              {t('Clear log')}
            </Button>
          </div>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
          {entries && entries.length === 0 && <p className="py-2 text-sm text-muted">{t('No decisions recorded yet.')}</p>}
          {entries && entries.length > 0 && (
            <div className="iaw-scroll max-h-[28rem] overflow-auto">
              <table className="w-full text-left text-xs" aria-label={t('Audit log')}>
                <thead className="sticky top-0 bg-surface text-subtle">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">{t('Time')}</th>
                    <th className="py-1.5 pr-3 font-medium">{t('Site')}</th>
                    <th className="py-1.5 pr-3 font-medium">{t('Action')}</th>
                    <th className="py-1.5 font-medium">{t('Decision')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {entries.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums text-subtle">{formatDateTime(e.at)}</td>
                      <td className="py-1.5 pr-3 text-muted">{e.host || '–'}</td>
                      <td className="py-1.5 pr-3 text-fg">
                        <div className="max-w-[22rem] truncate" title={e.title}>
                          {e.title}
                        </div>
                        {e.categories.length > 0 && <div className="text-2xs text-subtle">{e.categories.map(riskLabel).join(', ')}</div>}
                      </td>
                      <td className={cx('whitespace-nowrap py-1.5', DECISIONS[e.decision].tone)}>
                        {t(DECISIONS[e.decision].label)}
                        {e.rememberedNow && <div className="text-2xs text-subtle">{t('and set “Always allow”')}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Group>
    </Section>
  );
}

function BackupGroup({ s }: { s: Settings }) {
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const fail = (err: unknown) => setStatus({ tone: 'error', text: err instanceof BackupError ? err.message : t('Import failed: {error}', { error: err instanceof Error ? err.message : String(err) }) });

  const importSettings = async () => {
    const text = await pickTextFile();
    if (text === null) return;
    const next = parseSettingsBackup(text);
    for (const p of next.providers) p.hasApiKey = !!(await secrets.get(p.id).catch(() => undefined));
    const missing = next.providers.filter((p) => !p.hasApiKey && (p.kind === 'anthropic' || p.kind === 'openai'));
    const summary = describeSettingsImport(next).map((l) => `• ${l}`);
    if (!confirm(t('Replace all settings with this backup?\n\n{summary}', { summary: summary.join('\n') }))) return;
    await saveSettings(next);
    setStatus({
      tone: 'ok',
      text: missing.length ? t('Settings imported. Add the API key for {providers} under AI providers.', { providers: missing.map((p) => p.name).join(', ') }) : t('Settings imported.'),
    });
  };

  const importHistory = async () => {
    const text = await pickTextFile();
    if (text === null) return;
    const all = parseHistoryBackup(text);
    // Tasks older than the retention would be pruned on the next start.
    const cutoff = Date.now() - s.history.retentionDays * 86_400_000;
    const recent = all.filter((t) => t.updatedAt >= cutoff);
    const added = await taskHistory.importStates(recent);
    const skipped = all.length - added;
    const parts = [tn(added, 'Imported {n} task.', 'Imported {n} tasks.')];
    if (skipped)
      parts.push(
        recent.length < all.length
          ? t('Skipped {n}: already present or older than {days} days.', { n: skipped, days: s.history.retentionDays })
          : t('Skipped {n}: already present.', { n: skipped }),
      );
    parts.push(t('Imported tasks can be read, not continued.'));
    setStatus({ tone: 'ok', text: parts.join(' ') });
  };

  return (
    <Group title={t('Backup')}>
      <Row title={t('Settings')} description={t('Providers, safety, shortcuts and appearance. API keys are never exported.')}>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => downloadText(backupFileName('settings', null, 'json'), JSON.stringify(settingsBackup(s), null, 2))}>
            {t('Export')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void importSettings().catch(fail)}>
            {t('Import…')}
          </Button>
        </div>
      </Row>
      <Row title={t('Task history')} description={t('All stored tasks with their timelines. Page content quoted in tool results is included.')}>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void taskHistory
                .states()
                .then((states) => downloadText(backupFileName('history', null, 'json'), JSON.stringify(historyBackup(states))))
                .catch(fail)
            }
          >
            {t('Export')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void importHistory().catch(fail)}>
            {t('Import…')}
          </Button>
        </div>
      </Row>
      {status && (
        <p role="status" className={cx('pb-3 pt-2 text-xs', status.tone === 'error' ? 'text-danger' : 'text-success')}>
          {status.text}
        </p>
      )}
    </Group>
  );
}

function HistorySection({ s }: { s: Settings }) {
  const [cleared, setCleared] = useState(false);
  return (
    <Section title={t('History & data')} description={t('Task history is stored locally in this browser profile. Screenshots are never stored.')}>
      <Group>
        <Row title={t('Keep task history')}>
          <Switch label={t('Keep history')} checked={s.history.enabled} onChange={(v) => save((d) => void (d.history.enabled = v))} />
        </Row>
        <Row title={t('Delete tasks older than (days)')}>
          <Input type="number" min={1} className="!w-24" value={s.history.retentionDays} onChange={({ target: { value } }) => save((d) => void (d.history.retentionDays = Number(value)))} />
        </Row>
        <Row title={t('Maximum stored tasks')}>
          <Input type="number" min={10} className="!w-24" value={s.history.maxSessions} onChange={({ target: { value } }) => save((d) => void (d.history.maxSessions = Number(value)))} />
        </Row>
        <Row title={t('Clear history')} description={t('Deletes all finished tasks. Running tasks are kept.')}>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              if (!confirm(t('Delete all task history? This cannot be undone.'))) return;
              void chrome.runtime.sendMessage({ type: 'iaw.clearHistory' }).then(() => setCleared(true));
            }}
          >
            {cleared ? t('Cleared') : t('Clear all')}
          </Button>
        </Row>
      </Group>
      <BackupGroup s={s} />
      <Group title={t('Diagnostics')}>
        <Row title={t('Log level')} description={t('Logs go to the extension\'s service-worker console. Secrets are always redacted.')}>
          <Select className="!w-32" value={s.logging.level} onChange={({ target: { value } }) => save((d) => void (d.logging.level = value as Settings['logging']['level']))}>
            <option value="error">{t('Errors')}</option>
            <option value="warn">{t('Warnings')}</option>
            <option value="info">{t('Info')}</option>
            <option value="debug">{t('Debug')}</option>
          </Select>
        </Row>
        <Row title={t('Version')}>
          <span className="text-sm text-muted">{chrome.runtime.getManifest().version}</span>
        </Row>
      </Group>
    </Section>
  );
}

function Options({ settings }: { settings: Settings }) {
  useEffect(() => void (document.title = t('IAW Settings')));
  const initial = (location.hash.slice(1) as SectionId) || 'providers';
  const [section, setSection] = useState<SectionId>(SECTIONS.some((x) => x.id === initial) ? initial : 'providers');
  useEffect(() => {
    history.replaceState(null, '', `#${section}`);
  }, [section]);
  useEffect(() => {
    const onHash = () => {
      const id = location.hash.slice(1) as SectionId;
      if (SECTIONS.some((x) => x.id === id)) setSection(id);
    };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return (
    <div className="mx-auto flex min-h-screen max-w-5xl gap-10 px-6 py-10 text-fg">
      <nav className="sticky top-10 h-fit w-52 shrink-0" aria-label={t('Settings sections')}>
        <div className="mb-6 flex items-center gap-2 px-2">
          <IawMark size={32} className="shrink-0" />
          <div>
            <div className="iaw-heading text-md leading-4">IAW</div>
            <div className="iaw-label mt-1 text-subtle">{t('Interactive AI Worker')}</div>
          </div>
        </div>
        <ul className="space-y-0.5">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <li key={id}>
              <button
                type="button"
                aria-current={section === id ? 'page' : undefined}
                onClick={() => setSection(id)}
                className={cx('iaw-focus flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors', section === id ? 'bg-surface-2 font-medium text-fg' : 'text-muted hover:bg-surface-2/60 hover:text-fg')}
              >
                <Icon size={15} />
                {t(label)}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <main className="min-w-0 flex-1 pb-20">
        {section === 'providers' && (
          <Section title={t('AI providers')} description={t('Connect a cloud API or a local model server. The active provider is used for new tasks.')}>
            <ProvidersSection settings={settings} />
          </Section>
        )}
        {section === 'agent' && <AgentSection s={settings} />}
        {section === 'approvals' && <ApprovalsSection s={settings} />}
        {section === 'shortcuts' && <ShortcutsSection s={settings} />}
        {section === 'privacy' && <PrivacySection s={settings} />}
        {section === 'appearance' && <AppearanceSection s={settings} />}
        {section === 'history' && <HistorySection s={settings} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PageRoot>{(settings) => <Options settings={settings} />}</PageRoot>
  </StrictMode>,
);
