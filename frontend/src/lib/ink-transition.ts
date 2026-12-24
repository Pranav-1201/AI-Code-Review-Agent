/**
 * The ink that spreads from the theme button when the theme changes.
 *
 * The browser's View Transitions take the pictures of both themes, so they are
 * exact at any length of page. Only the edge of the new one is drawn here, as a
 * clip path. DECISIONS.md D47 says why this is not the WebGL version.
 */
const DURATION_MS = 900;
const STEPS = 12;
const POINTS = 400;

interface Point { x: number; y: number }

/** Outlines of a growing drop, each a list of points. The last covers the area. */
export function inkOutlines(from: Point, width: number, height: number, random = Math.random): Point[][] {
  const far = Math.max(...[[0, 0], [width, 0], [0, height], [width, height]]
    .map(([x, y]) => Math.hypot(x - from.x, y - from.y)));
  // Whole numbers of waves, or the outline would not close.
  const lobes = [2, 3, 5, 9].map((waves, i) => ({ waves, size: 0.11 / (i + 1), phase: random() * 7, drift: random() * 2 - 1 }));
  const fingers = [4, 7, 9].map((waves) => ({ waves, phase: random() * 7, drift: random() - 0.5 }));

  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const time = step / STEPS;
    const reach = (1 - (1 - time) ** 1.7) * far * 1.4;
    return Array.from({ length: POINTS }, (_, i) => {
      const angle = (i / POINTS) * 2 * Math.PI;
      const lobe = lobes.reduce((sum, l) => sum + l.size * Math.sin(l.waves * angle + l.phase + l.drift * time), 0);
      // A power leaves a round finger where the wave has its top.
      const finger = fingers.reduce((sum, f) => sum + 0.09 * ((1 + Math.sin(f.waves * angle + f.phase + f.drift * time)) / 2) ** 5, 0);
      const radius = reach * (1 + lobe + finger);
      return { x: from.x + radius * Math.cos(angle), y: from.y + radius * Math.sin(angle) };
    });
  });
}

const polygon = (points: Point[]) =>
  `polygon(${points.map(({ x, y }) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(",")})`;

/**
 * Run `change`, which must alter the page before it returns, and let the result
 * spread from the middle of `button`. A browser without View Transitions and a
 * reader who asked for less motion get the change at once.
 */
export function spreadFrom(button: Element, change: () => void): void {
  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    change();
    return;
  }
  const { left, top, width, height } = button.getBoundingClientRect();
  // A button that fades to its new colour would be in the picture half-way.
  const root = document.documentElement;
  const transition = document.startViewTransition(() => {
    root.classList.add("changing-theme");
    change();
  });
  transition.finished.finally(() => root.classList.remove("changing-theme"));
  transition.ready.then(
    () => {
      const outlines = inkOutlines({ x: left + width / 2, y: top + height / 2 }, window.innerWidth, window.innerHeight);
      root.animate(
        { clipPath: outlines.map(polygon) },
        { duration: DURATION_MS, pseudoElement: "::view-transition-new(root)" });
    },
    // The next click, or a hidden tab, ended it early. The change is made.
    () => undefined);
}
