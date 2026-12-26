import { useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

/**
 * True while the browser lays the page out for paper, from the button or from
 * the browser's own menu. The dark theme is taken off for that time.
 */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);

  // A layout effect, so that a report on the screen can always be printed.
  useLayoutEffect(() => {
    const root = document.documentElement;
    let wasDark = false;
    const before = () => {
      wasDark = root.classList.contains("dark");
      root.classList.remove("dark");
      // The browser takes its picture as soon as this returns.
      flushSync(() => setPrinting(true));
    };
    const after = () => {
      root.classList.toggle("dark", wasDark);
      setPrinting(false);
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  return printing;
}
