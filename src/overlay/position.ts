export interface Placement {
  left: number;
  top: number;
  /** Where the panel sits relative to the anchor (for the entrance animation origin). */
  side: 'below' | 'above';
}

const MARGIN = 12;
const OFFSET = 14;

/**
 * Places a panel of size w×h near an anchor point: below-right of the cursor
 * by default, flipping above when there is not enough room, and always
 * clamped inside the viewport.
 */
export function placePanel(anchor: { x: number; y: number }, size: { w: number; h: number }, viewport: { w: number; h: number }): Placement {
  const w = Math.min(size.w, viewport.w - MARGIN * 2);
  const h = Math.min(size.h, viewport.h - MARGIN * 2);
  let left = anchor.x - 24;
  if (left + w > viewport.w - MARGIN) left = viewport.w - MARGIN - w;
  left = Math.max(MARGIN, left);

  const spaceBelow = viewport.h - anchor.y - OFFSET - MARGIN;
  const spaceAbove = anchor.y - OFFSET - MARGIN;
  let side: Placement['side'] = 'below';
  let top = anchor.y + OFFSET;
  if (h > spaceBelow && spaceAbove > spaceBelow) {
    side = 'above';
    top = anchor.y - OFFSET - h;
  }
  top = Math.max(MARGIN, Math.min(top, viewport.h - MARGIN - h));
  return { left: Math.round(left), top: Math.round(top), side };
}
