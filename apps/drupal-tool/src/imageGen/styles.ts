/**
 * Image generator styles. Masks and overlays come from the PowerPoint image
 * styles deck via `scripts/extract_image_styles.py` (output in ./generated).
 */
import type { OverlayPlacement } from "./geometry";
import overlayPlacements from "./generated/overlays.json";
import laurelUrl from "./generated/overlay-laurel.png";

/** A mask shape as an SVG path in a `width` x `height` box. */
export interface MaskData {
  width: number;
  height: number;
  d: string;
}

export type MaskId = "circle" | "circles3";

/** Masks are large path strings, so they load only when the panel opens. */
const MASK_LOADERS: Record<MaskId, () => Promise<MaskData>> = {
  circle: () => import("./generated/mask-circle.json").then((m) => m.default),
  circles3: () => import("./generated/mask-circles3.json").then((m) => m.default),
};

export interface StyleOverlay {
  src: string;
  placement: OverlayPlacement;
}

export interface ImageStyle {
  id: string;
  name: string;
  mask: MaskId;
  /** Drawn over the masked image, in order. */
  overlays: StyleOverlay[];
  /** Width of the mask box in the downloaded PNG, in pixels. */
  exportBoxWidth: number;
}

function placement(id: keyof typeof overlayPlacements): OverlayPlacement {
  const { x, y, width, height, rotation } = overlayPlacements[id];
  return { x, y, width, height, rotation };
}

export const IMAGE_STYLES: ImageStyle[] = [
  { id: "circle", name: "עיגול", mask: "circle", overlays: [], exportBoxWidth: 1200 },
  {
    id: "circles3",
    name: "שלושה עיגולים",
    mask: "circles3",
    overlays: [],
    exportBoxWidth: 3000,
  },
  {
    id: "circle-laurel",
    name: "עיגול עם מסגרת מצטיינים",
    mask: "circle",
    overlays: [{ src: laurelUrl, placement: placement("laurel") }],
    exportBoxWidth: 1200,
  },
];

const maskCache = new Map<MaskId, Promise<MaskData>>();

export function loadMask(id: MaskId): Promise<MaskData> {
  let pending = maskCache.get(id);
  if (!pending) {
    pending = MASK_LOADERS[id]().catch((err: unknown) => {
      maskCache.delete(id); // let a later attempt retry
      throw err;
    });
    maskCache.set(id, pending);
  }
  return pending;
}
