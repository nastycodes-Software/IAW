/** Contract between the agent (background) and the page tool host (content script). */

export interface ImageData {
  mediaType: string;
  data: string;
}

export interface ToolResult {
  /** Text was entered, but the button that submits or applies it has not been clicked. */
  unfinished?: { field: string; button: string; ref: string };
  ok: boolean;
  /** Text returned to the model. Page-derived content is already marked as untrusted. */
  output: string;
  /** Short, human readable outcome for the timeline. */
  summary: string;
  image?: ImageData;
  /** Set when the action caused (or the tool performed) a navigation. */
  navigated?: boolean;
  /**
   * get_page only: iframes in the outline whose content lives in another
   * frame. `line` indexes `output` split by newline; the background splices
   * the child frame's outline in below that line. Never sent to the model.
   */
  frames?: FrameSlot[];
}

/** A child frame's position in a page outline. */
export interface FrameSlot {
  /** Token the parent gave the iframe; the background maps it to a frame id. */
  token: string;
  line: number;
  depth: number;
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
  /** type_text asked to submit a form that still has other fields to fill in: the text is typed, Enter is not pressed. */
  submitHeld?: boolean;
  /** With accept_dialog: the text of the native dialog the page showed last in this frame (page-derived). */
  dialogText?: string;
}

/** A file the user attached to a task. `data` is base64. */
export interface FileAttachment {
  name: string;
  type: string;
  size: number;
  data: string;
}

/** Most bytes the user can attach to one task. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export interface PageToolRequest {
  type: 'iaw.tool';
  name: string;
  args: Record<string, unknown>;
  /** upload_file only: the attached files the call names. */
  files?: FileAttachment[];
  preflight?: boolean;
  /** Ref prefix of the target frame's registry: "e" in the top frame, "f<frameId>.e" in subframes. */
  refPrefix?: string;
  /** get_page inside a parent outline: no page header, a smaller budget. */
  embedded?: { maxChars: number };
}

/** Re-sends frame tokens to all iframes of the receiving document. */
export interface RepostFrameTokensRequest {
  type: 'iaw.repostFrameTokens';
}

/**
 * Asks a frame where the iframe with `token` shows the point (x, y) of its
 * own viewport, in the asking frame's viewport. Used to map a subframe's
 * coordinates to the top frame for trusted input.
 */
export interface FramePointRequest {
  type: 'iaw.framePoint';
  token: string;
  x: number;
  y: number;
}

export type FramePointResponse = { found: false } | { found: true; x: number; y: number } | { found: true; error: string };

/** A coarse picture of a document, compared before and after an action in one of its iframes. */
export interface PageState {
  url: string;
  title: string;
  textLength: number;
  dialogs: string[];
  status: string[];
}

export interface KeyModifiers {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

/**
 * Input the content script asks the background to perform as trusted browser
 * input (chrome.debugger). Coordinates are in the asking frame's viewport.
 */
export type TrustedAction =
  | { kind: 'click'; x: number; y: number }
  | { kind: 'hover'; x: number; y: number }
  | { kind: 'insertText'; text: string }
  /** Types text key by key (keydown, keypress, input, keyup for each character). */
  | { kind: 'typeChars'; text: string }
  | { kind: 'key'; key: string; code: string; keyCode: number; mods: KeyModifiers };

export type PageToolResponse =
  | { ok: true; result: ToolResult }
  | { ok: true; preflight: ToolPreflight }
  /** The target is an iframe: run the tool in that frame instead, with `args`. */
  | { ok: true; delegate: { token: string; args: Record<string, unknown> } }
  | { ok: false; error: string };
