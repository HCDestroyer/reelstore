import { useEffect, useRef } from "react";

/**
 * On a phone the Back button is the natural way to dismiss a menu, a sheet or a dialog. Without this it leaves the page
 * instead, which throws away what the person was doing. An open overlay adds one history entry; Back removes it and closes
 * the overlay (only the top one when several are open). When the overlay is closed by anything else (a button, a tap outside,
 * Escape) the entry it added is taken out again so the history stays as it was.
 */
interface Entry {
  id: number;
  close: () => void;
}

const stack: Entry[] = [];
let nextId = 1;
/** History moves made by this module itself (taking its own entry out) must not be read as the person pressing Back. */
let ownMoves = 0;
let listening = false;

function onPop() {
  if (ownMoves > 0) {
    ownMoves -= 1;
    return;
  }
  stack.pop()?.close();
}

export function useBackToClose(isOpen: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;

  useEffect(() => {
    if (!isOpen) return;
    const entry: Entry = { id: nextId++, close: () => latest.current() };
    stack.push(entry);
    history.pushState({ rsOverlay: entry.id }, "");
    if (!listening) {
      window.addEventListener("popstate", onPop);
      listening = true;
    }
    return () => {
      const at = stack.indexOf(entry);
      if (at < 0) return; // Back already took the entry out
      stack.splice(at, 1);
      const state = history.state as { rsOverlay?: number } | null;
      if (state?.rsOverlay === entry.id) {
        ownMoves += 1;
        history.back();
      }
    };
  }, [isOpen]);
}
