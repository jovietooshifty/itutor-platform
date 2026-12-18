import { describe, expect, it } from 'vitest';
import { placeCard } from '@/lib/welcome/tourPlacement';

const view = { width: 393, height: 720 };
const card = { width: 320, height: 190 };

describe('placeCard', () => {
  it('goes below a short target', () => {
    const p = placeCard({ top: 100, left: 20, width: 350, height: 80 }, view, card);
    expect(p.top).toBe(100 + 80 + 6 + 12);
  });
  it('goes above a target near the bottom', () => {
    const p = placeCard({ top: 560, left: 20, width: 350, height: 100 }, view, card);
    expect(p.top).toBe(560 - 6 - 12 - 190);
  });
  it('never leaves the screen when the target is as tall as the screen', () => {
    // the iPhone case: a class card from 213 to 583 on a 720 high screen
    for (const box of [{ top: 213, left: 8, width: 377, height: 370 }, { top: 0, left: 0, width: 393, height: 720 }, { top: -50, left: 0, width: 393, height: 900 }]) {
      const p = placeCard(box, view, card);
      expect(p.top).toBeGreaterThanOrEqual(8);
      expect(p.top + card.height).toBeLessThanOrEqual(view.height - 8);
    }
  });
  it('centres without a target and stays inside the side margins', () => {
    const c = placeCard(null, view, card);
    expect(c.left).toBeCloseTo((393 - 320) / 2);
    const edge = placeCard({ top: 100, left: 340, width: 50, height: 50 }, view, card);
    expect(edge.left + card.width).toBeLessThanOrEqual(393 - 12);
  });
});
