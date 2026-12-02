import type { ChatMessage, ContentPart } from '../providers/types';
import { OBSERVATION_TOOLS } from './toolDefs';

const STALE_NOTE = '[Earlier page observation omitted to save context – it is outdated. Observe again if you need it.]';

const textLength = (c: string | ContentPart[]) =>
  typeof c === 'string' ? c.length : c.reduce((n, p) => n + (p.type === 'text' ? p.text.length : 1000), 0);

/**
 * Produces the message list sent to the model:
 * - keeps only the latest `keepObservations` page observations in full,
 * - keeps only the most recent image,
 * - shrinks old tool outputs when the conversation exceeds `budgetChars`,
 * - repairs tool calls that never received a result (interrupted runs).
 */
export function prepareMessages(messages: ChatMessage[], opts: { keepObservations?: number; budgetChars?: number } = {}): ChatMessage[] {
  const keep = opts.keepObservations ?? 2;
  const budget = opts.budgetChars ?? 150_000;
  const out = repairToolResults(messages);

  let observations = 0;
  let imageSeen = false;
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i]!;
    if (m.role !== 'tool') continue;
    if (OBSERVATION_TOOLS.has(m.name)) {
      observations++;
      if (observations > keep) {
        out[i] = { ...m, content: STALE_NOTE };
        continue;
      }
    }
    if (Array.isArray(m.content) && m.content.some((p) => p.type === 'image')) {
      if (imageSeen) out[i] = { ...m, content: m.content.filter((p) => p.type !== 'image').concat({ type: 'text', text: '[older screenshot omitted]' }) };
      imageSeen = true;
    }
  }

  let total = out.reduce((n, m) => n + textLength(m.content), 0);
  for (let i = 0; i < out.length - 4 && total > budget; i++) {
    const m = out[i]!;
    if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > 600) {
      total -= m.content.length - 600;
      out[i] = { ...m, content: `${m.content.slice(0, 600)}\n[…truncated to save context]` };
    }
  }
  return out;
}

export function repairToolResults(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    out.push(m);
    if (m.role !== 'assistant' || !m.toolCalls?.length) continue;
    const answered = new Set<string>();
    let j = i + 1;
    while (j < messages.length && messages[j]!.role === 'tool') {
      const t = messages[j] as Extract<ChatMessage, { role: 'tool' }>;
      answered.add(t.toolCallId);
      out.push(t);
      j++;
    }
    for (const c of m.toolCalls) {
      if (!answered.has(c.id)) out.push({ role: 'tool', toolCallId: c.id, name: c.name, content: 'Not executed: the run was interrupted before this call.', isError: true });
    }
    i = j - 1;
  }
  return out;
}
