import { useEffect, useRef } from "react";
import { drawable } from "../animations";
import type { AnimationDesign, Team } from "../types";

/** The two scripts of the output page that draw animations (served by the server, shared with OBS and the phone apps). */
let loading: Promise<void> | null = null;
function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(src));
    document.head.appendChild(el);
  });
}
export function loadAnimationEngine(): Promise<void> {
  if (!loading) loading = loadScript("/o/assets/anim.js").then(() => loadScript("/o/assets/anim-draw.js"));
  loading.catch(() => { loading = null; });
  return loading;
}

interface Props {
  design: AnimationDesign & { weight?: "light" | "medium" | "heavy"; aspect?: "wide" | "tall" };
  params?: Record<string, string | number>;
  /** Height in pixels of the zone it is drawn in (text sizes are a percent of it). */
  height?: number;
  className?: string;
  /** The address of a picture of the library, for image parameters. */
  imageUrl?: (mediaId: string) => string | null;
  teams?: readonly Team[];
}

interface Engine {
  OverlayAnim: { freshClock: (dir: number, limit: number | null, start: number) => unknown; clockCommand: (c: unknown, cmd: { cmd: string }, now: number) => unknown };
  AnimDraw: { mount: (el: HTMLElement, content: unknown, zone: unknown, provider: () => unknown) => { start: () => void; leave: () => number; destroy: () => void } };
}

/**
 * The real animation, drawn by the same code as the output page, in a loop: the entrance, an example goal (a variable goes up and its rule plays), a pause and the exit.
 * Reduced motion shows the first still instead of looping.
 */
export function AnimationPreview({ design, params, height = 84, className = "", imageUrl, teams }: Props) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let stopped = false;
    const timers: number[] = [];
    let inst: ReturnType<Engine["AnimDraw"]["mount"]> | null = null;
    const w = window as unknown as Partial<Engine>;

    void loadAnimationEngine().then(() => {
      if (stopped || !w.OverlayAnim || !w.AnimDraw) return;
      const { OverlayAnim, AnimDraw } = w as Engine;
      const content = drawable({ id: "preview", ...design, weight: design.weight ?? "light" }, params, imageUrl, teams);
      const vars: Record<string, number> = { "local.goles": 0, "visita.goles": 0 };
      let clock = OverlayAnim.freshClock(1, null, 0);
      const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      inst = AnimDraw.mount(el, content, { id: "z" }, () => ({ vars, clocks: { reloj: clock }, events: {}, now: Date.now() }));

      const cycle = () => {
        if (stopped || !inst) return;
        clock = OverlayAnim.freshClock(1, null, 0);
        clock = OverlayAnim.clockCommand(clock, { cmd: "start" }, Date.now());
        vars["local.goles"] = 0;
        vars["visita.goles"] = 0;
        inst.start();
        if (reduce) return;
        const enter = design.motions.in?.durationMs ?? 0;
        timers.push(window.setTimeout(() => { vars["local.goles"] = (vars["local.goles"] ?? 0) + 1; }, enter + 1400));
        timers.push(window.setTimeout(() => {
          const out = inst?.leave() ?? 0;
          timers.push(window.setTimeout(cycle, out + 900));
        }, enter + 3600));
      };
      cycle();
    }).catch(() => undefined);

    return () => {
      stopped = true;
      timers.forEach((id) => clearTimeout(id));
      inst?.destroy();
    };
  }, [design, params, imageUrl, teams]);

  // The drawing may go outside its zone while it moves (a bar sliding in): the frame clips it so the page never scrolls sideways.
  return (
    <div
      aria-hidden
      className={`relative w-full overflow-hidden rounded-lg ${className}`}
      style={{ height: design.aspect === "tall" ? height * 2.2 : height, backgroundImage: "repeating-conic-gradient(var(--surface-secondary) 0% 25%, transparent 0% 50%)", backgroundSize: "16px 16px" }}
    >
      <div ref={host} className={design.aspect === "tall" ? "absolute inset-y-2 left-1/2 w-24 -translate-x-1/2" : "absolute inset-x-3 inset-y-2"} />
    </div>
  );
}
