/**
 * Pure layout math for the image generator (no DOM), so it can be unit tested.
 *
 * Units: positions inside a style are fractions of the mask box (the
 * rectangle the mask shape is drawn in). (0, 0) is its top-left corner and
 * (1, 1) its bottom-right. Overlays may reach outside it.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A picture drawn over the masked image, as placed in the PowerPoint deck. */
export interface OverlayPlacement extends Rect {
  /** Clockwise, in degrees, around the overlay's centre (as in PowerPoint). */
  rotation: number;
}

/** How the uploaded image sits inside the mask. */
export interface Placement {
  /** 1 = the image just covers the mask box. */
  zoom: number;
  /** Image centre offset from the box centre, as fractions of the box size. */
  offsetX: number;
  offsetY: number;
  /** Clockwise, in degrees. */
  rotation: number;
}

export const DEFAULT_PLACEMENT: Placement = { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 };

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 5;

const UNIT_BOX: Rect = { x: 0, y: 0, width: 1, height: 1 };

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Axis-aligned bounds of a rectangle rotated around its centre.
 * `aspect` is box height / box width: rotation happens in real (square)
 * pixels, so fractions are converted to width units first.
 */
export function rotatedBounds(rect: Rect, rotationDeg: number, aspect: number): Rect {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = rect.width;
  const h = rect.height * aspect;
  const boundW = w * cos + h * sin;
  const boundH = w * sin + h * cos;
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return {
    x: cx - boundW / 2,
    y: cy - boundH / aspect / 2,
    width: boundW,
    height: boundH / aspect,
  };
}

export function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The area the output image must cover: the mask box plus every overlay. */
export function canvasBounds(overlays: OverlayPlacement[], aspect: number): Rect {
  return overlays.reduce(
    (acc, o) => unionRect(acc, rotatedBounds(o, o.rotation, aspect)),
    UNIT_BOX,
  );
}

/** Scale at which an image just covers a box (like CSS `object-fit: cover`). */
export function coverScale(imageW: number, imageH: number, boxW: number, boxH: number): number {
  return Math.max(boxW / imageW, boxH / imageH);
}

/** Pixel size of the output for a given mask-box width in pixels. */
export function outputSize(
  bounds: Rect,
  boxWidthPx: number,
  aspect: number,
): { width: number; height: number } {
  return {
    width: Math.round(bounds.width * boxWidthPx),
    height: Math.round(bounds.height * boxWidthPx * aspect),
  };
}

/** Largest mask-box width (px) at which the whole output fits in an area. */
export function fitBoxWidth(bounds: Rect, aspect: number, maxW: number, maxH: number): number {
  return Math.max(0, Math.min(maxW / bounds.width, maxH / (bounds.height * aspect)));
}
