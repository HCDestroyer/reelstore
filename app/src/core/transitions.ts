import type { TransitionType } from "./types";

/** Keyframes for the screen that arrives (`in`) and the one that leaves (`out`) during a change. */
export function transitionFrames(type: TransitionType): { in: Keyframe[]; out: Keyframe[] } {
  switch (type) {
    case "fade":
      return { in: [{ opacity: 0 }, { opacity: 1 }], out: [{ opacity: 1 }, { opacity: 0 }] };
    case "slide-left":
      return {
        in: [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
        out: [{ transform: "translateX(0)" }, { transform: "translateX(-100%)" }],
      };
    case "slide-up":
      return {
        in: [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }],
        out: [{ transform: "translateY(0)" }, { transform: "translateY(-100%)" }],
      };
    case "zoom":
      return {
        in: [
          { opacity: 0, transform: "scale(1.15)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        out: [{ opacity: 1 }, { opacity: 0 }],
      };
    case "none":
      return { in: [], out: [] };
  }
}
