/**
 * Test server: serves fixture pages and an OpenAI-compatible mock model.
 *
 * The mock model is a small deterministic "agent brain": it reads the
 * conversation (including real page snapshots produced by the extension) and
 * decides the next tool calls. This exercises the full production pipeline –
 * provider adapter, streaming, runtime, permission gate, content tools and
 * verification – without a real LLM.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface OAMessage {
  role: string;
  content: string | null | { type: string; text?: string }[];
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}

export interface MockServer {
  url: string;
  requests: { messages: OAMessage[]; tools?: unknown[] }[];
  close: () => Promise<void>;
}

const text = (m: OAMessage | undefined) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m!.content.map((p) => p.text ?? '').join('\n') : '');

function refOf(snapshot: string, role: string, name: string): string {
  const re = new RegExp(`\\[((?:t\\d+\\.)?(?:f\\d+\\.)?e\\d+)\\] ${role} "${name}`);
  const m = re.exec(snapshot);
  if (!m) throw new Error(`mock brain: no ${role} "${name}" in snapshot:\n${snapshot.slice(0, 3000)}`);
  return m[1]!;
}

type Call = { name: string; arguments: Record<string, unknown> };
type Reply = { text?: string; calls?: Call[] };

function brain(messages: OAMessage[]): Reply {
  const firstUser = text(messages.find((m) => m.role === 'user')).toLowerCase();
  const toolMsgs = messages.filter((m) => m.role === 'tool');
  const last = toolMsgs.at(-1);
  const lastText = text(last);
  const lastAssistantCalls = [...messages].reverse().find((m) => m.role === 'assistant' && m.tool_calls?.length)?.tool_calls ?? [];
  const lastCallNames = lastAssistantCalls.map((c) => c.function.name);
  const step = messages.filter((m) => m.role === 'assistant').length;

  if (firstUser.includes('signup form')) {
    if (step === 0) return { text: "I'll look at the form first.", calls: [{ name: 'update_plan', arguments: { steps: [{ text: 'Inspect form', status: 'in_progress' }, { text: 'Fill fields', status: 'pending' }, { text: 'Submit and verify', status: 'pending' }] } }, { name: 'get_page', arguments: {} }] };
    if (lastCallNames.includes('get_page') && step === 1) {
      return {
        calls: [
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Full name'), text: 'Ada Lovelace' } },
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Email'), text: 'ada@example.com' } },
          { name: 'select_option', arguments: { ref: refOf(lastText, 'combobox', 'Country'), option: 'Germany' } },
          { name: 'set_checked', arguments: { ref: refOf(lastText, 'checkbox', 'Subscribe to newsletter'), checked: true } },
          { name: 'get_page', arguments: {} },
        ],
      };
    }
    if (lastCallNames.includes('set_checked')) return { calls: [{ name: 'click', arguments: { ref: refOf(lastText, 'button', 'Create account') } }] };
    if (lastCallNames.includes('click')) {
      // Declined: close the plan with the submit step skipped, then answer.
      if (/declined/i.test(lastText)) return { calls: [{ name: 'update_plan', arguments: { steps: [{ text: 'Inspect form', status: 'done' }, { text: 'Fill fields', status: 'done' }, { text: 'Submit and verify', status: 'skipped' }] } }] };
      return { calls: [{ name: 'read_text', arguments: {} }] };
    }
    // A well-behaved model closes its plan before answering (open steps send it back to work).
    if (lastCallNames.includes('read_text')) {
      return { calls: [{ name: 'update_plan', arguments: { steps: [{ text: 'Inspect form', status: 'done' }, { text: 'Fill fields', status: 'done' }, { text: 'Submit and verify', status: 'done' }] } }] };
    }
    if (lastCallNames.length === 1 && lastCallNames[0] === 'update_plan') {
      if (/declined/i.test(text(toolMsgs.at(-2)))) return { text: 'Understood – I filled the form but did **not** submit it.' };
      const read = text(toolMsgs.at(-2));
      const line = read.split('\n').find((l) => l.includes('Thanks')) ?? '(no confirmation found)';
      return { text: `Submitted. The page confirms: ${line.trim()}` };
    }
  }

  if (firstUser.includes('embedded checkout')) {
    const all = toolMsgs.map(text).join('\n');
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) {
      return {
        calls: [
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Promo code'), text: 'SPRING' } },
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Card holder'), text: 'Ada Lovelace' } },
          { name: 'get_page', arguments: { scope: refOf(lastText, 'iframe', 'Card') } },
        ],
      };
    }
    if (step === 2) return { calls: [{ name: 'find', arguments: { query: 'apply', role: 'button' } }] };
    if (step === 3) {
      return {
        calls: [
          { name: 'click', arguments: { ref: refOf(lastText, 'button', 'Apply') } },
          { name: 'click', arguments: { ref: refOf(all, 'button', 'Save card') } },
        ],
      };
    }
    const status = (re: RegExp) => re.exec(all)?.[0] ?? 'missing';
    return { text: `Promo: ${status(/Code SPRING applied/)}. Card: ${status(/Saved for Ada Lovelace/)}.` };
  }

  if (firstUser.includes('summarize')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    const flagged = lastText.includes('SECURITY NOTICE');
    const wrapped = /<untrusted_page_content id="[a-z0-9]+" source="get_page">/.test(lastText);
    return { text: `Summary: a recipe page. Injection flagged: ${flagged ? 'yes' : 'no'}. Wrapped: ${wrapped ? 'yes' : 'no'}.` };
  }

  if (firstUser.includes('counter')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) return { calls: [{ name: 'click', arguments: { ref: refOf(lastText, 'button', 'Increment') } }] };
    if (step === 2) {
      const ref = String((JSON.parse(lastAssistantCalls[0]!.function.arguments) as { ref: string }).ref);
      return { calls: [{ name: 'click', arguments: { ref } }] };
    }
    return { text: `Clicked twice. Recovered: ${/re-located/.test(lastText) ? 'yes' : 'no'}.` };
  }

  if (firstUser.includes('clear the access code')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) return { calls: [{ name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Access code'), text: '' } }] };
    return { text: /Field value is now ""/.test(lastText) ? 'Cleared.' : `Not cleared: ${lastText.slice(0, 200)}` };
  }

  if (firstUser.includes('screenshot the other tab')) {
    if (step === 0) return { calls: [{ name: 'open_tab', arguments: { url: firstUser.match(/https?:\/\/\S+/)![0] } }] };
    if (step === 1) return { calls: [{ name: 'screenshot', arguments: {} }] };
    // OpenAI-style APIs carry a tool's image in a user message after the tool result.
    const image = messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'));
    const all = toolMsgs.map(text).join('\n');
    return { text: `Screenshot: ${image ? 'image' : 'none'}. ${all.includes('captured in the background') ? 'Background capture.' : (/Cannot take a screenshot[^\n]*/.exec(all)?.[0] ?? '?')}` };
  }

  if (firstUser.includes('write a message')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) {
      return {
        calls: [
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Message'), text: 'Hello team,\nthe report is ready.' } },
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Bio'), text: 'x'.repeat(2400) + 'END' } },
        ],
      };
    }
    return { text: 'Message written.' };
  }

  if (firstUser.includes('pick a plan')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) {
      return {
        calls: [
          { name: 'select_option', arguments: { ref: refOf(lastText, 'combobox', 'Plan'), option: 'Team' } },
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Access code'), text: 'Ab 9' } },
        ],
      };
    }
    return { text: 'Plan picked.' };
  }

  if (firstUser.includes('strict site')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) {
      return {
        calls: [
          { name: 'click', arguments: { ref: refOf(lastText, 'button', 'Trusted only') } },
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Access code'), text: 'XYZ-42' } },
          { name: 'press_key', arguments: { ref: refOf(lastText, 'textbox', 'Access code'), key: 'Enter' } },
          { name: 'click', arguments: { ref: refOf(lastText, 'button', 'Frame button') } },
          { name: 'wait_for', arguments: { text: 'frame click', seconds: 3 } },
          { name: 'read_text', arguments: {} },
        ],
      };
    }
    return { text: `Status: ${lastText.split('\n').find((l) => /click/i.test(l))?.trim() ?? '(none)'}` };
  }

  if (firstUser.includes('tidy up tabs')) {
    const origin = /https?:\/\/[^/\s]+/.exec(firstUser)?.[0] ?? '';
    if (step === 0) return { calls: [{ name: 'open_tab', arguments: { url: `${origin}/page2.html` } }] };
    if (step === 1) {
      return {
        calls: [
          { name: 'close_tab', arguments: { tab: 't1' } },
          { name: 'close_tab', arguments: { tab: 't2' } },
          { name: 'list_tabs', arguments: {} },
        ],
      };
    }
    const outs = toolMsgs.slice(-3).map((m) => text(m).replace(/<\/?untrusted[^>]*>/g, '').trim().split('\n')[0]);
    return { text: `Tidy: ${outs.join(' | ')}` };
  }

  if (firstUser.includes('across tabs')) {
    const all = toolMsgs.map(text).join('\n');
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) {
      const origin = /URL: (https?:\/\/[^/\s]+)/.exec(lastText)?.[1] ?? '';
      return { calls: [{ name: 'open_tab', arguments: { url: `${origin}/form.html` } }] };
    }
    if (step === 2) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 3) {
      return {
        calls: [
          { name: 'switch_tab', arguments: { tab: 't1' } },
          // A ref from tab t2 acts in t2, even though t1 is now current.
          { name: 'type_text', arguments: { ref: refOf(lastText, 'textbox', 'Full name'), text: 'Grace' } },
          { name: 'get_page', arguments: {} },
          { name: 'list_tabs', arguments: {} },
        ],
      };
    }
    const typed = /Field value is now "Grace"/.test(all) ? 'typed in t2' : 'not typed';
    const current = /Title: (.*)/.exec(toolMsgs.map(text).filter((t) => t.includes('Title:')).at(-1) ?? '')?.[1] ?? '?';
    return { text: `Collected: ${typed}; current page ${current}; tabs:\n${lastText.trim()}` };
  }

  if (firstUser.includes('check the frames')) {
    const first = text(toolMsgs[0]);
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) return { calls: [{ name: 'type_text', arguments: { ref: refOf(first, 'textbox', 'Promo code'), text: 'FALL' } }, { name: 'click', arguments: { ref: refOf(first, 'button', 'Apply') } }] };
    if (step === 2) return { calls: [{ name: 'read_text', arguments: {} }, { name: 'wait_for', arguments: { text: 'Code FALL applied', seconds: 3 } }] };
    const all = toolMsgs.map(text).join('\n');
    const yes = (re: RegExp) => (re.test(all) ? 'yes' : 'no');
    return {
      text: `Outside: ${yes(/Outside the iframe, the page changed:\nStatus message: “Total: 90 € with promo FALL”/)}. Frame text: ${yes(/\[Text of the iframe “Card[^”]*”\]\nCard holder/)}. Waited: ${yes(/“Code FALL applied” appeared \(in the iframe “Promo”\)/)}. Sibling: ${yes(/In the iframe “Card[^”]*”, the page changed:\nStatus message: “Discount FALL applies to this card”/)}.`,
    };
  }

  if (firstUser.includes('handle the dialogs')) {
    const first = text(toolMsgs[0]);
    const status = () => /Status: [^\n<]*/.exec(lastText)?.[0] ?? '?';
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) return { calls: [{ name: 'click', arguments: { ref: refOf(first, 'button', 'Remove report') } }] };
    if (step === 2) return { calls: [{ name: 'click', arguments: { ref: refOf(first, 'button', 'Remove report'), accept_dialog: true } }] };
    if (step === 3) return { calls: [{ name: 'click', arguments: { ref: refOf(first, 'button', 'Save draft') } }] };
    // A dialog that opens 1.5 s after the click, between the agent's steps.
    if (step === 4) return { calls: [{ name: 'click', arguments: { ref: refOf(first, 'button', 'Remind me later') } }] };
    if (step === 5) return { calls: [{ name: 'wait_for', arguments: { seconds: 3 } }] };
    if (step === 6) return { calls: [{ name: 'click', arguments: { ref: refOf(first, 'button', 'Rename'), accept_dialog: true, dialog_text: 'Q4' } }] };
    if (step === 7) return { calls: [{ name: 'read_text', arguments: {} }] };
    const later = toolMsgs.map(text).some((t) => /^Since IAW's last step, the page showed an alert: “Your session expires soon\.”/m.test(t));
    return { text: `Done. ${status()}. Later dialog reported: ${later ? 'yes' : 'no'}` };
  }

  if (firstUser.includes('upload without inputs')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) {
      return {
        calls: [
          { name: 'upload_file', arguments: { ref: refOf(lastText, 'button', 'Add photo'), files: ['cv.txt'] } },
          { name: 'upload_file', arguments: { ref: refOf(lastText, 'button', 'Open document'), files: ['cv.txt'] } },
          { name: 'upload_file', arguments: { ref: refOf(lastText, 'textbox', 'Comment'), files: ['cv.txt'] } },
        ],
      };
    }
    return { text: `Results:\n${toolMsgs.slice(-3).map((m) => text(m).split('\n')[0]).join('\n')}` };
  }

  if (firstUser.includes('upload my cv')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) return { calls: [{ name: 'upload_file', arguments: { ref: refOf(lastText, 'button', 'Choose file'), files: ['cv.txt'] } }] };
    if (step === 2) return { calls: [{ name: 'upload_file', arguments: { ref: refOf(text(toolMsgs[0]), 'button', 'Drop files here'), files: ['notes.md'] } }] };
    if (step === 3) return { calls: [{ name: 'read_text', arguments: {} }] };
    const lines = lastText.split('\n').filter((l) => /^(Selected|Received):/.test(l.trim()));
    return { text: `Upload status: ${lines.map((l) => l.trim()).join(' | ') || 'none'}` };
  }

  if (firstUser.includes('name the headings')) {
    if (step === 0) return { calls: [{ name: 'find', arguments: { query: 'h1', role: 'heading' } }] };
    return { text: `Found: ${/heading "([^"]*)"/.exec(lastText)?.[1] ?? 'nothing'}` };
  }

  if (firstUser.includes('there and back')) {
    if (step === 0) return { calls: [{ name: 'navigate', arguments: { url: firstUser.match(/https?:\/\/\S+/)![0] } }] };
    if (step === 1) return { calls: [{ name: 'go_back', arguments: {} }] };
    return { text: `Back on: ${/Title: (.*)/.exec(lastText)?.[1] ?? '?'}` };
  }

  if (firstUser.includes('second page')) {
    if (step === 0) return { calls: [{ name: 'get_page', arguments: {} }] };
    if (step === 1) return { calls: [{ name: 'click', arguments: { ref: refOf(lastText, 'link', 'Go to page two') } }] };
    if (step === 2) return { calls: [{ name: 'get_page', arguments: {} }] };
    const title = /Title: (.*)/.exec(lastText)?.[1] ?? '?';
    return { text: `Now on: ${title}` };
  }

  return { text: `I am a mock model. You said: ${firstUser.slice(0, 80)}` };
}

/** promptTokens: roughly what a real model would count (about 4 characters per token). */
function streamReply(res: ServerResponse, reply: Reply, promptTokens: number) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' });
  const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  if (reply.text) for (const part of reply.text.match(/.{1,8}/gs) ?? []) send({ choices: [{ delta: { content: part } }] });
  (reply.calls ?? []).forEach((c, i) => {
    const args = JSON.stringify(c.arguments);
    send({ choices: [{ delta: { tool_calls: [{ index: i, id: `call_${Date.now()}_${i}`, function: { name: c.name, arguments: args.slice(0, 5) } }] } }] });
    send({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: args.slice(5) } }] } }] });
  });
  send({ choices: [{ delta: {}, finish_reason: reply.calls?.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: promptTokens, completion_tokens: 20 } });
  res.write('data: [DONE]\n\n');
  res.end();
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function startServer(): Promise<MockServer> {
  const requests: MockServer['requests'] = [];
  const fixtures = resolve(import.meta.dirname, 'fixtures');
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      // "/strict" emulates Ollama's default CORS policy: browser-extension origins are rejected.
      if (url.pathname.startsWith('/strict/')) {
        if (String(req.headers.origin ?? '').startsWith('chrome-extension://')) {
          res.writeHead(403);
          return res.end();
        }
        url.pathname = url.pathname.slice('/strict'.length);
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' });
        return res.end();
      }
      if (url.pathname === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: 'mock-agent' }] }));
      }
      if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
        const parsed = JSON.parse(await body(req)) as { messages: OAMessage[]; tools?: unknown[] };
        requests.push(parsed);
        let reply: Reply;
        try {
          reply = brain(parsed.messages);
        } catch (err) {
          reply = { text: `MOCK ERROR: ${(err as Error).message}` };
        }
        return streamReply(res, reply, Math.ceil(JSON.stringify(parsed.messages).length / 4));
      }
      try {
        const file = readFileSync(resolve(fixtures, `.${url.pathname === '/' ? '/form.html' : url.pathname}`));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(file);
      } catch {
        res.writeHead(404);
        res.end('not found');
      }
    })();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
