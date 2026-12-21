/**
 * Where the tour card goes. Pure, so the awkward cases (a target as tall as the screen,
 * a target at the very top or bottom) are tested without a browser.
 *
 * The card sits below the target if it fits, else above it. If it fits on neither side
 * it goes on whichever side has more room and is pulled back inside the screen, covering
 * part of the target rather than hanging off the edge. Without a target it is centred.
 */

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function placeCard(
  box: Rect | null,
  view: { width: number; height: number },
  card: { width: number; height: number },
  opts: { pad?: number; gap?: number; margin?: number } = {}
): { left: number; top: number } {
  const { pad = 6, gap = 12, margin = 8 } = opts;
  const clampTop = (t: number) => Math.min(Math.max(t, margin), Math.max(margin, view.height - card.height - margin));
  if (!box) {
    return { left: (view.width - card.width) / 2, top: clampTop((view.height - card.height) / 2) };
  }
  const left = Math.min(Math.max(box.left + box.width / 2 - card.width / 2, 12), Math.max(12, view.width - card.width - 12));
  const spaceBelow = view.height - (box.top + box.height + pad + gap) - margin;
  const spaceAbove = box.top - pad - gap - margin;
  if (spaceBelow >= card.height) return { left, top: box.top + box.height + pad + gap };
  if (spaceAbove >= card.height) return { left, top: box.top - pad - gap - card.height };
  // Neither side has room: the larger side, kept on screen.
  return { left, top: spaceBelow >= spaceAbove ? clampTop(view.height) : margin };
}
