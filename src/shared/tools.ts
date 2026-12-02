/** Contract between the agent (background) and the page tool host (content script). */

export interface ImageData {
  mediaType: string;
  data: string;
}

export interface ToolResult {
  ok: boolean;
  /** Text returned to the model. Page-derived content is already marked as untrusted. */
  output: string;
  /** Short, human readable outcome for the timeline. */
  summary: string;
  image?: ImageData;
  /** Set when the action caused (or the tool performed) a navigation. */
  navigated?: boolean;
}

/** Facts about an element that feed the risk classifier. All strings are page-derived (untrusted). */
export interface ElementFacts {
  tag: string;
  role: string;
  name: string;
  inputType?: string;
  autocomplete?: string;
  isSubmit: boolean;
  formAction?: string;
  formText?: string;
  formHasPassword: boolean;
  formHasPayment: boolean;
  /** Search/filter forms are low risk to submit. */
  formIsSearch: boolean;
  href?: string;
  /** Whether the element lives in a dialog/modal (often confirmations). */
  inDialog: boolean;
}

export interface ToolPreflight {
  /** Human description of the element the call targets, e.g. `button "Send"`. */
  target?: string;
  facts?: ElementFacts;
  /** Current page URL (for navigation checks). */
  pageUrl: string;
  /** For press_key on a form field: whether Enter would submit a form. */
  submitsForm?: boolean;
}

export interface PageToolRequest {
  type: 'iaw.tool';
  name: string;
  args: Record<string, unknown>;
  preflight?: boolean;
}

export type PageToolResponse =
  | { ok: true; result: ToolResult }
  | { ok: true; preflight: ToolPreflight }
  | { ok: false; error: string };
