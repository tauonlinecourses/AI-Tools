import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Spinner } from "@workspace/ui";
import {
  clampZoom,
  DEFAULT_PLACEMENT,
  MAX_ZOOM,
  MIN_ZOOM,
  outputSize,
  type Placement,
} from "../../imageGen/geometry";
import {
  downloadFileName,
  exportStyledImage,
  loadImage,
  loadStyle,
  type ExportFormat,
  type LoadedStyle,
  type SourceImage,
} from "../../imageGen/render";
import { IMAGE_STYLES } from "../../imageGen/styles";
import { StyledImageCanvas } from "./StyledImageCanvas";

interface Upload extends SourceImage {
  name: string;
}

/** Space (px) between a style thumbnail's box and the shape drawn in it. */
const THUMB_INSET = 8;

/** Light checkerboard so transparent areas read as transparent. */
const CHECKERBOARD = {
  backgroundColor: "#ffffff",
  backgroundImage:
    "linear-gradient(45deg, #f1f1f1 25%, transparent 25%), linear-gradient(-45deg, #f1f1f1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f1f1 75%), linear-gradient(-45deg, transparent 75%, #f1f1f1 75%)",
  backgroundSize: "20px 20px",
  backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0",
};

export function ImageGeneratorPanel() {
  const [styles, setStyles] = useState<LoadedStyle[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [styleId, setStyleId] = useState(IMAGE_STYLES[0].id);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [placement, setPlacement] = useState<Placement>(DEFAULT_PLACEMENT);
  const [dragOver, setDragOver] = useState(false);
  /** The format currently being exported, if any. */
  const [downloading, setDownloading] = useState<ExportFormat | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(IMAGE_STYLES.map(loadStyle))
      .then((loaded) => !cancelled && setStyles(loaded))
      .catch(() => !cancelled && setLoadError("טעינת הסגנונות נכשלה. נסו לרענן את העמוד."));
    return () => {
      cancelled = true;
    };
  }, []);

  const onFile = async (file: File | undefined) => {
    setUploadError("");
    setDownloadError("");
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setUploadError("הקובץ שנבחר אינו תמונה.");
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      setUpload({ name: file.name, image, width: image.naturalWidth, height: image.naturalHeight });
      setPlacement(DEFAULT_PLACEMENT);
    } catch {
      setUploadError("לא ניתן לפתוח את התמונה. נסו קובץ JPG או PNG.");
    } finally {
      // The decoded image stays usable after its URL is released.
      URL.revokeObjectURL(url);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const active = styles?.find((s) => s.style.id === styleId) ?? null;

  const download = async (format: ExportFormat) => {
    if (!active || !upload) return;
    setDownloading(format);
    setDownloadError("");
    try {
      const blob = await exportStyledImage(active, upload, placement, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = downloadFileName(upload.name, active.style.id, format);
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "ההורדה נכשלה.");
    } finally {
      setDownloading(null);
    }
  };

  if (loadError) {
    return <p className="text-sm text-danger">{loadError}</p>;
  }
  if (!styles || !active) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const exportSize = outputSize(active.bounds, active.style.exportBoxWidth, active.aspect);

  return (
    <div
      className="flex h-full min-h-[28rem] gap-6"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void onFile(e.dataTransfer.files[0]);
      }}
    >
      {/* Controls (right side in RTL) */}
      <aside className="flex min-h-0 w-72 shrink-0 flex-col">
        {/* Settings scroll; the download footer below stays pinned to the bottom. */}
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pb-4">
          <Section title="סגנון">
            <div className="flex w-full gap-2" role="radiogroup" aria-label="סגנון">
              {styles.map((s) => {
                const selected = s.style.id === styleId;
                // Width / height of the style's output. Used as the flex grow
                // factor so the row fills the section and all tiles share a height.
                const ratio = s.bounds.width / (s.bounds.height * s.aspect);
                return (
                  <button
                    key={s.style.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={s.style.name}
                    title={s.style.name}
                    onClick={() => setStyleId(s.style.id)}
                    style={{ flex: `${ratio} 1 0`, minWidth: 0 }}
                    className={`rounded-control border-black bg-white p-1.5 outline-none transition-opacity duration-fast focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2 ${
                      selected ? "border-2 opacity-100" : "border opacity-50 hover:opacity-100"
                    }`}
                  >
                    <StyledImageCanvas
                      loaded={s}
                      source={upload}
                      placement={placement}
                      // Inner padding: the canvas fits inside it, so the shape is drawn
                      // a little smaller while the tile keeps its size (the aspect
                      // ratio sets this box's outer size, padding included).
                      className="w-full"
                      style={{
                        aspectRatio: String(ratio),
                        padding: THUMB_INSET,
                        boxSizing: "border-box",
                      }}
                    />
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-surface-600">{active.style.name}</p>
          </Section>

          <Section title="תמונה">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <Button
              variant={upload ? "secondary" : "primary"}
              onClick={() => fileRef.current?.click()}
              className="w-full"
            >
              {upload ? "החלפת תמונה" : "העלאת תמונה"}
            </Button>
            {upload && (
              <p className="truncate text-xs text-surface-500" dir="auto" title={upload.name}>
                {upload.name} ({upload.width}×{upload.height})
              </p>
            )}
            {uploadError && <p className="text-xs text-danger">{uploadError}</p>}
          </Section>

          <Section title="מיקום התמונה">
            <RangeField
              label="הגדלה"
              value={placement.zoom}
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              display={`${Math.round(placement.zoom * 100)}%`}
              disabled={!upload}
              onChange={(zoom) => setPlacement({ ...placement, zoom: clampZoom(zoom) })}
            />
            <RangeField
              label="סיבוב"
              value={placement.rotation}
              min={-180}
              max={180}
              step={1}
              display={`${Math.round(placement.rotation)}°`}
              disabled={!upload}
              onChange={(rotation) => setPlacement({ ...placement, rotation })}
            />
            {/* Offsets are fractions of the mask box. RTL like the other sliders;
                the horizontal value is negated so moving the handle left moves
                the image left. */}
            <RangeField
              label="מיקום אופקי"
              value={-placement.offsetX}
              min={-OFFSET_RANGE}
              max={OFFSET_RANGE}
              step={0.005}
              display={`${Math.round(placement.offsetX * 100)}%`}
              disabled={!upload}
              onChange={(v) => setPlacement({ ...placement, offsetX: -v })}
            />
            <RangeField
              label="מיקום אנכי"
              value={placement.offsetY}
              min={-OFFSET_RANGE}
              max={OFFSET_RANGE}
              step={0.005}
              display={`${Math.round(placement.offsetY * 100)}%`}
              disabled={!upload}
              onChange={(offsetY) => setPlacement({ ...placement, offsetY })}
            />
            <p className="text-xs leading-relaxed text-surface-500">
              גררו את התמונה בתצוגה כדי למקם אותה. גלגלת העכבר משנה את ההגדלה, והחצים במקלדת מזיזים בעדינות.
            </p>
            <Button
              variant="secondary"
              size="sm"
              disabled={!upload}
              onClick={() => setPlacement(DEFAULT_PLACEMENT)}
              className="self-end"
            >
              איפוס הכל
            </Button>
          </Section>
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-surface-200 pt-4">
          <div className="flex gap-2">
            <Button
              onClick={() => void download("png")}
              disabled={!upload || downloading !== null}
              loading={downloading === "png"}
              className="flex-1"
            >
              הורדת PNG
            </Button>
            <Button
              variant="secondary"
              onClick={() => void download("jpeg")}
              disabled={!upload || downloading !== null}
              loading={downloading === "jpeg"}
              className="flex-1"
            >
              הורדת JPEG
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-surface-500">
            {exportSize.width}×{exportSize.height} פיקסלים. PNG עם רקע שקוף, JPEG עם רקע אפור בהיר (צבע הרקע בדרופל).
          </p>
          {downloadError && <p className="text-xs text-danger">{downloadError}</p>}
        </div>
      </aside>

      {/* Preview (left side in RTL) */}
      <div
        className={`relative min-w-0 flex-1 rounded-control border p-6 ${
          dragOver ? "border-2 border-dashed border-black" : "border-surface-200"
        }`}
        style={CHECKERBOARD}
      >
        <StyledImageCanvas
          loaded={active}
          source={upload}
          placement={placement}
          onPlacementChange={setPlacement}
          label={`תצוגה מקדימה: ${active.style.name}`}
          className="h-full w-full"
        />
        {!upload && (
          // Until an image is loaded, the whole preview area opens the file picker.
          // After that, clicks belong to the canvas (dragging the image).
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="group absolute inset-0 z-10 flex cursor-pointer items-center justify-center rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-black"
          >
            <span className="rounded-control bg-white/90 px-4 py-2 text-sm text-surface-600 shadow-sm transition-colors duration-fast group-hover:bg-white group-hover:text-surface-900">
              העלו תמונה או גררו אותה לכאן
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-surface-900">{title}</h3>
      {children}
    </section>
  );
}

/** Position sliders go from -100% to 100% of the mask box (dragging can go further). */
const OFFSET_RANGE = 1;

/** Unfilled part of the slider track (surface-300). */
const TRACK_COLOR = "#d1d5db";
/** Track height in px. The thumb is a white circle THUMB_SIZE px across. */
const TRACK_HEIGHT = 12;
const THUMB_SIZE = 20;

/**
 * Slider styles (square track, white round thumb). Kept as plain CSS in the component (not Tailwind
 * arbitrary variants) so they apply even when the host's Tailwind build
 * has not picked up new class names.
 */
const RANGE_CSS = `
.imggen-range { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: ${TRACK_HEIGHT}px; margin: 0; border-radius: 0; cursor: pointer; outline: none; }
.imggen-range:disabled { cursor: not-allowed; }
.imggen-range:focus-visible { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #000; }
.imggen-range::-webkit-slider-runnable-track { height: ${TRACK_HEIGHT}px; background: transparent; border: 0; }
.imggen-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: ${THUMB_SIZE}px; height: ${THUMB_SIZE}px; margin-top: ${(TRACK_HEIGHT - THUMB_SIZE) / 2}px; border: 2px solid #000; border-radius: 50%; background: #fff; box-sizing: border-box; }
.imggen-range::-moz-range-track { height: ${TRACK_HEIGHT}px; background: transparent; border: 0; }
.imggen-range::-moz-range-thumb { width: ${THUMB_SIZE}px; height: ${THUMB_SIZE}px; border: 2px solid #000; border-radius: 50%; background: #fff; box-sizing: border-box; }
`;

function RangeField({
  label,
  value,
  min,
  max,
  step,
  display,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  // Clamp for display: dragging the image can take it past the slider's range.
  const percent = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  return (
    <label className={`flex flex-col gap-1 text-xs ${disabled ? "opacity-50" : ""}`}>
      <style>{RANGE_CSS}</style>
      <span className="flex justify-between text-surface-700">
        <span>{label}</span>
        <span className="tabular-nums" dir="ltr">
          {display}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        // Square track with a black fill up to the value (from the right, since
        // the panel is RTL) and a white round thumb.
        style={{
          background: `linear-gradient(to left, #000 ${percent}%, ${TRACK_COLOR} ${percent}%)`,
        }}
        className="imggen-range"
      />
    </label>
  );
}
