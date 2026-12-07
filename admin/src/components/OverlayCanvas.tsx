import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Film, Image as ImageIcon } from "lucide-react";
import { dragZone, resizeZone, type Handle } from "../overlays";
import { t } from "../i18n/es";
import type { OverlayZone } from "../types";

interface Props {
  canvas: { w: number; h: number };
  zones: OverlayZone[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: (zones: OverlayZone[]) => void;
  /** Percent grid to snap to (0 = free). */
  snap: number;
  /** Draw the safe-margin guide (3.5 % from every edge). */
  margins?: boolean;
  /** A picture to show inside an image zone (the logo), or null. */
  thumb: (zone: OverlayZone) => string | null;
  /** The text a text zone would show. */
  textOf: (zone: OverlayZone) => string;
}

const HANDLES: { id: Handle; style: React.CSSProperties; cursor: string }[] = [
  { id: "nw", style: { left: 0, top: 0 }, cursor: "nwse-resize" },
  { id: "n", style: { left: "50%", top: 0 }, cursor: "ns-resize" },
  { id: "ne", style: { left: "100%", top: 0 }, cursor: "nesw-resize" },
  { id: "e", style: { left: "100%", top: "50%" }, cursor: "ew-resize" },
  { id: "se", style: { left: "100%", top: "100%" }, cursor: "nwse-resize" },
  { id: "s", style: { left: "50%", top: "100%" }, cursor: "ns-resize" },
  { id: "sw", style: { left: 0, top: "100%" }, cursor: "nesw-resize" },
  { id: "w", style: { left: 0, top: "50%" }, cursor: "ew-resize" },
];

/**
 * The canvas of a layer, drawn at any size: zones are rectangles in percent that can be dragged and resized with a pointer or a finger
 * (and nudged with the arrow keys). The checkerboard shows what is transparent.
 */
export function OverlayCanvas({ canvas, zones, selectedId, onSelect, onChange, snap, margins, thumb, textOf }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The canvas is drawn at any size: a logo can be a few dozen pixels wide here, and its handles must not cover all of it.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(el.getBoundingClientRect().width));
    observer.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);
  const drag = useRef<{ id: string; mode: "move" | Handle; x: number; y: number; zone: OverlayZone; width: number; height: number } | null>(null);

  const begin = (event: PointerEvent, zone: OverlayZone, mode: "move" | Handle) => {
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    drag.current = { id: zone.id, mode, x: event.clientX, y: event.clientY, zone, width: rect.width, height: rect.height };
    onSelect(zone.id);
  };
  const move = (event: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = ((event.clientX - d.x) / d.width) * 100;
    const dy = ((event.clientY - d.y) / d.height) * 100;
    const next = d.mode === "move" ? dragZone(d.zone, dx, dy, snap) : resizeZone(d.zone, d.mode, dx, dy, snap);
    onChange(zones.map((z) => (z.id === d.id ? next : z)));
  };
  const end = () => {
    drag.current = null;
  };
  const nudge = (event: KeyboardEvent) => {
    const zone = zones.find((z) => z.id === selectedId);
    const step = event.shiftKey ? 5 : 0.5;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = delta[event.key];
    if (!zone || !move) return;
    event.preventDefault();
    const [dx, dy] = move;
    const next = event.altKey ? resizeZone(zone, "se", dx, dy, 0) : dragZone(zone, dx, dy, 0);
    onChange(zones.map((z) => (z.id === zone.id ? next : z)));
  };

  return (
    <div
      ref={box}
      tabIndex={0}
      role="group"
      aria-label={t.overlays.zonesTitle}
      onKeyDown={nudge}
      onPointerDown={() => onSelect(null)}
      className="relative mx-auto my-5 w-[calc(100%-2.5rem)] touch-none rounded-xl border border-[var(--border)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
      style={{
        aspectRatio: `${canvas.w} / ${canvas.h}`,
        backgroundColor: "var(--surface)",
        backgroundImage: "repeating-conic-gradient(var(--surface-secondary) 0% 25%, transparent 0% 50%)",
        backgroundSize: "20px 20px",
      }}
    >
      {margins ? <div aria-hidden data-testid="safe-margins" className="pointer-events-none absolute inset-[3.5%] border border-dashed border-[var(--rs-emision)]" /> : null}
      {zones.map((zone) => {
        const selected = zone.id === selectedId;
        const picture = zone.role === "image" ? thumb(zone) : null;
        // A zone smaller than about 90 x 50 px shows only its four corners, so there is always room to grab the zone itself.
        const small = width > 0 && ((zone.w / 100) * width < 90 || (zone.h / 100) * (width * (canvas.h / canvas.w)) < 50);
        return (
          <div
            key={zone.id}
            data-zone={zone.id}
            onPointerDown={(e) => begin(e, zone, "move")}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            className={`absolute cursor-move text-[10px] ${selected ? "z-10 outline outline-2 outline-[var(--accent)]" : "outline outline-1 outline-dashed outline-[var(--muted)]"}`}
            style={{ left: `${zone.x}%`, top: `${zone.y}%`, width: `${zone.w}%`, height: `${zone.h}%` }}
          >
            {/* The picture is clipped to the zone (rounded corners); the handles are NOT, or half of each would be cut off and could not be grabbed. */}
            <div
              className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
              style={{ background: zone.role === "window" || !(zone.role === "box" || zone.role === "text" || zone.role === "image") ? "transparent" : (zone.bg ?? "transparent"), opacity: zone.role === "window" ? 1 : Math.max(zone.opacity, 0.35), borderRadius: `${zone.radius}%` }}
            >
              {zone.role === "image" ? (
                picture ? (
                  <img src={picture} alt="" draggable={false} className="h-full w-full" style={{ objectFit: zone.fit }} />
                ) : (
                  <ImageIcon size={14} aria-hidden className="text-[var(--muted)]" />
                )
              ) : zone.role === "video" ? (
                <Film size={14} aria-hidden className="text-[var(--muted)]" />
              ) : zone.role === "text" ? (
                <span className="px-1 text-center leading-tight" style={{ color: zone.style?.color ?? "#fff", fontFamily: zone.style?.font === "serif" ? "Georgia, serif" : zone.style?.font === "mono" ? "monospace" : "inherit", fontWeight: zone.style?.weight, fontStyle: zone.style?.italic ? "italic" : "normal", textAlign: zone.style?.align }}>
                  {textOf(zone)}
                </span>
              ) : zone.role === "animation" ? (
                <span className="px-1 text-center text-[var(--muted)]">{t.overlays.roles.animation}</span>
              ) : zone.role === "window" ? (
                <span className="rounded bg-[var(--surface)]/80 px-1 text-[var(--muted)]">{t.overlays.roles.window}</span>
              ) : null}
            </div>
            {selected
              ? HANDLES.filter((h) => !small || h.id.length === 2).map((h) => (
                  <span
                    key={h.id}
                    data-handle={h.id}
                    onPointerDown={(e) => begin(e, zone, h.id)}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-[var(--accent-foreground)] bg-[var(--accent)] before:absolute before:-inset-1.5 before:content-['']"
                    style={{ ...h.style, cursor: h.cursor }}
                  />
                ))
              : null}
          </div>
        );
      })}
    </div>
  );
}
