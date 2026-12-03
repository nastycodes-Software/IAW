import type { Settings } from '../shared/settings';

/**
 * In-page API shared between the content bootstrap and the on-demand overlay
 * bundle. Both run in the extension's isolated world of the same page, so this
 * object is invisible to page scripts.
 */
export interface TargetInfo {
  el: Element;
  ref: string;
  description: string;
}

export interface OpenRequest {
  x: number;
  y: number;
  target?: TargetInfo;
  selection?: string;
  source: 'hotkey' | 'command' | 'action';
}

export interface ContentBridge {
  settings(): Settings;
  onSettings(cb: (s: Settings) => void): () => void;
  /** Resolves a point to the meaningful element under it. */
  targetAt(x: number, y: number): TargetInfo | null;
  describe(el: Element): string;
}

export interface OverlayApi {
  open(req: OpenRequest): void;
  close(): void;
  isOpen(): boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __iawBridge: ContentBridge | undefined;
  // eslint-disable-next-line no-var
  var __iawOverlay: OverlayApi | undefined;
  // eslint-disable-next-line no-var
  var __iawContentLoaded: boolean | undefined;
}
