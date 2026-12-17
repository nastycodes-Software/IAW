import { useEffect, useRef, useState, type ComponentType, type MouseEvent as ReactMouseEvent } from 'react';
import type { ConfirmationRequest, PlanStep, RiskAssessment, SessionState, SessionStatus, TimelineItem, ToolStatus } from '../shared/session';
import { approvalKeyLabel, riskLabel, riskShortLabel } from '../shared/settings';
import { msg, t } from '../shared/i18n';
import { Badge, Button, IconButton, Spinner, cx } from './components';
import {
  IconAlert,
  IconBack,
  IconCamera,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconEye,
  IconGlobe,
  IconHand,
  IconInfo,
  IconKeyboard,
  IconList,
  IconPause,
  IconPlay,
  IconPointer,
  IconRetry,
  IconScroll,
  IconSearch,
  IconShield,
  IconStop,
  IconText,
  IconToggle,
  IconType,
  IconUpload,
  IconX,
} from './icons';
import { useElapsed } from './hooks';
import { AttachmentChips } from './attachments';
import { Markdown } from './markdown';

const TOOL_ICONS: Record<string, ComponentType<{ size?: number; className?: string }>> = {
  get_page: IconEye,
  find: IconSearch,
  read_text: IconText,
  click: IconPointer,
  type_text: IconType,
  press_key: IconKeyboard,
  select_option: IconList,
  set_checked: IconToggle,
  hover: IconHand,
  upload_file: IconUpload,
  scroll: IconScroll,
  wait_for: IconClock,
  get_selection: IconText,
  navigate: IconGlobe,
  go_back: IconBack,
  screenshot: IconCamera,
  update_plan: IconList,
};

const STATUS_TEXT: Record<SessionStatus, string> = {
  idle: msg('Ready'),
  running: msg('Working'),
  paused: msg('Paused'),
  awaiting_confirmation: msg('Needs your approval'),
  completed: msg('Done'),
  failed: msg('Stopped with an error'),
  cancelled: msg('Cancelled'),
};

export const statusLabel = (s: SessionStatus) => t(STATUS_TEXT[s]);

function ToolStatusIcon({ status }: { status: ToolStatus }) {
  switch (status) {
    case 'executing':
      return <Spinner size={13} />;
    case 'succeeded':
      return <IconCheck size={13} className="text-success" />;
    case 'failed':
      return <IconX size={13} className="text-danger" />;
    case 'denied':
      return <IconStop size={12} className="text-subtle" />;
    case 'awaiting_confirmation':
      return <IconShield size={13} className="animate-pulse text-warn" />;
    default:
      return <span className="block h-1.5 w-1.5 rounded-full bg-subtle" />;
  }
}

function riskTone(r?: RiskAssessment) {
  return r?.level === 'critical' ? 'danger' : r?.level === 'high' ? 'warn' : 'neutral';
}

function ToolRow({ item, compact }: { item: Extract<TimelineItem, { kind: 'tool' }>; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const Icon = TOOL_ICONS[item.name] ?? IconInfo;
  const consequential = item.risk && item.risk.categories.length > 0;
  return (
    <div className={cx('group rounded-md transition-colors', open && 'bg-surface-2')}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="iaw-focus flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-surface-2"
      >
        <Icon size={14} className={cx('shrink-0', item.status === 'executing' ? 'text-accent' : 'text-subtle')} />
        <span className={cx('min-w-0 flex-1 truncate text-sm', item.status === 'executing' ? 'iaw-shimmer font-medium' : item.status === 'denied' ? 'text-subtle line-through' : 'text-muted')}>
          {item.title}
        </span>
        {consequential && !compact && (
          <Badge tone={riskTone(item.risk)} title={item.approvedByRule ? t('Allowed by your rule for {host}', { host: item.approvedByRule }) : undefined}>
            <IconShield size={10} />
            {item.risk!.categories.map(riskShortLabel).join(', ')}
          </Badge>
        )}
        {item.summary && !compact && item.status !== 'executing' && <span className="hidden max-w-[40%] truncate text-xs text-subtle sm:inline">{item.summary}</span>}
        <ToolStatusIcon status={item.status} />
        <IconChevronRight size={12} className={cx('shrink-0 text-subtle transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="animate-in space-y-2 px-2 pb-2 pl-8 text-xs">
          {item.summary && <div className="text-muted">{item.summary}</div>}
          {item.risk && item.risk.reasons.length > 0 && <div className="text-warn">{t('Safety: {reasons}', { reasons: item.risk.reasons.join(' · ') })}</div>}
          {item.approvedByRule && <div className="text-muted">{t('Allowed without asking by your rule for {host} (Settings → Approvals).', { host: item.approvedByRule })}</div>}
          {Object.keys(item.args).length > 0 && (
            <pre className="iaw-scroll max-h-32 overflow-auto rounded bg-surface-3/60 p-2 font-mono text-2xs text-muted">{JSON.stringify(item.args, null, 2)}</pre>
          )}
          {item.detail && <pre className="iaw-scroll max-h-56 overflow-auto whitespace-pre-wrap rounded bg-surface-3/60 p-2 font-mono text-2xs text-muted">{item.detail}</pre>}
          {item.durationMs !== undefined && <div className="text-subtle">{t('{ms} ms', { ms: item.durationMs })}</div>}
        </div>
      )}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <IconButton
      label={done ? t('Copied') : t('Copy answer')}
      size="xs"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      {done ? <IconCheck size={12} /> : <IconCopy size={12} />}
    </IconButton>
  );
}

function TimelineEntry({ item, compact, isLastAssistant }: { item: TimelineItem; compact: boolean; isLastAssistant: boolean }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="flex justify-end">
          <div className="max-w-[88%] rounded-lg rounded-br-sm bg-accent/10 px-3 py-2 text-sm text-fg">
            <div className="whitespace-pre-wrap break-words">{item.text}</div>
            {(item.context?.target || item.context?.selection || item.context?.files?.length) && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                <AttachmentChips files={item.context.files ?? []} />
                {item.context.target && (
                  <Badge tone="accent">
                    <IconPointer size={10} />
                    <span className="max-w-[200px] truncate">{item.context.target.description}</span>
                  </Badge>
                )}
                {item.context.selection && (
                  <Badge tone="accent">
                    <IconText size={10} />
                    <span className="max-w-[200px] truncate">“{item.context.selection}”</span>
                  </Badge>
                )}
              </div>
            )}
          </div>
        </div>
      );
    case 'assistant':
      return (
        <div className={cx('group relative text-sm text-fg', !isLastAssistant && 'text-muted')}>
          <Markdown text={item.text} />
          {item.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-accent align-baseline" />}
          {!item.streaming && isLastAssistant && item.text.length > 40 && (
            <div className="absolute -right-1 -top-1 opacity-0 transition-opacity group-hover:opacity-100">
              <CopyButton text={item.text} />
            </div>
          )}
        </div>
      );
    case 'tool':
      return <ToolRow item={item} compact={compact} />;
    case 'notice':
      return (
        <div
          role={item.level === 'error' ? 'alert' : 'status'}
          className={cx(
            'flex items-start gap-2 rounded-md px-2.5 py-2 text-xs',
            item.level === 'error' ? 'bg-danger/10 text-danger' : item.level === 'warn' ? 'bg-warn/10 text-warn' : 'bg-surface-2 text-muted',
          )}
        >
          {item.level === 'info' ? <IconInfo size={14} className="mt-px shrink-0" /> : <IconAlert size={14} className="mt-px shrink-0" />}
          <span className="break-words">{item.text}</span>
        </div>
      );
  }
}

export function Timeline({ session, compact = false }: { session: SessionState; compact?: boolean }) {
  const lastAssistant = [...session.timeline].reverse().find((i) => i.kind === 'assistant')?.id;
  // Group consecutive tool rows so they read as one activity block.
  const groups: TimelineItem[][] = [];
  for (const item of session.timeline) {
    const last = groups[groups.length - 1];
    if (item.kind === 'tool' && last && last[0]!.kind === 'tool') last.push(item);
    else groups.push([item]);
  }
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) =>
        g[0]!.kind === 'tool' ? (
          <div key={g[0]!.id} className="-mx-1 flex flex-col gap-px border-l-2 border-line/70 pl-1">
            {g.map((item) => (
              <TimelineEntry key={item.id} item={item} compact={compact} isLastAssistant={false} />
            ))}
          </div>
        ) : (
          <TimelineEntry key={g[0]!.id} item={g[0]!} compact={compact} isLastAssistant={g[0]!.id === lastAssistant} />
        ),
      )}
    </div>
  );
}

export function PlanView({ plan }: { plan: PlanStep[] }) {
  if (!plan.length) return null;
  const done = plan.filter((s) => s.status === 'done').length;
  return (
    <div className="rounded-lg border border-line bg-surface-2/50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="iaw-label text-subtle">{t('Plan')}</span>
        <span className="text-xs text-subtle">
          {done}/{plan.length}
        </span>
      </div>
      <div className="mb-2 h-1 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-spring" style={{ width: `${(done / plan.length) * 100}%` }} />
      </div>
      <ol className="space-y-1">
        {plan.map((s, i) => (
          <li key={i} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
              {s.status === 'done' ? (
                <IconCheck size={13} className="text-success" />
              ) : s.status === 'in_progress' ? (
                <Spinner size={12} />
              ) : s.status === 'failed' ? (
                <IconX size={13} className="text-danger" />
              ) : (
                <span className={cx('h-1.5 w-1.5 rounded-full', s.status === 'skipped' ? 'bg-line' : 'bg-subtle')} />
              )}
            </span>
            <span className={cx(s.status === 'done' || s.status === 'skipped' ? 'text-subtle' : s.status === 'in_progress' ? 'font-medium text-fg' : 'text-muted', s.status === 'skipped' && 'line-through')}>
              {s.text}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Only genuine user clicks may approve actions (defence against synthetic events). */
const trusted = (fn: () => void) => (e: ReactMouseEvent) => {
  if (!e.nativeEvent.isTrusted) return;
  fn();
};

export function ConfirmationCard({ request, onAnswer }: { request: ConfirmationRequest; onAnswer: (approved: boolean, remember?: boolean) => void }) {
  const critical = request.risk.level === 'critical';
  const declineRef = useRef<HTMLButtonElement>(null);
  useEffect(() => declineRef.current?.focus({ preventScroll: true }), [request.id]);
  const text = typeof request.args.text === 'string' ? request.args.text : typeof request.args.url === 'string' ? request.args.url : null;
  return (
    <div role="alertdialog" aria-label={t('Approve action')} className={cx('animate-in rounded-lg border p-3', critical ? 'border-danger/40 bg-danger/5' : 'border-warn/40 bg-warn/5')}>
      <div className="flex items-start gap-2.5">
        <IconShield size={18} className={cx('mt-0.5 shrink-0', critical ? 'text-danger' : 'text-warn')} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-fg">{t('IAW wants to: {action}', { action: request.title })}</div>
          {request.target && <div className="mt-0.5 truncate text-xs text-muted">{t('Target: {target}', { target: request.target })}</div>}
          {text && <div className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-surface-3/60 px-2 py-1 font-mono text-xs text-fg iaw-scroll">{text}</div>}
          <div className="mt-2 flex flex-wrap gap-1">
            {request.risk.categories.map((c) => (
              <Badge key={c} tone={critical ? 'danger' : 'warn'}>
                {riskLabel(c)}
              </Badge>
            ))}
          </div>
          {request.risk.reasons.length > 0 && <div className="mt-1.5 text-xs text-subtle">{request.risk.reasons.join(' · ')}</div>}
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant={critical ? 'danger' : 'primary'} onClick={trusted(() => onAnswer(true))} icon={<IconCheck size={14} />}>
              {t('Approve')}
            </Button>
            {request.rememberable && (
              <Button
                size="sm"
                variant="outline"
                onClick={trusted(() => onAnswer(true, true))}
                title={t('Approve, and from now on allow {kinds} on {host} without asking. Undo in Settings → Approvals.', {
                  kinds: request.rememberable.keys.map((k) => approvalKeyLabel(k)).join(', '),
                  host: request.rememberable.host,
                })}
              >
                {t('Always allow on {host}', { host: request.rememberable.host })}
              </Button>
            )}
            <Button ref={declineRef} size="sm" variant="outline" onClick={trusted(() => onAnswer(false))} icon={<IconX size={14} />}>
              {t('Decline')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function StatusBar({ session, onControl }: { session: SessionState; onControl: (a: 'pause' | 'resume' | 'cancel' | 'retry') => void }) {
  const s = session.status;
  const running = s === 'running' || s === 'awaiting_confirmation';
  const lastUser = [...session.timeline].reverse().find((i) => i.kind === 'user');
  const elapsed = useElapsed(lastUser?.at, running || s === 'paused');
  return (
    <div className="flex items-center gap-2">
      <span className="relative flex h-2 w-2">
        {running && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />}
        <span
          className={cx(
            'relative inline-flex h-2 w-2 rounded-full',
            running ? 'bg-accent' : s === 'paused' ? 'bg-warn' : s === 'completed' ? 'bg-success' : s === 'failed' ? 'bg-danger' : 'bg-subtle',
          )}
        />
      </span>
      <span className="text-xs font-medium text-muted">{statusLabel(s)}</span>
      {(running || s === 'paused') && (
        <span className="text-xs tabular-nums text-subtle">
          {t('{elapsed} · step {n}', { elapsed, n: session.steps })}
        </span>
      )}
      <div className="ml-auto flex items-center gap-0.5">
        {s === 'running' && (
          <IconButton label={t('Pause')} size="xs" onClick={() => onControl('pause')}>
            <IconPause size={13} />
          </IconButton>
        )}
        {s === 'paused' && (
          <IconButton label={t('Resume')} size="xs" onClick={() => onControl('resume')}>
            <IconPlay size={13} />
          </IconButton>
        )}
        {(running || s === 'paused') && (
          <IconButton label={t('Stop')} size="xs" onClick={() => onControl('cancel')}>
            <IconStop size={12} />
          </IconButton>
        )}
        {(s === 'failed' || s === 'cancelled') && (
          <Button size="xs" variant="ghost" icon={<IconRetry size={12} />} onClick={() => onControl('retry')}>
            {t('Retry')}
          </Button>
        )}
      </div>
    </div>
  );
}
