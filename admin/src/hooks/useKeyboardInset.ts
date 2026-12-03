import { useEffect } from "react";

/**
 * Publishes how much of the screen the on-screen keyboard covers as CSS variables, so a bottom sheet can sit above it and
 * never be taller than what is left: `--rs-kb` (the keyboard's height, 0 when it is not there or the browser already resized
 * the page) and `--rs-vvh` (the visible height). Also scrolls the field being typed into to the middle of what is visible.
 */
export function useKeyboardInset(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    const publish = () => {
      if (!vv) return;
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      root.style.setProperty("--rs-kb", `${Math.round(covered)}px`);
      root.style.setProperty("--rs-vvh", `${Math.round(vv.height)}px`);
    };
    const reveal = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.matches("input, textarea, select, [contenteditable]")) return;
      // The keyboard takes a moment to open and resize the page: look again as it settles.
      [60, 250, 600].forEach((ms) => window.setTimeout(() => el.scrollIntoView({ block: "center", behavior: ms === 60 ? "auto" : "smooth" }), ms));
    };
    publish();
    vv?.addEventListener("resize", publish);
    vv?.addEventListener("scroll", publish);
    document.addEventListener("focusin", reveal);
    return () => {
      vv?.removeEventListener("resize", publish);
      vv?.removeEventListener("scroll", publish);
      document.removeEventListener("focusin", reveal);
      root.style.removeProperty("--rs-kb");
      root.style.removeProperty("--rs-vvh");
    };
  }, [active]);
}
