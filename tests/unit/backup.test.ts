import { describe, expect, it } from 'vitest';
import {
  BackupError,
  backupFileName,
  describeSettingsImport,
  historyBackup,
  parseHistoryBackup,
  parseSettingsBackup,
  settingsBackup,
  transcriptMarkdown,
} from '../../src/shared/backup';
import { createSessionState, type SessionState } from '../../src/shared/session';
import { normalizeSettings } from '../../src/shared/settings';

const settings = normalizeSettings({
  providers: [{ id: 'p1', kind: 'anthropic', name: 'Claude', hasApiKey: true }],
  activeProviderId: 'p1',
  agent: { autonomy: 'autonomous', confirm: { send: false }, siteApprovals: [{ host: 'intranet.example', key: 'submit' }] },
});

function task(patch: Partial<SessionState> = {}): SessionState {
  return {
    ...createSessionState({ id: 's1', title: 'Sign up', tabId: 7, url: 'https://example.com/form', createdAt: 1_700_000_000_000, providerName: 'Claude', model: 'm' }),
    status: 'completed',
    timeline: [
      { id: 'u', kind: 'user', at: 1_700_000_000_000, text: 'Fill the form' },
      { id: 't', kind: 'tool', at: 1_700_000_001_000, callId: 'c', name: 'click', title: 'Click button "Send"', args: { ref: 'e1' }, status: 'succeeded', risk: { level: 'high', categories: ['send'], reasons: ['x'] }, summary: 'Clicked', detail: 'has ``` fences' },
      { id: 'a', kind: 'assistant', at: 1_700_000_002_000, text: 'Done.\n# not a heading', streaming: false },
    ],
    plan: [{ text: 'Fill', status: 'done' }],
    usage: { inputTokens: 100, outputTokens: 10, cachedTokens: 40 },
    steps: 2,
    ...patch,
  };
}

describe('settings backup', () => {
  it('round-trips settings without claiming API keys', () => {
    const file = JSON.stringify(settingsBackup(settings, new Date('2026-12-17T00:00:00Z')));
    expect(file).not.toContain('"hasApiKey":true');
    const back = parseSettingsBackup(file);
    expect(back.providers.map((p) => [p.id, p.name, p.hasApiKey])).toEqual([['p1', 'Claude', false]]);
    expect(back.activeProviderId).toBe('p1');
    expect(back.agent.siteApprovals.map((r) => r.host)).toEqual(['intranet.example']);
  });

  it('normalizes imported settings and summarizes what changes', () => {
    const file = JSON.stringify({ format: 'iaw.settings', version: 1, settings: { agent: { autonomy: 'yolo', siteApprovals: [{ host: 'shop.example', key: 'purchase' }] } } });
    const s = parseSettingsBackup(file);
    expect(s.agent.autonomy).toBe('confirm_consequential');
    expect(s.agent.siteApprovals).toEqual([]);
    expect(describeSettingsImport(settings)).toEqual(['1 provider: Claude', 'Autonomy: Autonomous', 'No approval for: Sending messages', '“Always allow” on 1 site: intranet.example']);
  });

  it('refuses other files with a clear message', () => {
    expect(() => parseSettingsBackup('nope')).toThrow(new BackupError('The file is not valid JSON.'));
    expect(() => parseSettingsBackup('{"a":1}')).toThrow('This is not an IAW backup file.');
    expect(() => parseSettingsBackup(JSON.stringify(historyBackup([])))).toThrow('This is an IAW task history file. Import it there.');
    expect(() => parseSettingsBackup('{"format":"iaw.settings","version":99,"settings":{}}')).toThrow('newer version');
  });
});

describe('history backup', () => {
  it('round-trips finished tasks', () => {
    const back = parseHistoryBackup(JSON.stringify(historyBackup([task()])));
    expect(back).toHaveLength(1);
    expect(back[0]).toEqual({ ...task(), tabId: null });
  });

  it('imports tasks as finished and read-only, and drops what it cannot trust', () => {
    const running = task({
      id: 's2',
      status: 'awaiting_confirmation',
      pendingConfirmation: { id: 'r', itemId: 't', toolName: 'click', title: 'x', risk: { level: 'high', categories: ['send'], reasons: [] }, args: {} },
    });
    const raw = JSON.parse(JSON.stringify(historyBackup([running, task()]))) as { sessions: Record<string, unknown>[] };
    const timeline = raw.sessions[0]!.timeline as Record<string, unknown>[];
    timeline.push({ id: 'x', kind: 'script', text: 'evil' }, { id: 'y', kind: 'tool', status: 'executing', risk: { level: 'meh', categories: ['send', 'bogus'] } });
    raw.sessions.push({ id: 's1', timeline: [] }, { title: 'no id', timeline: [] }, 'junk' as unknown as Record<string, unknown>);
    const back = parseHistoryBackup(JSON.stringify(raw));
    expect(back.map((s) => s.id)).toEqual(['s2', 's1']);
    const s2 = back[0]!;
    expect([s2.status, s2.tabId, s2.pendingConfirmation]).toEqual(['cancelled', null, null]);
    expect(s2.timeline.map((i) => i.kind)).toEqual(['user', 'tool', 'assistant', 'tool']);
    const last = s2.timeline[3]!;
    expect(last.kind === 'tool' && [last.status, last.risk]).toEqual(['failed', { level: 'none', categories: ['send'], reasons: [] }]);
  });
});

describe('transcript', () => {
  it('renders a readable Markdown transcript that page text cannot restructure', () => {
    const md = transcriptMarkdown(task());
    expect(md).toContain('# Sign up\n');
    expect(md).toContain('- Status: Done');
    expect(md).toContain('- Usage: 100 input (40 cached) / 10 output tokens, 2 steps');
    expect(md).toContain('- [x] Fill');
    expect(md).toContain('### You · 2023-11-14 22:13:20 UTC\n\n> Fill the form');
    expect(md).toContain('- **Click button "Send"** (`click`, succeeded · risk: send): Clicked');
    // A fence longer than any run of backticks in the detail.
    expect(md).toContain('````\nhas ``` fences\n````');
    // Model text is quoted line by line, so it cannot add headings.
    expect(md).toContain('> Done.\n> # not a heading');
  });

  it('names files after the title and date', () => {
    const now = new Date('2026-12-17T10:00:00Z');
    expect(backupFileName('task', 'Bestellung prüfen: Größe 42!', 'md', now)).toBe('iaw-task-bestellung-prufen-grosse-42-2026-12-17.md');
    expect(backupFileName('settings', null, 'json', now)).toBe('iaw-settings-2026-12-17.json');
  });
});
