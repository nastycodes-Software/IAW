import { isAbortError } from '../providers/http';
import type { ChatMessage, ContentPart, ModelClient, ToolCall, ToolSpec } from '../providers/types';
import type { ConfirmationRequest, InvocationContext, PlanStep, SessionEvent, SessionStatus, TimelineItem } from '../shared/session';
import type { ToolPreflight, ToolResult } from '../shared/tools';
import { prepareMessages } from './context';
import { wrapUntrusted } from './injection';
import { classifyToolCall, decide, type PolicyConfig, validateNavigationUrl } from './policy';
import { buildSystemPrompt, buildUserTurn } from './prompt';
import { ACTION_TOOLS, AGENT_TOOLS, BROWSER_TOOLS, PAGE_TOOLS, SCREENSHOT_TOOL, toolTitle } from './toolDefs';

/** Executes page and browser tools. Implemented by the extension background; faked in tests. */
export interface ToolHost {
  preflight(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolPreflight | undefined>;
  execute(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>;
}

export interface AgentConfig {
  model: string;
  temperature?: number;
  maxTokens?: number;
  maxSteps: number;
  maxDurationMs: number;
  policy: PolicyConfig;
  customInstructions?: string;
  allowScreenshots: boolean;
}

export interface AgentDeps {
  client: ModelClient;
  tools: ToolHost;
  config: AgentConfig;
  emit: (event: SessionEvent) => void;
  /** Resolves true when the user approves. Must reject/resolve false on abort. */
  confirm: (request: ConfirmationRequest, signal: AbortSignal) => Promise<boolean>;
  nonce?: string;
  idGen?: () => string;
  now?: () => number;
}

export interface AgentSnapshot {
  messages: ChatMessage[];
  nonce: string;
  knownHosts: string[];
}

const MAX_DETAIL = 6000;
const PLAN_STATUSES = new Set<PlanStep['status']>(['pending', 'in_progress', 'done', 'skipped', 'failed']);

export class AgentRuntime {
  private messages: ChatMessage[] = [];
  private status: SessionStatus = 'idle';
  private abort: AbortController | null = null;
  private pauseGate: { promise: Promise<void>; release: () => void } | null = null;
  private readonly nonce: string;
  private readonly knownHosts = new Set<string>();
  private readonly id: () => string;
  private readonly now: () => number;
  private running: Promise<void> | null = null;

  constructor(private readonly deps: AgentDeps, snapshot?: AgentSnapshot) {
    let n = 0;
    this.id = deps.idGen ?? (() => `${Date.now().toString(36)}-${(n++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    this.now = deps.now ?? Date.now;
    this.nonce = snapshot?.nonce ?? deps.nonce ?? Math.random().toString(36).slice(2, 10);
    if (snapshot) {
      this.messages = snapshot.messages;
      for (const h of snapshot.knownHosts) this.knownHosts.add(h);
    }
  }

  get currentStatus(): SessionStatus {
    return this.status;
  }

  get isBusy(): boolean {
    return this.running !== null;
  }

  snapshot(): AgentSnapshot {
    return { messages: this.messages, nonce: this.nonce, knownHosts: [...this.knownHosts] };
  }

  /** Tool catalogue for the current model capabilities. */
  toolSpecs(): ToolSpec[] {
    const tools = [...PAGE_TOOLS, ...BROWSER_TOOLS, ...AGENT_TOOLS];
    if (this.deps.config.allowScreenshots && this.deps.client.capabilities.vision) tools.push(SCREENSHOT_TOOL);
    return tools;
  }

  /** Starts a new user turn. Rejects if a run is already in progress. */
  run(instruction: string, context?: InvocationContext): Promise<void> {
    if (this.running) throw new Error('The agent is already working on a task.');
    if (context?.url) this.rememberHost(context.url);
    const userItem: TimelineItem = { id: this.id(), kind: 'user', at: this.now(), text: instruction, context };
    this.deps.emit({ type: 'item', item: userItem });
    this.messages.push({ role: 'user', content: buildUserTurn(instruction, context, (t, s) => wrapUntrusted(t, this.nonce, s)) });
    return this.start();
  }

  /** Continues after a failure (e.g. network error, step limit) with the existing conversation. */
  retry(): Promise<void> {
    if (this.running) throw new Error('The agent is already running.');
    if (this.messages.length === 0) throw new Error('Nothing to retry.');
    this.deps.emit({ type: 'item', item: { id: this.id(), kind: 'notice', at: this.now(), level: 'info', text: 'Retrying…' } });
    return this.start();
  }

  pause() {
    if (this.status !== 'running' || this.pauseGate) return;
    let release!: () => void;
    const promise = new Promise<void>((r) => (release = r));
    this.pauseGate = { promise, release };
    this.setStatus('paused');
  }

  resume() {
    if (!this.pauseGate) return;
    const gate = this.pauseGate;
    this.pauseGate = null;
    this.setStatus('running');
    gate.release();
  }

  cancel() {
    this.abort?.abort();
    if (this.pauseGate) {
      const gate = this.pauseGate;
      this.pauseGate = null;
      gate.release();
    }
  }

  private setStatus(status: SessionStatus, error?: string) {
    this.status = status;
    this.deps.emit({ type: 'status', status, ...(error ? { error } : {}) });
  }

  private start(): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    this.setStatus('running');
    this.running = this.loop(abort.signal)
      .then(
        (outcome) => {
          if (outcome === 'completed') this.setStatus('completed');
        },
        (err: unknown) => {
          if (abort.signal.aborted || isAbortError(err)) {
            this.deps.emit({ type: 'confirmation', request: null });
            this.setStatus('cancelled');
          } else {
            const message = err instanceof Error ? err.message : String(err);
            this.deps.emit({ type: 'item', item: { id: this.id(), kind: 'notice', at: this.now(), level: 'error', text: message } });
            this.setStatus('failed', message);
          }
        },
      )
      .finally(() => {
        this.running = null;
        this.abort = null;
      });
    return this.running;
  }

  private async gate(signal: AbortSignal) {
    while (this.pauseGate) await this.pauseGate.promise;
    if (signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
  }

  private async loop(signal: AbortSignal): Promise<'completed' | 'limit'> {
    const { config, client } = this.deps;
    const started = this.now();
    const system = buildSystemPrompt({
      nonce: this.nonce,
      customInstructions: config.customInstructions,
      canScreenshot: config.allowScreenshots && client.capabilities.vision,
    });
    for (let step = 1; step <= config.maxSteps; step++) {
      await this.gate(signal);
      if (this.now() - started > config.maxDurationMs) {
        return this.stopAtLimit(`Stopped after ${Math.round(config.maxDurationMs / 1000)} s (time limit). Retry to continue.`);
      }
      this.deps.emit({ type: 'step', steps: step });
      const { text, calls } = await this.callModel(system, signal);
      // Do not trust every provider to honour the abort signal.
      if (signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
      this.messages.push({ role: 'assistant', content: text, ...(calls.length ? { toolCalls: calls } : {}) });
      if (calls.length === 0) {
        if (!text.trim()) this.deps.emit({ type: 'item', item: { id: this.id(), kind: 'notice', at: this.now(), level: 'warn', text: 'The model returned an empty response.' } });
        return 'completed';
      }
      await this.runToolCalls(calls, signal);
    }
    return this.stopAtLimit(`Stopped after ${config.maxSteps} steps (step limit). Retry to continue.`);
  }

  private stopAtLimit(message: string): 'limit' {
    this.deps.emit({ type: 'item', item: { id: this.id(), kind: 'notice', at: this.now(), level: 'warn', text: message } });
    this.setStatus('failed', message);
    return 'limit';
  }

  private async callModel(system: string, signal: AbortSignal): Promise<{ text: string; calls: ToolCall[] }> {
    const { client, config } = this.deps;
    let item: Extract<TimelineItem, { kind: 'assistant' }> | null = null;
    let text = '';
    const calls: ToolCall[] = [];
    try {
      for await (const ev of client.stream({
        model: config.model,
        system,
        messages: prepareMessages(this.messages),
        tools: this.toolSpecs(),
        temperature: config.temperature,
        maxTokens: config.maxTokens,
        signal,
      })) {
        if (signal.aborted) break;
        if (ev.type === 'text') {
          if (!ev.delta) continue;
          text += ev.delta;
          if (!item) {
            item = { id: this.id(), kind: 'assistant', at: this.now(), text: ev.delta, streaming: true };
            this.deps.emit({ type: 'item', item });
          } else this.deps.emit({ type: 'delta', itemId: item.id, text: ev.delta });
        } else if (ev.type === 'tool_call') {
          calls.push({ ...ev.call, id: ev.call.id || this.id() });
        } else if (ev.usage) {
          this.deps.emit({ type: 'usage', inputTokens: ev.usage.inputTokens ?? 0, outputTokens: ev.usage.outputTokens ?? 0 });
        }
      }
    } finally {
      if (item) this.deps.emit({ type: 'item', item: { ...item, text, streaming: false } });
    }
    return { text, calls };
  }

  private async runToolCalls(calls: ToolCall[], signal: AbortSignal) {
    let declined = false;
    for (const call of calls) {
      if (declined) {
        this.pushToolResult(call, 'Skipped: the user declined a previous action in this batch.', true);
        continue;
      }
      await this.gate(signal);
      declined = !(await this.runToolCall(call, signal));
    }
  }

  /** Returns false when the user declined the call. */
  private async runToolCall(call: ToolCall, signal: AbortSignal): Promise<boolean> {
    const spec = this.toolSpecs().find((t) => t.name === call.name);
    const item: Extract<TimelineItem, { kind: 'tool' }> = {
      id: this.id(),
      kind: 'tool',
      at: this.now(),
      callId: call.id,
      name: call.name,
      title: toolTitle(call.name, call.arguments),
      args: call.arguments,
      status: 'proposed',
    };
    const update = (patch: Partial<typeof item>) => {
      Object.assign(item, patch);
      this.deps.emit({ type: 'item', item: { ...item } });
    };

    if (!spec) {
      update({ status: 'failed', summary: 'Unknown tool' });
      this.pushToolResult(call, `Unknown tool "${call.name}". Available: ${this.toolSpecs().map((t) => t.name).join(', ')}.`, true);
      return true;
    }
    if ('__invalid_json' in call.arguments) {
      update({ status: 'failed', summary: 'Invalid arguments' });
      this.pushToolResult(call, 'Your tool arguments were not valid JSON. Call the tool again with a valid JSON object.', true);
      return true;
    }
    if (call.name === 'update_plan') {
      const plan = parsePlan(call.arguments.steps);
      if (!plan) {
        update({ status: 'failed', summary: 'Invalid plan' });
        this.pushToolResult(call, 'Invalid plan: provide steps as [{"text": string, "status": "pending|in_progress|done|skipped|failed"}].', true);
        return true;
      }
      this.deps.emit({ type: 'plan', plan });
      update({ status: 'succeeded', summary: `${plan.filter((s) => s.status === 'done').length}/${plan.length} steps done` });
      this.pushToolResult(call, 'Plan updated.');
      return true;
    }
    if (call.name === 'navigate') {
      const err = validateNavigationUrl(String(call.arguments.url ?? ''));
      if (err) {
        update({ status: 'failed', summary: err });
        this.pushToolResult(call, err, true);
        return true;
      }
    }

    // Preflight: resolve the target element and gather risk facts.
    let preflight: ToolPreflight | undefined;
    if (ACTION_TOOLS.has(call.name) || typeof call.arguments.ref === 'string') {
      try {
        preflight = await this.deps.tools.preflight(call.name, call.arguments, signal);
      } catch (err) {
        if (signal.aborted) throw err;
        const message = err instanceof Error ? err.message : String(err);
        update({ status: 'failed', summary: message });
        this.pushToolResult(call, message, true);
        return true;
      }
    }
    if (preflight?.target) update({ title: toolTitle(call.name, call.arguments, preflight.target) });
    const risk = classifyToolCall({ tool: call.name, args: call.arguments, preflight, knownHosts: this.knownHosts });
    if (risk.level !== 'none') update({ risk });
    const decision = decide(call.name, risk, this.deps.config.policy);

    if (decision.kind === 'deny') {
      update({ status: 'denied', summary: decision.reason });
      this.pushToolResult(call, `Blocked by policy: ${decision.reason}`, true);
      return true;
    }
    if (decision.kind === 'confirm') {
      update({ status: 'awaiting_confirmation' });
      const request: ConfirmationRequest = {
        id: this.id(),
        itemId: item.id,
        toolName: call.name,
        title: item.title,
        target: preflight?.target,
        risk,
        args: call.arguments,
      };
      this.deps.emit({ type: 'confirmation', request });
      this.setStatus('awaiting_confirmation');
      let approved = false;
      try {
        approved = await this.deps.confirm(request, signal);
      } finally {
        this.deps.emit({ type: 'confirmation', request: null });
      }
      if (signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
      this.setStatus(this.pauseGate ? 'paused' : 'running');
      if (!approved) {
        update({ status: 'denied', summary: 'Declined by you' });
        this.pushToolResult(call, 'The user declined this action. Do not retry it or work around it. Ask the user how to proceed, or finish with what you have.', true);
        return false;
      }
    }

    update({ status: 'executing' });
    const t0 = this.now();
    let result: ToolResult;
    try {
      result = await this.deps.tools.execute(call.name, call.arguments, signal);
    } catch (err) {
      if (signal.aborted) throw err;
      result = { ok: false, output: err instanceof Error ? err.message : String(err), summary: 'Failed' };
    }
    if (result.navigated) {
      const urlMatch = /URL: (\S+)/.exec(result.output);
      if (urlMatch?.[1]) this.rememberHost(urlMatch[1]);
    }
    const wrapped = wrapUntrusted(result.output, this.nonce, call.name);
    update({
      status: result.ok ? 'succeeded' : 'failed',
      summary: result.summary,
      detail: result.output.length > MAX_DETAIL ? `${result.output.slice(0, MAX_DETAIL)}\n…` : result.output,
      durationMs: this.now() - t0,
    });
    const content: string | ContentPart[] = result.image
      ? [{ type: 'text', text: wrapped }, { type: 'image', mediaType: result.image.mediaType, data: result.image.data }]
      : wrapped;
    this.pushToolResult(call, content, !result.ok);
    return true;
  }

  private pushToolResult(call: ToolCall, content: string | ContentPart[], isError = false) {
    this.messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content, ...(isError ? { isError } : {}) });
  }

  private rememberHost(url: string) {
    try {
      this.knownHosts.add(new URL(url).hostname.replace(/^www\./, ''));
    } catch {
      /* ignore */
    }
  }
}

function parsePlan(raw: unknown): PlanStep[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 30) return null;
  const steps: PlanStep[] = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') return null;
    const { text, status } = s as { text?: unknown; status?: unknown };
    if (typeof text !== 'string' || !text.trim()) return null;
    steps.push({ text: text.trim().slice(0, 200), status: PLAN_STATUSES.has(status as PlanStep['status']) ? (status as PlanStep['status']) : 'pending' });
  }
  return steps;
}
