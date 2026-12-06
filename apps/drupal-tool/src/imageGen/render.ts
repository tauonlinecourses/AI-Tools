/**
 * Canvas drawing for the image generator. The on-screen preview and the
 * downloaded PNG both go through `drawStyledImage`, so they always match.
 */
import {
  canvasBounds,
  coverScale,
  outputSize,
  type Placement,
  type Rect,
} from "./geometry";
import { loadMask, type ImageStyle, type MaskData } from "./styles";

/** A style with its mask and overlay pictures loaded, ready to draw. */
export interface LoadedStyle {
  style: ImageStyle;
  mask: MaskData;
  maskPath: Path2D;
  /** Mask box height / width. */
  aspect: number;
  overlays: { image: HTMLImageElement; placement: ImageStyle["overlays"][number]["placement"] }[];
  /** Output area in mask-box fractions (mask box plus overlays). */
  bounds: Rect;
}

export interface SourceImage {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/** Fill shown inside the mask before an image is uploaded. */
const PLACEHOLDER_FILL = "#d9d9d9";

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("טעינת התמונה נכשלה."));
    img.src = src;
  });
}

const styleCache = new Map<string, Promise<LoadedStyle>>();

export function loadStyle(style: ImageStyle): Promise<LoadedStyle> {
  let pending = styleCache.get(style.id);
  if (!pending) {
    pending = (async () => {
      const [mask, overlayImages] = await Promise.all([
        loadMask(style.mask),
        Promise.all(style.overlays.map((o) => loadImage(o.src))),
      ]);
      const aspect = mask.height / mask.width;
      const placements = style.overlays.map((o) => o.placement);
      return {
        style,
        mask,
        maskPath: new Path2D(mask.d),
        aspect,
        overlays: overlayImages.map((image, i) => ({ image, placement: placements[i] })),
        bounds: canvasBounds(placements, aspect),
      };
    })().catch((err: unknown) => {
      styleCache.delete(style.id);
      throw err;
    });
    styleCache.set(style.id, pending);
  }
  return pending;
}

/**
 * Draw the style onto a canvas that is exactly `outputSize(bounds, boxWidthPx)`
 * (in device pixels). Transparent outside the mask and overlays.
 */
export function drawStyledImage(
  ctx: CanvasRenderingContext2D,
  loaded: LoadedStyle,
  source: SourceImage | null,
  placement: Placement,
  boxWidthPx: number,
): void {
  const { mask, maskPath, aspect, bounds } = loaded;
  const boxW = boxWidthPx;
  const boxH = boxWidthPx * aspect;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Origin at the mask box's top-left corner.
  ctx.translate(-bounds.x * boxW, -bounds.y * boxH);
  const boxTransform = ctx.getTransform();

  // 1. The image, clipped to the mask. The clip survives setTransform.
  ctx.save();
  ctx.scale(boxW / mask.width, boxH / mask.height);
  ctx.clip(maskPath);
  ctx.setTransform(boxTransform);
  if (source) {
    const scale = coverScale(source.width, source.height, boxW, boxH) * placement.zoom;
    const w = source.width * scale;
    const h = source.height * scale;
    ctx.translate(boxW * (0.5 + placement.offsetX), boxH * (0.5 + placement.offsetY));
    ctx.rotate((placement.rotation * Math.PI) / 180);
    ctx.drawImage(source.image, -w / 2, -h / 2, w, h);
  } else {
    ctx.fillStyle = PLACEHOLDER_FILL;
    ctx.fillRect(0, 0, boxW, boxH);
  }
  ctx.restore();

  // 2. Overlays (for example the laurel frame), rotated around their centres.
  for (const { image, placement: o } of loaded.overlays) {
    const w = o.width * boxW;
    const h = o.height * boxH;
    ctx.save();
    ctx.translate((o.x + o.width / 2) * boxW, (o.y + o.height / 2) * boxH);
    ctx.rotate((o.rotation * Math.PI) / 180);
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  ctx.restore();
}

export type ExportFormat = "png" | "jpeg";

/** JPEG has no transparency, so the area outside the shape is filled with this. */
export const JPEG_BACKGROUND = "#f7f7f7";
const JPEG_QUALITY = 0.92;

/** Render at the style's export size. PNG keeps transparency; JPEG gets JPEG_BACKGROUND. */
export function exportStyledImage(
  loaded: LoadedStyle,
  source: SourceImage,
  placement: Placement,
  format: ExportFormat,
): Promise<Blob> {
  const boxWidthPx = loaded.style.exportBoxWidth;
  const { width, height } = outputSize(loaded.bounds, boxWidthPx, loaded.aspect);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("הדפדפן לא תומך ביצירת תמונה."));
  drawStyledImage(ctx, loaded, source, placement, boxWidthPx);
  if (format === "jpeg") {
    // Paint the background behind what is already drawn.
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = JPEG_BACKGROUND;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("יצירת הקובץ נכשלה."))),
      `image/${format}`,
      format === "jpeg" ? JPEG_QUALITY : undefined,
    );
  });
}

/** `photo.jpg` + style `circle` -> `photo-circle.png` (or `.jpg`). */
export function downloadFileName(
  originalName: string,
  styleId: string,
  format: ExportFormat = "png",
): string {
  const base = originalName.replace(/\.[^.]+$/, "").trim() || "image";
  return `${base}-${styleId}.${format === "jpeg" ? "jpg" : "png"}`;
}
