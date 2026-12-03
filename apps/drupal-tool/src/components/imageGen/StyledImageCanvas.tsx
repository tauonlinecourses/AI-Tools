import { useEffect, useRef, useState, type CSSProperties } from "react";
import { clampZoom, fitBoxWidth, outputSize, type Placement } from "../../imageGen/geometry";
import { drawStyledImage, type LoadedStyle, type SourceImage } from "../../imageGen/render";

interface Props {
  loaded: LoadedStyle;
  source: SourceImage | null;
  placement: Placement;
  /** When set, the image can be dragged, zoomed with the wheel and moved with arrow keys. */
  onPlacementChange?: (next: Placement) => void;
  className?: string;
  style?: CSSProperties;
  label?: string;
}

/** Arrow-key step, as a fraction of the mask box (Shift: 5x). */
const KEY_STEP = 0.01;
const WHEEL_ZOOM_SPEED = 0.0015;

/**
 * Draws a style at the largest size that fits its parent box. Uses the same
 * drawing function as the download, so the preview matches the file.
 */
export function StyledImageCanvas({
  loaded,
  source,
  placement,
  onPlacementChange,
  className = "",
  style,
  label,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const drag = useRef<{ x: number; y: number; start: Placement } | null>(null);
  const interactive = Boolean(onPlacementChange && source);

  // Latest values for the native wheel listener.
  const latest = useRef({ placement, onPlacementChange });
  latest.current = { placement, onPlacementChange };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setArea({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const boxWidthCss = fitBoxWidth(loaded.bounds, loaded.aspect, area.width, area.height);
  const cssSize = outputSize(loaded.bounds, boxWidthCss, loaded.aspect);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || boxWidthCss <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const px = outputSize(loaded.bounds, boxWidthCss * dpr, loaded.aspect);
    canvas.width = px.width;
    canvas.height = px.height;
    const ctx = canvas.getContext("2d");
    if (ctx) drawStyledImage(ctx, loaded, source, placement, boxWidthCss * dpr);
  }, [loaded, source, placement, boxWidthCss]);

  // React wheel handlers are passive, so preventDefault needs a native listener.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      const { placement: p, onPlacementChange: change } = latest.current;
      if (!change) return;
      e.preventDefault();
      change({ ...p, zoom: clampZoom(p.zoom * Math.exp(-e.deltaY * WHEEL_ZOOM_SPEED)) });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [interactive]);

  const boxHeightCss = boxWidthCss * loaded.aspect;

  return (
    <div ref={wrapRef} className={`flex items-center justify-center ${className}`} style={style}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        tabIndex={interactive ? 0 : undefined}
        style={{ width: cssSize.width, height: cssSize.height, touchAction: "none" }}
        className={
          interactive
            ? "cursor-grab rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-black active:cursor-grabbing"
            : ""
        }
        onPointerDown={(e) => {
          if (!interactive) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, start: placement };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !onPlacementChange || boxWidthCss <= 0) return;
          onPlacementChange({
            ...d.start,
            offsetX: d.start.offsetX + (e.clientX - d.x) / boxWidthCss,
            offsetY: d.start.offsetY + (e.clientY - d.y) / boxHeightCss,
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onKeyDown={(e) => {
          if (!interactive || !onPlacementChange) return;
          const step = KEY_STEP * (e.shiftKey ? 5 : 1);
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
          };
          const move = moves[e.key];
          if (!move) return;
          e.preventDefault();
          onPlacementChange({
            ...placement,
            offsetX: placement.offsetX + move[0],
            offsetY: placement.offsetY + move[1],
          });
        }}
      />
    </div>
  );
}
