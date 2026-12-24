import { localizeTarget, msg, t } from '../shared/i18n';
import type { ToolSpec } from '../providers/types';

/**
 * Tool catalogue exposed to the model. Element references (`ref`) come from
 * page snapshots (e.g. "e12", or "f3.e7" inside an iframe); they survive DOM
 * re-renders where possible.
 */

const ref = {
  type: 'string',
  description: 'Element reference from the page snapshot, e.g. "e12" ("f3.e7" inside an iframe, "t2.e5" in another tab of this task). The action runs in the tab the ref came from.',
} as const;
const tab = { type: 'string', description: 'Tab handle from list_tabs or open_tab, e.g. "t2".' } as const;
const dialog = {
  accept_dialog: { type: 'boolean', description: 'If the action makes the page show a native confirm() or prompt() dialog, answer OK instead of Cancel (default false).' },
  dialog_text: { type: 'string', description: 'With accept_dialog: the text to enter into a prompt() dialog.' },
} as const;

export const PAGE_TOOLS: ToolSpec[] = [
  {
    name: 'get_page',
    description:
      'Observe the current page: URL, title, scroll position and a compact outline of visible content and interactive elements with refs. Call this first and after anything changes the page.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', description: 'Leave out to see the whole page (the usual case). Only to look closer at one container or iframe: its ref, copied from an earlier result.' },
        full_page: { type: 'boolean', description: 'Include content outside the viewport (default true).' },
      },
    },
  },
  {
    name: 'find',
    description: 'Search the whole page (also what is scrolled out of view, and iframes) for controls by label or placeholder, or for any text. Returns refs, for text with the passage around it. Cheaper than get_page on large pages.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'One or two words as they would appear on the page (case-insensitive).' },
        role: { type: 'string', description: 'Optional filter for controls: button, link, textbox, checkbox, … Leave out when searching for text.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_text',
    description: 'Read the text content of the page (main content) or of one element. Supports paging via offset for long pages.',
    parameters: {
      type: 'object',
      properties: { ref, offset: { type: 'number', description: 'Character offset to continue from.' } },
    },
  },
  {
    name: 'click',
    description: 'Click an element. The result reports what changed (navigation, dialogs, element state).',
    parameters: { type: 'object', properties: { ref, ...dialog }, required: ['ref'] },
  },
  {
    name: 'type_text',
    description: 'Type text into an input, textarea or editable element. Replaces existing content unless append is true. The result reports the field value after typing.',
    parameters: {
      type: 'object',
      properties: {
        ref,
        text: { type: 'string' },
        append: { type: 'boolean', description: 'Append instead of replacing (default false).' },
        submit: { type: 'boolean', description: 'Press Enter afterwards, to run a search or send a chat message. Leave it out while filling in a form: click its submit button once at the end.' },
      },
      required: ['ref', 'text'],
    },
  },
  {
    name: 'press_key',
    description: 'Press a key (Enter, Escape, Tab, ArrowDown, …) on an element or the focused element. Supports modifiers like "Control+a".',
    parameters: { type: 'object', properties: { key: { type: 'string' }, ref, ...dialog }, required: ['key'] },
  },
  {
    name: 'select_option',
    description: 'Choose an option of a native <select> by visible label or value. For custom dropdowns, click them instead.',
    parameters: { type: 'object', properties: { ref, option: { type: 'string' } }, required: ['ref', 'option'] },
  },
  {
    name: 'set_checked',
    description: 'Check or uncheck a checkbox, radio button or switch.',
    parameters: { type: 'object', properties: { ref, checked: { type: 'boolean' } }, required: ['ref', 'checked'] },
  },
  {
    name: 'upload_file',
    description:
      'Put files the user attached to this task into a file input or a drop zone (the element itself, its label or button, or an area that accepts dropped files). Only attached files can be uploaded; refer to them by their names. Never click file inputs or "Browse" buttons – they open a dialog only the user can answer.',
    parameters: {
      type: 'object',
      properties: { ref, files: { type: 'array', items: { type: 'string' }, description: 'Names of attached files, as listed in the user\'s message.' } },
      required: ['ref', 'files'],
    },
  },
  {
    name: 'hover',
    description: 'Move the pointer over an element (reveals menus/tooltips).',
    parameters: { type: 'object', properties: { ref }, required: ['ref'] },
  },
  {
    name: 'scroll',
    description: 'Scroll the page or a scrollable element, or scroll an element into view.',
    parameters: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
        ref: { type: 'string', description: 'Element to scroll into view, or scrollable container when direction is given.' },
        amount: { type: 'number', description: 'Viewport fractions to scroll (default 0.8).' },
      },
    },
  },
  {
    name: 'wait_for',
    description: 'Wait until text appears/disappears on the page, or for a fixed time (max 10 s).',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        gone: { type: 'boolean', description: 'Wait for the text to disappear instead.' },
        seconds: { type: 'number' },
      },
    },
  },
  {
    name: 'get_selection',
    description: 'Get the text currently selected by the user, with surrounding context.',
    parameters: { type: 'object', properties: {} },
  },
];

export const BROWSER_TOOLS: ToolSpec[] = [
  {
    name: 'navigate',
    description: 'Open an http(s) URL in the current tab and wait for it to load. The current page is replaced: to keep it open, or when the user asks for a new tab, use open_tab.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'go_back',
    description: 'Go back in the tab history.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'open_tab',
    description:
      'Open an http(s) URL in a new background tab of this task (grouped with the task\'s other tabs) and make it the current tab. Use it to compare or collect information across pages while keeping the original page open.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'list_tabs',
    description: 'List the tabs of this task with their handles (t1, t2, …), titles and URLs, and which one is current.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'switch_tab',
    description: 'Make another tab of this task the current tab. Tools without a ref (get_page, find, read_text, navigate, …) act on the current tab.',
    parameters: { type: 'object', properties: { tab }, required: ['tab'] },
  },
  {
    name: 'close_tab',
    description: 'Close a tab this task opened. The tab where the task started (t1) cannot be closed.',
    parameters: { type: 'object', properties: { tab }, required: ['tab'] },
  },
];

export const SCREENSHOT_TOOL: ToolSpec = {
  name: 'screenshot',
  description: 'Capture the visible part of the page as an image. Use only when visual layout matters (charts, images, canvas, ambiguous UI); prefer get_page.',
  parameters: { type: 'object', properties: {} },
};

export const AGENT_TOOLS: ToolSpec[] = [
  {
    name: 'update_plan',
    description: 'Record or update your step-by-step plan for multi-step tasks. Shown to the user as progress. Keep steps short.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'skipped', 'failed'] },
            },
            required: ['text', 'status'],
          },
        },
      },
      required: ['steps'],
    },
  },
];

/** Tools that change page or browser state (need verification and permission checks). */
export const ACTION_TOOLS = new Set(['click', 'type_text', 'press_key', 'select_option', 'set_checked', 'upload_file', 'navigate', 'go_back', 'open_tab']);
/** Tools that load a URL the model chose (validated and classified like navigation). */
export const NAVIGATION_TOOLS = new Set(['navigate', 'open_tab']);
/** Tools whose result is a page observation that goes stale. */
export const OBSERVATION_TOOLS = new Set(['get_page', 'find', 'read_text', 'screenshot']);

export const fileNames = (v: unknown): string => (Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string').join(', ') : '');

const SCROLL_DIRECTIONS: Record<string, string> = { up: msg('up'), down: msg('down'), top: msg('to the top'), bottom: msg('to the bottom') };

/** The user-facing title of a tool call (localised; never sent to the model). */
export function toolTitle(name: string, args: Record<string, unknown>, target?: string): string {
  const el = localizeTarget(target ?? (typeof args.ref === 'string' ? args.ref : ''));
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const clip = (v: string, n = 48) => (v.length > n ? `${v.slice(0, n)}…` : v);
  switch (name) {
    case 'get_page':
      return t('Read page');
    case 'find':
      return t('Find “{query}”', { query: clip(s(args.query)) });
    case 'read_text':
      return el ? t('Read text of {target}', { target: el }) : t('Read page text');
    case 'click':
      return t('Click {target}', { target: el });
    case 'type_text':
      return t('Type “{text}” into {target}', { text: clip(s(args.text), 32), target: el });
    case 'press_key':
      return el ? t('Press {key} on {target}', { key: s(args.key), target: el }) : t('Press {key}', { key: s(args.key) });
    case 'select_option':
      return t('Select “{option}” in {target}', { option: clip(s(args.option)), target: el });
    case 'set_checked':
      return args.checked ? t('Check {target}', { target: el }) : t('Uncheck {target}', { target: el });
    case 'hover':
      return t('Hover {target}', { target: el });
    case 'upload_file':
      return t('Upload {files} to {target}', { files: clip(fileNames(args.files)), target: el });
    case 'scroll':
      return args.direction ? t('Scroll {direction}', { direction: t(SCROLL_DIRECTIONS[s(args.direction)] ?? s(args.direction)) }) : t('Scroll to {target}', { target: el });
    case 'wait_for':
      return args.text
        ? args.gone
          ? t('Wait for “{text}” to disappear', { text: clip(s(args.text)) })
          : t('Wait for “{text}”', { text: clip(s(args.text)) })
        : t('Wait {s}s', { s: String(args.seconds ?? 1) });
    case 'get_selection':
      return t('Read selection');
    case 'navigate':
      return t('Open {url}', { url: clip(s(args.url), 60) });
    case 'go_back':
      return t('Go back');
    case 'open_tab':
      return t('Open {url} in a new tab', { url: clip(s(args.url), 60) });
    case 'list_tabs':
      return t('List tabs');
    case 'switch_tab':
      return t('Switch to tab {tab}', { tab: s(args.tab) });
    case 'close_tab':
      return t('Close tab {tab}', { tab: s(args.tab) });
    case 'screenshot':
      return t('Take screenshot');
    case 'update_plan':
      return t('Update plan');
    default:
      return name;
  }
}
