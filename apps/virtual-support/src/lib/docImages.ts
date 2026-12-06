/**
 * Upload pasted images via BFF to the public `doc-images` bucket.
 */

import { isDataConfigured } from "./config";
import { uploadImage } from "./dataClient";

export interface UploadPastedImageResult {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  publicUrl?: string;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) return null;
  const mime = match[1]!.toLowerCase();
  const b64 = match[2]!;
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Upload every inline `data:image/…` <img> in the HTML and point it at the
 * uploaded URL. Images that fail to upload are removed and counted.
 */
export async function uploadDataImages(
  html: string
): Promise<{ html: string; failed: number }> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return { html, failed: 0 };

  let failed = 0;
  const imgs = Array.from(root.querySelectorAll("img"));
  for (const img of imgs) {
    const src = img.getAttribute("src") ?? "";
    if (!src.startsWith("data:image/")) continue;
    const blob = dataUrlToBlob(src);
    const result = blob ? await uploadPastedImage(blob) : null;
    if (result?.ok && result.publicUrl) {
      img.setAttribute("src", result.publicUrl);
    } else {
      img.remove();
      failed += 1;
    }
  }
  return { html: root.innerHTML, failed };
}

export async function uploadPastedImage(
  blob: Blob
): Promise<UploadPastedImageResult> {
  if (!isDataConfigured) return { ok: false, skipped: true };

  let mime = (blob.type || "").toLowerCase();
  if (!mime.startsWith("image/")) {
    mime = "image/png";
  }
  if (mime === "image/svg+xml") {
    return { ok: false, message: "SVG uploads are not allowed" };
  }

  try {
    const base64 = await blobToBase64(blob);
    return await uploadImage({ base64, mime });
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Image upload failed",
    };
  }
}
