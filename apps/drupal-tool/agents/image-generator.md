# מחולל תמונות (image generator)

Upload one image, pick a style, place the image inside the mask, download a transparent PNG. Replaces the manual PowerPoint routine (duplicate slide, swap picture, save as picture).

Runs fully in the browser: no server route, no AI, no upload anywhere.

## Styles

Source of truth: the PowerPoint image styles deck (`מצגת תמונות.pptx`, kept outside the repo).

| id | Name (UI) | Mask | Overlay | Export box width |
|---|---|---|---|---|
| `circle` | עיגול | layout `mask1` (brush-edged circle) | none | 1200 px |
| `circles3` | שלושה עיגולים | layout `mask2` (three brush circles, one image across them) | none | 3000 px |
| `circle-laurel` | עיגול עם מסגרת מצטיינים | layout `mask1` | laurel frame from the slide labelled "מסכה של עיגול עם מסגרת מצטיינים בכנס" | 1200 px |

The laurel PNG in the deck is only 483×476 px, so at 1200 px it is upscaled about 2.7× and looks slightly soft. A higher-resolution laurel image would fix that (replace `generated/overlay-laurel.png`, keep the same aspect).

## How styles are extracted

`scripts/extract_image_styles.py` (Python 3, standard library only) reads the deck read-only and writes `src/imageGen/generated/`:

- `mask-<id>.json`: `{ width: 10000, height, d }`. The picture placeholder's custom shape (`a:custGeom`) as one SVG path. Each DrawingML path has its own `w`×`h` space that PowerPoint stretches to the shape box, so x and y are scaled separately (the three-circle path is not the same aspect as its box).
- `overlay-<id>.png` and `overlays.json`: overlay pictures and their position, size and rotation as fractions of the mask box (may be negative or above 1: the laurel reaches outside the circle).

```bash
python apps/drupal-tool/scripts/extract_image_styles.py "path/to/מצגת תמונות.pptx"
```

To add a style: add a layout name to `MASK_LAYOUTS` or a slide label to `OVERLAY_SLIDES` in the script, re-run it, then add an entry to `IMAGE_STYLES` in `src/imageGen/styles.ts` (and its loader in `MASK_LOADERS`).

Fill rule: both nonzero and even-odd give the same result for these masks (checked against PowerPoint's own render), so the canvas default is used.

## Code

| File | Role |
|---|---|
| `src/imageGen/geometry.ts` | Pure math: output bounds (mask box plus rotated overlays), cover scale, fit-to-area. Unit tested. |
| `src/imageGen/styles.ts` | Style registry; masks are lazy-loaded chunks (about 23 KB and 62 KB gzipped). |
| `src/imageGen/render.ts` | `drawStyledImage` (used by preview and download), `exportStyledImage` (PNG or JPEG), style/image loading. |
| `src/components/imageGen/StyledImageCanvas.tsx` | Canvas sized to its parent; drag, wheel zoom and arrow keys when interactive. |
| `src/components/imageGen/ImageGeneratorPanel.tsx` | The mode's UI. |
| `src/imageGen/imageGen.test.ts` | Geometry, file naming and extracted-data checks. |

## Behaviour

- Layout (RTL): controls on the right (style thumbnails in one row filling the section width, same height, each with a black border and showing the current image; selected = 2 px border at full opacity, others faded; name below the row; upload, zoom, rotation, horizontal and vertical position, reset, download), preview on the left on a checkerboard.
- Upload by button or drag-and-drop anywhere on the panel; one image at a time (a multi-file drop uses the first file). A new image resets the placement.
- Placement: zoom 50% to 500% (100% = image just covers the mask box), rotation −180° to 180°, horizontal and vertical position sliders (−100% to 100% of the mask box, right to left like the other sliders; the horizontal one moves the image the way the handle moves, the vertical one moves it down as the handle moves left), free drag (can go past the slider range); arrow keys move 1% (Shift 5%). Placement is kept when switching style.
- Download: two buttons side by side, הורדת PNG and הורדת JPEG (pinned to the bottom of the controls column; both disabled while one export runs). PNG: `<original name>-<style id>.png`, transparent outside the shape. JPEG: `.jpg`, quality 0.92, `#F7F7F7` background outside the shape (`JPEG_BACKGROUND` in `render.ts`) (JPEG has no transparency). Size is shown under the button.

## Out of scope (by decision)

- Name captions under the image.
- Batch processing of several photos.
- Decorative ripples (אדוות), logos and icons from the deck.
