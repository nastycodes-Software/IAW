import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/styles.css';
import type { ClientMessage, RuntimeRequest } from '../shared/messages';
import { isActive, type SessionSummary } from '../shared/session';
import { formatHotkey, type Settings } from '../shared/settings';
import { updateSettings } from '../platform/settingsStore';
import { Badge, Button, IconButton, Kbd, Select, cx } from '../ui/components';
import { useSessionClient } from '../ui/hooks';
import { IconArrowUp, IconBack, IconDownload, IconGlobe, IconHistory, IconPaperclip, IconPlus, IconSettings, IconSpark, IconTrash, IawMark } from '../ui/icons';
import { AttachmentChips, useAttachments } from '../ui/attachments';
import { PageRoot } from '../ui/page';
import { downloadText } from '../ui/files';
import { backupFileName, transcriptMarkdown } from '../shared/backup';
import { ConfirmationCard, PlanView, statusLabel, StatusBar, Timeline } from '../ui/timeline';
import { getLocale, t } from '../shared/i18n';
import { tr } from '../ui/i18n';

const params = new URLSearchParams(location.search);
const fixedTab = params.get('tab') ? Number(params.get('tab')) : undefined;
const runtime = <T,>(msg: RuntimeRequest) => chrome.runtime.sendMessage(msg) as Promise<T>;

function useActiveTab(): chrome.tabs.Tab | null {
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  useEffect(() => {
    let windowId: number | undefined;
    const refresh = async () => {
      if (fixedTab !== undefined) {
        setTab(await chrome.tabs.get(fixedTab).catch(() => null));
        return;
      }
      const [t] = await chrome.tabs.query({ active: true, ...(windowId !== undefined ? { windowId } : { currentWindow: true }) });
      setTab(t ?? null);
    };
    void chrome.windows.getCurrent().then((w) => {
      windowId = w.id;
      void refresh();
    });
    const onActivated = (info: chrome.tabs.OnActivatedInfo) => {
      if (windowId === undefined || info.windowId === windowId) void refresh();
    };
    const onUpdated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (change.url || change.title || change.status === 'complete') void refresh();
      void id;
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);
  return tab;
}

function relTime(at: number): string {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return t('just now');
  if (s < 3600) return t('{n} min ago', { n: Math.floor(s / 60) });
  if (s < 86400) return t('{n} h ago', { n: Math.floor(s / 3600) });
  return new Date(at).toLocaleDateString(getLocale() === 'de' ? 'de-DE' : 'en-US');
}

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

function HistoryList({ onOpen, onBack }: { onOpen: (id: string) => void; onBack: () => void }) {
  const [items, setItems] = useState<SessionSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const load = useCallback(() => void runtime<SessionSummary[]>({ type: 'iaw.listSessions' }).then(setItems), []);
  useEffect(load, [load]);
  const filtered = (items ?? []).filter((s) => !query || `${s.title} ${s.url}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <IconButton label={t('Back')} onClick={onBack}>
          <IconBack size={15} />
        </IconButton>
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('Search history…')}
          className="iaw-focus h-8 flex-1 rounded-md bg-surface-2 px-2.5 text-sm text-fg placeholder:text-subtle"
        />
      </div>
      <div className="iaw-scroll min-h-0 flex-1 overflow-y-auto p-2">
        {items === null && <div className="p-4 text-sm text-subtle">{t('Loading…')}</div>}
        {items !== null && filtered.length === 0 && <div className="p-6 text-center text-sm text-subtle">{items.length ? t('No matches.') : t('No tasks yet.')}</div>}
        {filtered.map((s) => (
          <div key={s.id} className="group flex items-center gap-2 rounded-md px-2 py-2 hover:bg-surface-2">
            <button type="button" className="iaw-focus min-w-0 flex-1 rounded text-left" onClick={() => onOpen(s.id)}>
              <div className="truncate text-sm font-medium text-fg">{s.title}</div>
              <div className="flex items-center gap-1.5 text-xs text-subtle">
                <span className="truncate">{host(s.url) || t('unknown site')}</span>·<span>{relTime(s.updatedAt)}</span>
                {s.status !== 'completed' && <Badge tone={isActive(s.status) ? 'accent' : s.status === 'failed' ? 'danger' : 'neutral'}>{statusLabel(s.status)}</Badge>}
              </div>
            </button>
            <IconButton
              label={t('Delete task')}
              size="xs"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100"
              onClick={() => void runtime({ type: 'iaw.deleteSession', sessionId: s.id }).then(load)}
            >
              <IconTrash size={13} />
            </IconButton>
          </div>
        ))}
      </div>
    </div>
  );
}

function EmptyState({ settings, tab, onPrompt }: { settings: Settings; tab: chrome.tabs.Tab | null; onPrompt: (p: string) => void }) {
  const provider = settings.providers.find((p) => p.id === settings.activeProviderId);
  const hotkey = formatHotkey(settings.shortcuts.invoke);
  const scriptable = !!tab?.url && /^https?:/.test(tab.url);
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <IawMark size={48} className="mb-5" />
      <h1 className="iaw-heading text-2xl text-fg">
        {tr('What should IAW {do}', { do: <span className="font-serif font-normal italic text-accent">{t('do?')}</span> })}
      </h1>
      <p className="mt-1 max-w-[300px] text-sm text-muted">
        {scriptable
          ? tr('Describe a task for {site}. IAW reads the page, acts, and checks the result.', { site: <span className="font-medium text-fg">{host(tab!.url!)}</span> })
          : t('Describe a task for the current tab. IAW reads the page, acts, and checks the result.')}
      </p>
      {!provider && (
        <Button className="mt-5" variant="primary" onClick={() => void runtime({ type: 'iaw.openOptions' })}>
          {t('Set up an AI provider')}
        </Button>
      )}
      {provider && scriptable && (
        <div className="mt-6 flex w-full max-w-[320px] flex-col gap-1.5">
          {[t('Summarize this page'), t('Extract all links on this page as a table'), t('Fill out this form with test data, but do not submit it')].map((p) => (
            <button key={p} type="button" onClick={() => onPrompt(p)} className="iaw-focus rounded-md border border-line px-3 py-2 text-left text-sm text-muted transition-colors hover:border-accent/50 hover:text-fg">
              {p}
            </button>
          ))}
        </div>
      )}
      {!scriptable && tab && <p className="mt-4 text-xs text-warn">{t('This tab is a browser page – IAW can only operate on websites.')}</p>}
      <p className="mt-8 flex items-center gap-1.5 text-xs text-subtle">
        {tr('Tip: press {key} on any page to invoke IAW at your cursor.', { key: <Kbd>{hotkey}</Kbd> })}
      </p>
    </div>
  );
}

function Workspace({ settings }: { settings: Settings }) {
  useEffect(() => void (document.title = t('IAW Workspace')));
  const tab = useActiveTab();
  const [viewSession, setViewSession] = useState<string | null>(params.get('session'));
  const [showHistory, setShowHistory] = useState(false);
  const [text, setText] = useState('');
  const attachments = useAttachments();
  const timelineRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const subscription: ClientMessage | null = useMemo(
    () => (viewSession ? { type: 'subscribe', sessionId: viewSession } : tab?.id !== undefined ? { type: 'subscribeTab', tabId: tab.id } : null),
    [viewSession, tab?.id],
  );
  const client = useSessionClient(subscription);
  const { session } = client;
  const busy = !!session && isActive(session.status);

  useEffect(() => {
    const el = timelineRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.timeline, session?.pendingConfirmation, session?.plan]);

  const submit = () => {
    const value = text.trim();
    if (!value || busy || attachments.reading) return;
    const tabId = session?.tabId ?? tab?.id;
    client.send({
      type: 'start',
      instruction: value,
      tabId: tab?.id ?? tabId ?? undefined,
      context: tab?.url ? { url: tab.url, title: tab.title ?? '' } : undefined,
      ...(session ? { sessionId: session.id } : {}),
      ...(attachments.files.length ? { files: attachments.files } : {}),
    });
    setText('');
    attachments.clear();
    if (viewSession) setViewSession(null);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const newTask = () => {
    setViewSession(null);
    client.send({ type: 'newSession', tabId: tab?.id });
    inputRef.current?.focus();
  };

  const provider = settings.providers.find((p) => p.id === settings.activeProviderId);

  return (
    <div className="flex h-screen flex-col bg-bg text-fg">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <IconSpark size={16} className="shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="iaw-heading truncate text-md">{session && !showHistory ? session.title : 'IAW'}</div>
          {tab?.url && !showHistory && (
            <div className="flex items-center gap-1 truncate text-2xs text-subtle">
              <IconGlobe size={10} />
              {host(session?.url || tab.url)}
              {viewSession && <span> · {t('from history')}</span>}
            </div>
          )}
        </div>
        {session && !showHistory && session.timeline.length > 0 && (
          <IconButton label={t('Export transcript')} onClick={() => downloadText(backupFileName('task', session.title, 'md'), transcriptMarkdown(session), 'text/markdown')}>
            <IconDownload size={15} />
          </IconButton>
        )}
        <IconButton label={t('History')} onClick={() => setShowHistory((v) => !v)}>
          <IconHistory size={15} />
        </IconButton>
        <IconButton label={t('New task')} onClick={newTask}>
          <IconPlus size={15} />
        </IconButton>
        <IconButton label={t('Settings')} onClick={() => void runtime({ type: 'iaw.openOptions' })}>
          <IconSettings size={15} />
        </IconButton>
      </header>

      {showHistory ? (
        <HistoryList
          onBack={() => setShowHistory(false)}
          onOpen={(id) => {
            setViewSession(id);
            setShowHistory(false);
          }}
        />
      ) : (
        <>
          {session ? (
            <div ref={timelineRef} className="iaw-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              <PlanView plan={session.plan} />
              <Timeline session={session} />
              {session.pendingConfirmation && (
                <ConfirmationCard
                  request={session.pendingConfirmation}
                  onAnswer={(approved, remember) => client.send({ type: 'confirm', sessionId: session.id, requestId: session.pendingConfirmation!.id, approved, remember })}
                />
              )}
            </div>
          ) : (
            <EmptyState
              settings={settings}
              tab={tab}
              onPrompt={(p) => {
                setText(p);
                inputRef.current?.focus();
              }}
            />
          )}

          <footer className="border-t border-line bg-surface/60 p-3">
            {session && (
              <div className="mb-2 px-1">
                <StatusBar session={session} onControl={(action) => client.send({ type: 'control', sessionId: session.id, action })} />
                {session.usage.inputTokens + session.usage.outputTokens > 0 && (
                  <div className="mt-0.5 text-2xs tabular-nums text-subtle">
                    {session.providerName} · {session.model} ·{' '}
                    {session.usage.cachedTokens
                      ? t('{input} in ({cached} cached) / {output} out tokens', { input: session.usage.inputTokens, cached: session.usage.cachedTokens, output: session.usage.outputTokens })
                      : t('{input} in / {output} out tokens', { input: session.usage.inputTokens, output: session.usage.outputTokens })}
                  </div>
                )}
              </div>
            )}
            <div
              className={cx('rounded-lg border border-line bg-surface transition-colors focus-within:border-accent/60', busy && 'opacity-70')}
              onDragOver={(e) => {
                if (!busy && e.dataTransfer.types.includes('Files')) e.preventDefault();
              }}
              onDrop={(e) => {
                if (busy || !e.dataTransfer.files.length) return;
                e.preventDefault();
                attachments.add([...e.dataTransfer.files]);
              }}
            >
              {attachments.files.length > 0 && (
                <div className="flex flex-wrap gap-1 px-2 pt-2">
                  <AttachmentChips files={attachments.files} onRemove={attachments.remove} />
                </div>
              )}
              <textarea
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onKeyDown}
                rows={2}
                disabled={busy}
                aria-label={t('Instruction')}
                placeholder={busy ? t('IAW is working…') : session ? t('Follow up…') : t('Describe a task for this page…')}
                className="iaw-scroll block max-h-48 w-full resize-none bg-transparent px-3 py-2.5 text-sm text-fg outline-none placeholder:text-subtle"
                style={{ fieldSizing: 'content', minHeight: 56 } as React.CSSProperties}
              />
              <div className="flex items-center gap-2 px-2 pb-2">
                <Select
                  aria-label={t('AI provider')}
                  value={settings.activeProviderId ?? ''}
                  className="!h-7 !w-auto max-w-[220px] !border-transparent !bg-transparent !px-1 text-xs text-muted hover:!bg-surface-2"
                  onChange={({ target: { value } }) => void updateSettings((s) => void (s.activeProviderId = value))}
                >
                  {settings.providers.length === 0 && <option value="">{t('No provider')}</option>}
                  {settings.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.defaultModel || t('no model')}
                    </option>
                  ))}
                </Select>
                {(attachments.error ?? client.error) && <span className="truncate text-xs text-danger">{attachments.error ?? client.error}</span>}
                <IconButton label={t('Attach files')} className="ml-auto" disabled={busy} onClick={attachments.pick}>
                  <IconPaperclip size={15} />
                </IconButton>
                <IconButton label={t('Run')} variant="primary" disabled={!text.trim() || busy || !provider || attachments.reading} onClick={submit}>
                  <IconArrowUp size={15} />
                </IconButton>
              </div>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PageRoot>{(settings) => <Workspace settings={settings} />}</PageRoot>
  </StrictMode>,
);
