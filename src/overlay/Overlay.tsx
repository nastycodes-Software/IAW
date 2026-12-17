import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ContentBridge, OpenRequest, TargetInfo } from '../content/bridge';
import type { ClientMessage, RuntimeRequest } from '../shared/messages';
import { isActive, type InvocationContext } from '../shared/session';
import type { Settings } from '../shared/settings';
import { formatHotkey } from '../shared/settings';
import { msg, resolveLocale, setLocale, t } from '../shared/i18n';
import { Badge, IconButton, Kbd, cx } from '../ui/components';
import { useSessionClient, useThemeAttrs } from '../ui/hooks';
import { IconArrowUp, IconCrosshair, IconPanel, IconPaperclip, IconPlus, IconPointer, IconSettings, IconSpark, IconText, IconX } from '../ui/icons';
import { AttachmentChips, useAttachments } from '../ui/attachments';
import { ConfirmationCard, PlanView, StatusBar, Timeline } from '../ui/timeline';
import { placePanel, type Placement } from './position';

interface Props {
  bridge: ContentBridge;
  request: OpenRequest | null;
  onClose: () => void;
}

/** Quick actions; English source strings, translated where shown. A prompt ending in ": " is completed by the user. */
const SELECTION_ACTIONS = [
  { label: msg('Explain'), prompt: msg('Explain the selected text in simple terms.') },
  { label: msg('Summarize'), prompt: msg('Summarize the selected text in a few bullet points.') },
  { label: msg('Translate'), prompt: msg('Translate the selected text into English (or into German if it is already English).') },
  { label: msg('Improve'), prompt: msg('Rewrite the selected text to be clearer and more concise.') },
];
const PAGE_ACTIONS = [
  { label: msg('Summarize page'), prompt: msg('Summarize this page: key points, and anything I should act on.') },
  { label: msg('Find on page'), prompt: msg('Find on this page: ') },
  { label: msg('What can I do here?'), prompt: msg('Explain what this page is for and what I can do here.') },
];
const TARGET_ACTIONS = [
  { label: msg('Explain this'), prompt: msg('Explain the element I am pointing at.') },
  { label: msg('Use this'), prompt: msg('Interact with the element I am pointing at: ') },
];

function useBridgeSettings(bridge: ContentBridge): Settings {
  const [s, setS] = useState(bridge.settings());
  useEffect(() => bridge.onSettings(setS), [bridge]);
  setLocale(resolveLocale(s.appearance.language));
  return s;
}

function useRect(el: Element | undefined | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!el) {
      setRect(null);
      return;
    }
    let raf = 0;
    const tick = () => {
      setRect(el.isConnected ? el.getBoundingClientRect() : null);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [el]);
  return rect;
}

const sendRuntime = (msg: RuntimeRequest) => chrome.runtime.sendMessage(msg).catch(() => undefined);

export function Overlay({ bridge, request, onClose }: Props) {
  const settings = useBridgeSettings(bridge);
  const theme = useThemeAttrs(settings);
  const open = request !== null;
  const client = useSessionClient(open ? { type: 'subscribeTab' } : null);
  const { session } = client;

  const [text, setText] = useState('');
  const attachments = useAttachments();
  const [target, setTarget] = useState<TargetInfo | undefined>();
  const [selection, setSelection] = useState<string | undefined>();
  const [picking, setPicking] = useState(false);
  const [hoverTarget, setHoverTarget] = useState<TargetInfo | null>(null);
  const [showTask, setShowTask] = useState(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const [dragged, setDragged] = useState<{ left: number; top: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  // Reset on every invocation.
  useEffect(() => {
    if (!request) return;
    setText('');
    setTarget(request.target);
    setSelection(request.selection);
    setPicking(false);
    setDragged(null);
    setAnchor({ x: request.x, y: request.y });
    setShowTask(request.source === 'action');
  }, [request]);

  // Show the running task (if any) when the snapshot arrives.
  useEffect(() => {
    if (session && isActive(session.status)) setShowTask(true);
  }, [session?.id, session?.status]);

  const taskVisible = showTask && !!session;

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el || !open) return;
    const update = () => setPlacement(placePanel(anchor, { w: el.offsetWidth, h: el.offsetHeight }, { w: innerWidth, h: innerHeight }));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    addEventListener('resize', update);
    return () => {
      ro.disconnect();
      removeEventListener('resize', update);
    };
  }, [anchor, open, taskVisible]);

  useEffect(() => {
    if (open && !picking && !session?.pendingConfirmation) requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, [open, picking, taskVisible, session?.pendingConfirmation]);

  // Keep the timeline scrolled to the latest activity.
  useEffect(() => {
    const el = timelineRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.timeline, session?.pendingConfirmation]);

  // Element picking mode.
  useEffect(() => {
    if (!picking) return;
    const move = (e: PointerEvent) => setHoverTarget(bridge.targetAt(e.clientX, e.clientY));
    const clickCapture = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const t = bridge.targetAt(e.clientX, e.clientY);
      if (t) setTarget(t);
      setPicking(false);
      setHoverTarget(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPicking(false);
        setHoverTarget(null);
      }
    };
    addEventListener('pointermove', move, true);
    addEventListener('click', clickCapture, true);
    addEventListener('mousedown', clickCapture, true);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointermove', move, true);
      removeEventListener('click', clickCapture, true);
      removeEventListener('mousedown', clickCapture, true);
      removeEventListener('keydown', key, true);
    };
  }, [picking, bridge]);

  const highlightEl = picking ? hoverTarget?.el : settings.cursor.highlightTarget && !taskVisible ? target?.el : undefined;
  const highlightRect = useRect(highlightEl);

  const provider = settings.providers.find((p) => p.id === settings.activeProviderId);
  const busy = !!session && isActive(session.status);

  const submit = useCallback(
    (instruction: string) => {
      const value = instruction.trim();
      if (!value || attachments.reading) return;
      const context: InvocationContext = {
        url: location.href,
        title: document.title,
        ...(target ? { target: { ref: target.ref, description: target.description } } : {}),
        ...(selection ? { selection } : {}),
      };
      const followUp = taskVisible && session && !busy ? session.id : undefined;
      const msg: ClientMessage = {
        type: 'start',
        instruction: value,
        context,
        ...(followUp ? { sessionId: followUp } : {}),
        ...(attachments.files.length ? { files: attachments.files } : {}),
      };
      client.send(msg);
      setText('');
      attachments.clear();
      setShowTask(true);
      setTarget(undefined);
      setSelection(undefined);
    },
    [client, target, selection, taskVisible, session, busy, attachments],
  );

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy) submit(text);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Backspace' && !text) {
      if (selection) setSelection(undefined);
      else if (target) setTarget(undefined);
    }
  };

  // Escape anywhere in the panel closes it (the task keeps running in the background).
  const onPanelKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0 || !placement) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const origin = dragged ?? { left: placement.left, top: placement.top };
    const move = (ev: PointerEvent) => setDragged({ left: Math.max(0, Math.min(innerWidth - 120, origin.left + ev.clientX - startX)), top: Math.max(0, Math.min(innerHeight - 60, origin.top + ev.clientY - startY)) });
    const up = () => {
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', up, true);
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
  };

  const quickActions = useMemo(() => (selection ? SELECTION_ACTIONS : target ? TARGET_ACTIONS : PAGE_ACTIONS), [selection, target]);
  const hotkey = formatHotkey(settings.shortcuts.invoke, navigator.platform.toLowerCase().includes('mac'));

  if (!open) return null;
  const pos = dragged ?? placement;

  return (
    <div className="iaw-root" {...theme}>
      {highlightRect && (
        <div
          className="pointer-events-none fixed rounded-md transition-all duration-150 ease-spring"
          style={{
            left: highlightRect.left - 3,
            top: highlightRect.top - 3,
            width: highlightRect.width + 6,
            height: highlightRect.height + 6,
            boxShadow: `0 0 0 2px rgb(var(--iaw-accent)), 0 0 0 6px rgb(var(--iaw-accent) / 0.15)`,
            background: 'rgb(var(--iaw-accent) / 0.06)',
            zIndex: 2147483646,
          }}
        />
      )}
      {picking && (
        <div className="fixed left-1/2 top-4 z-[2147483647] -translate-x-1/2 animate-in iaw-label rounded-full bg-fg px-4 py-2 text-bg shadow-pop">
          {t('Click an element to target it')} · <span className="opacity-70">{t('Esc to cancel')}</span>
        </div>
      )}
      <div
        ref={panelRef}
        role="dialog"
        aria-label={t('IAW – Interactive AI Worker')}
        onKeyDown={onPanelKey}
        className={cx(
          'iaw-glass fixed flex w-[460px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-line shadow-pop transition-opacity duration-150',
          pos ? 'animate-in' : 'opacity-0',
          picking && 'pointer-events-none opacity-30',
        )}
        style={{ left: pos?.left ?? anchor.x, top: pos?.top ?? anchor.y, zIndex: 2147483647, transformOrigin: placement?.side === 'above' ? 'bottom left' : 'top left' }}
      >
        {taskVisible && session && (
          <>
            <div className="flex cursor-grab items-center gap-2 border-b border-line px-3 py-2 active:cursor-grabbing" onPointerDown={startDrag}>
              <IconSpark size={15} className="shrink-0 text-accent" />
              <div className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{session.title}</div>
              <IconButton label={t('New task')} size="xs" onClick={() => { client.send({ type: 'newSession' }); setShowTask(false); }}>
                <IconPlus size={14} />
              </IconButton>
              <IconButton label={t('Open in workspace')} size="xs" onClick={() => void sendRuntime({ type: 'iaw.openWorkspace', sessionId: session.id })}>
                <IconPanel size={14} />
              </IconButton>
              <IconButton label={t('Close (task keeps running)')} size="xs" onClick={onClose}>
                <IconX size={14} />
              </IconButton>
            </div>
            <div ref={timelineRef} className="iaw-scroll max-h-[min(420px,55vh)] space-y-3 overflow-y-auto px-3 py-3">
              <PlanView plan={session.plan} />
              <Timeline session={session} compact />
              {session.pendingConfirmation && (
                <ConfirmationCard
                  request={session.pendingConfirmation}
                  onAnswer={(approved, remember) => client.send({ type: 'confirm', sessionId: session.id, requestId: session.pendingConfirmation!.id, approved, remember })}
                />
              )}
            </div>
            <div className="border-t border-line px-3 py-2">
              <StatusBar session={session} onControl={(action) => client.send({ type: 'control', sessionId: session.id, action })} />
            </div>
          </>
        )}

        <div className={cx('flex flex-col gap-2 p-2.5', taskVisible && 'border-t border-line bg-surface-2/40')}>
          {(target || selection || attachments.files.length > 0) && (
            <div className="flex flex-wrap gap-1.5 px-1">
              <AttachmentChips files={attachments.files} onRemove={attachments.remove} />
              {target && (
                <Badge tone="accent" className="max-w-full">
                  <IconPointer size={11} />
                  <span className="max-w-[300px] truncate">{target.description}</span>
                  <button type="button" aria-label={t('Remove target')} className="ml-0.5 opacity-70 hover:opacity-100" onClick={() => setTarget(undefined)}>
                    <IconX size={10} />
                  </button>
                </Badge>
              )}
              {selection && (
                <Badge tone="accent" className="max-w-full">
                  <IconText size={11} />
                  <span className="max-w-[300px] truncate">“{selection}”</span>
                  <button type="button" aria-label={t('Remove selection')} className="ml-0.5 opacity-70 hover:opacity-100" onClick={() => setSelection(undefined)}>
                    <IconX size={10} />
                  </button>
                </Badge>
              )}
            </div>
          )}
          <div className="flex items-end gap-2">
            {!taskVisible && <IconSpark size={18} className="mb-2 ml-1 shrink-0 text-accent" />}
            <textarea
              ref={inputRef}
              value={text}
              rows={1}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={busy ? t('IAW is working… you can stop or pause it above') : taskVisible ? t('Follow up…') : t('Ask IAW to do anything on this page…')}
              disabled={busy}
              aria-label={t('Instruction')}
              className="iaw-scroll max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-md text-fg outline-none placeholder:text-subtle disabled:opacity-60"
              style={{ fieldSizing: 'content' } as React.CSSProperties}
            />
            <IconButton label={t('Pick an element')} size="sm" onClick={() => setPicking(true)} disabled={busy}>
              <IconCrosshair size={15} />
            </IconButton>
            <IconButton label={t('Attach files')} size="sm" onClick={attachments.pick} disabled={busy}>
              <IconPaperclip size={15} />
            </IconButton>
            <IconButton label={t('Run')} size="sm" variant="primary" disabled={!text.trim() || busy || attachments.reading} onClick={() => submit(text)}>
              <IconArrowUp size={15} />
            </IconButton>
          </div>
          {!taskVisible && (
            <div className="flex flex-wrap gap-1.5 px-1">
              {quickActions.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  className="iaw-focus h-6 rounded-full border border-line px-2.5 text-xs text-muted transition-colors hover:border-accent/50 hover:text-fg"
                  onClick={() => (a.prompt.endsWith(': ') ? (setText(t(a.prompt)), inputRef.current?.focus()) : submit(t(a.prompt)))}
                >
                  {t(a.label)}
                </button>
              ))}
            </div>
          )}
          {(attachments.error ?? client.error) && <div className="px-1 text-xs text-danger">{attachments.error ?? client.error}</div>}
          <div className="flex items-center gap-2 px-1 text-2xs text-subtle">
            {provider ? (
              <span className="truncate">
                {provider.name}
                {provider.defaultModel ? ` · ${provider.defaultModel}` : ` · ${t('no model selected')}`}
              </span>
            ) : (
              <button type="button" className="text-warn underline" onClick={() => void sendRuntime({ type: 'iaw.openOptions' })}>
                {t('Set up an AI provider')}
              </button>
            )}
            <span className="ml-auto hidden items-center gap-1 sm:flex">
              <Kbd>↵</Kbd> {t('run')} <Kbd>Esc</Kbd> {t('close')} <Kbd>{hotkey}</Kbd>
            </span>
            {!taskVisible && session && (
              <button type="button" className="underline-offset-2 hover:text-fg hover:underline" onClick={() => setShowTask(true)}>
                {t('Last task')}
              </button>
            )}
            <IconButton label={t('Settings')} size="xs" onClick={() => void sendRuntime({ type: 'iaw.openOptions' })}>
              <IconSettings size={12} />
            </IconButton>
          </div>
        </div>
      </div>
    </div>
  );
}
