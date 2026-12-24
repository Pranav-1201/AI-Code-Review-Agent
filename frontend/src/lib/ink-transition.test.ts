import { describe, expect, it } from "vitest";

import { inkOutlines } from "./ink-transition";

/** Is the point inside the outline? Counts the edges to the right of it. */
function inside(outline: { x: number; y: number }[], x: number, y: number): boolean {
  return outline.filter((a, i) => {
    const b = outline[(i + 1) % outline.length];
    return (a.y > y) !== (b.y > y) && x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
  }).length % 2 === 1;
}

describe("inkOutlines", () => {
  it("starts at the button and ends over the whole screen, for any drop", () => {
    for (let drop = 0; drop < 200; drop++) {
      const outlines = inkOutlines({ x: 1240, y: 24 }, 1440, 900);
      expect(outlines[0].every((p) => p.x === 1240 && p.y === 24)).toBe(true);
      const last = outlines[outlines.length - 1];
      for (const [x, y] of [[0, 0], [1440, 0], [0, 900], [1440, 900], [0, 450], [720, 900]]) {
        expect(inside(last, x, y), `drop ${drop} leaves ${x},${y}`).toBe(true);
      }
    }
  });

  it("gives every step the same number of points, or the browser jumps between them", () => {
    expect(new Set(inkOutlines({ x: 10, y: 10 }, 375, 812).map((o) => o.length)).size).toBe(1);
  });
});
