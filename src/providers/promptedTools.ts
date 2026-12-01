import { contentToText } from './http';
import type { ChatMessage, ChatRequest, ContentPart, ModelClient, StreamEvent, ToolCall, ToolSpec } from './types';

/**
 * Tool calling for models without a native tool API.
 *
 * Tools are described in the system prompt and the model replies with
 * `<tool_call>{"name": …, "arguments": …}</tool_call>` blocks, which are parsed
 * back into regular `tool_call` stream events. The agent runtime therefore
 * never needs to know which mode a provider uses.
 */

const OPEN = '<tool_call>';
const CLOSE = '</tool_call>';

export function describeToolsForPrompt(tools: ToolSpec[]): string {
  const lines = tools.map((t) => `- ${t.name}: ${t.description}\n  parameters: ${JSON.stringify(t.parameters)}`);
  return [
    '# Tool use',
    'You can call tools. To call a tool, write a block exactly like this (valid JSON, one call per block):',
    `${OPEN}{"name": "tool_name", "arguments": {"param": "value"}}${CLOSE}`,
    'You may emit several blocks in one reply. After the blocks, STOP and wait: results arrive in the next message as <tool_result> blocks.',
    'When no tool is needed, answer normally without any block.',
    '',
    'Available tools:',
    ...lines,
  ].join('\n');
}

export function parseToolCalls(text: string, startIndex = 0): { calls: ToolCall[]; visibleText: string } {
  const calls: ToolCall[] = [];
  const re = /<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g;
  let firstIdx = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (firstIdx < 0) firstIdx = m.index;
    const call = parseCallJson(m[1] ?? '', startIndex + calls.length);
    if (call) calls.push(call);
  }
  if (calls.length === 0) {
    // Some models ignore the tag and reply with a bare JSON object or fenced JSON.
    const bare = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    if (bare.startsWith('{') && /"name"\s*:/.test(bare) && /"arguments"\s*:/.test(bare)) {
      const call = parseCallJson(bare, startIndex);
      if (call) return { calls: [call], visibleText: '' };
    }
  }
  return { calls, visibleText: firstIdx >= 0 ? text.slice(0, firstIdx).trimEnd() : text };
}

function parseCallJson(raw: string, index: number): ToolCall | null {
  try {
    const v = JSON.parse(raw) as { name?: unknown; arguments?: unknown; parameters?: unknown };
    if (typeof v.name !== 'string') return null;
    const args = (v.arguments ?? v.parameters ?? {}) as unknown;
    return {
      id: `ptc_${index}_${Date.now().toString(36)}`,
      name: v.name,
      arguments: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {},
    };
  } catch {
    return null;
  }
}

export function toPromptedMessages(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const blocks = (m.toolCalls ?? []).map((c) => `${OPEN}${JSON.stringify({ name: c.name, arguments: c.arguments })}${CLOSE}`);
      out.push({ role: 'assistant', content: [m.content, ...blocks].filter(Boolean).join('\n') });
    } else if (m.role === 'tool') {
      const text = `<tool_result name="${m.name}"${m.isError ? ' error="true"' : ''}>\n${contentToText(m.content)}\n</tool_result>`;
      const images = Array.isArray(m.content) ? m.content.filter((p) => p.type === 'image') : [];
      const prev = out[out.length - 1];
      // Merge consecutive tool results into one user turn.
      if (prev && prev.role === 'user' && Array.isArray(prev.content) && prev.content[0]?.type === 'text' && prev.content[0].text.startsWith('<tool_result')) {
        prev.content.push({ type: 'text', text }, ...images);
      } else {
        const parts: ContentPart[] = [{ type: 'text', text }, ...images];
        out.push({ role: 'user', content: parts });
      }
    } else out.push(m);
  }
  return out;
}

/** Longest suffix of `s` that is a prefix of `token` (to avoid leaking partial tags while streaming). */
function partialTagSuffix(s: string, token: string): number {
  for (let n = Math.min(token.length - 1, s.length); n > 0; n--) {
    if (token.startsWith(s.slice(s.length - n))) return n;
  }
  return 0;
}

export function withPromptedTools(inner: ModelClient): ModelClient {
  return {
    capabilities: { ...inner.capabilities, toolCalling: true },
    listModels: (signal) => inner.listModels(signal),
    async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
      const tools = req.tools ?? [];
      const system = tools.length ? [req.system, describeToolsForPrompt(tools)].filter(Boolean).join('\n\n') : req.system;
      let full = '';
      let emitted = 0;
      let suppressed = false;
      let done: Extract<StreamEvent, { type: 'done' }> | undefined;
      for await (const ev of inner.stream({ ...req, system, tools: undefined, messages: toPromptedMessages(req.messages) })) {
        if (ev.type === 'text') {
          full += ev.delta;
          if (suppressed) continue;
          const tagAt = full.indexOf(OPEN, emitted);
          if (tagAt >= 0) {
            suppressed = true;
            if (tagAt > emitted) yield { type: 'text', delta: full.slice(emitted, tagAt) };
            emitted = tagAt;
            continue;
          }
          const safeEnd = full.length - partialTagSuffix(full, OPEN);
          if (safeEnd > emitted) {
            yield { type: 'text', delta: full.slice(emitted, safeEnd) };
            emitted = safeEnd;
          }
        } else if (ev.type === 'tool_call') {
          yield ev; // inner client unexpectedly produced a native call: pass through
        } else done = ev;
      }
      const { calls, visibleText } = parseToolCalls(full);
      if (!suppressed && calls.length === 0 && visibleText.length > emitted) yield { type: 'text', delta: visibleText.slice(emitted) };
      for (const call of calls) yield { type: 'tool_call', call };
      yield { type: 'done', stopReason: calls.length ? 'tool_calls' : (done?.stopReason ?? 'end'), usage: done?.usage };
    },
  };
}
