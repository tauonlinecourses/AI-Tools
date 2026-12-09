/**
 * Virtual Support data BFF actions (folders, documents, search indexing,
 * image upload, answer votes).
 * Runs with service_role after Platform auth on the API route.
 */

import { createVsServiceClient } from "./vsSupabase.js";
import { reindexDocument } from "./chunkAndEmbed.js";
import { documentContentHash } from "./docPlainText.js";
import { DataActionError } from "./dataErrors.js";

const DOC_IMAGES_BUCKET = "doc-images";

// Input limits. Vercel also caps a request body at ~4.5 MB, so the page body
// limit stays well under that (Hebrew is 2 bytes per char in UTF-8).
export const MAX_FOLDER_NAME_CHARS = 200;
export const MAX_TITLE_CHARS = 300;
export const MAX_BODY_CHARS = 1_000_000;
/** Same as the doc-images bucket's file_size_limit (001_init.sql). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Same as the doc-images bucket's allowed_mime_types (001_init.sql). */
const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

function checkLength(value: string, max: number, label: string): void {
  if (value.length > max) {
    throw new DataActionError(`${label} is too long (max ${max} characters)`);
  }
}

export type FolderRow = {
  id: string;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
};

export type DocumentRow = {
  id: string;
  folder_id: string | null;
  title: string;
  body: string;
  position: number;
  content_hash: string | null;
  created_at: string;
  updated_at: string;
};

function asRecord(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** A valid past ISO date (year 2000+), or null. Future dates are ignored. */
function importedUpdatedAt(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) return null;
  if (ms < Date.UTC(2000, 0, 1) || ms > Date.now() + 60_000) return null;
  return new Date(ms).toISOString();
}

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return typeof v === "string" ? v : null;
}

function extensionForMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    default:
      return "png";
  }
}

export async function runDataAction(
  action: string,
  payload?: unknown
): Promise<unknown> {
  const client = createVsServiceClient();
  const p = asRecord(payload);

  switch (action) {
    case "listFolders": {
      const { data, error } = await client
        .from("folders")
        .select("*")
        .order("position", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return { ok: true, folders: (data ?? []) as FolderRow[] };
    }

    case "createFolder": {
      const name = str(p.name).trim();
      if (!name) throw new DataActionError("Folder name is required");
      checkLength(name, MAX_FOLDER_NAME_CHARS, "Folder name");
      const { data: maxRow } = await client
        .from("folders")
        .select("position")
        .order("position", { ascending: false })
        .limit(1)
        .maybeSingle();
      const position = (maxRow?.position ?? -1) + 1;
      const { data, error } = await client
        .from("folders")
        .insert({ name, position })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      return { ok: true, folder: data as FolderRow };
    }

    case "renameFolder": {
      const id = str(p.id);
      const name = str(p.name).trim();
      if (!id) throw new DataActionError("Folder id is required");
      if (!name) throw new DataActionError("Folder name is required");
      checkLength(name, MAX_FOLDER_NAME_CHARS, "Folder name");
      const { data, error } = await client
        .from("folders")
        .update({ name })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      return { ok: true, folder: data as FolderRow };
    }

    case "deleteFolder": {
      const id = str(p.id);
      if (!id) throw new DataActionError("Folder id is required");
      // Move documents to unfiled, then delete folder.
      const { error: moveErr } = await client
        .from("documents")
        .update({ folder_id: null })
        .eq("folder_id", id);
      if (moveErr) throw new Error(moveErr.message);
      const { error } = await client.from("folders").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return { ok: true };
    }

    case "listDocuments": {
      const { data, error } = await client
        .from("documents")
        .select("*")
        .order("position", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return { ok: true, documents: (data ?? []) as DocumentRow[] };
    }

    case "getDocument": {
      const id = str(p.id);
      if (!id) throw new DataActionError("Document id is required");
      const { data, error } = await client
        .from("documents")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new DataActionError("Document not found", 404);
      return { ok: true, document: data as DocumentRow };
    }

    case "createDocument": {
      const title = str(p.title).trim();
      const body = str(p.body);
      const folderId = strOrNull(p.folderId);
      if (!title) throw new DataActionError("Title is required");
      checkLength(title, MAX_TITLE_CHARS, "Title");
      checkLength(body, MAX_BODY_CHARS, "Page body");

      const { data: maxRow } = await client
        .from("documents")
        .select("position")
        .order("position", { ascending: false })
        .limit(1)
        .maybeSingle();
      const position = (maxRow?.position ?? -1) + 1;
      const content_hash = documentContentHash(title, body);
      // Optional "last edited" from an import (e.g. the OneNote page date).
      const updatedAt = importedUpdatedAt(p.updatedAt);

      const { data, error } = await client
        .from("documents")
        .insert({
          title,
          body,
          folder_id: folderId,
          position,
          content_hash,
          ...(updatedAt ? { updated_at: updatedAt } : {}),
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);

      // Search indexing runs separately (indexDocument), so saving is fast.
      return { ok: true, document: data as DocumentRow };
    }

    case "updateDocument": {
      const id = str(p.id);
      const title = str(p.title).trim();
      const body = str(p.body);
      const folderId =
        "folderId" in p ? strOrNull(p.folderId) : undefined;
      if (!id) throw new DataActionError("Document id is required");
      if (!title) throw new DataActionError("Title is required");
      checkLength(title, MAX_TITLE_CHARS, "Title");
      checkLength(body, MAX_BODY_CHARS, "Page body");

      const content_hash = documentContentHash(title, body);
      const update: Record<string, unknown> = {
        title,
        body,
        content_hash,
      };
      if (folderId !== undefined) {
        update.folder_id = folderId;
      }

      const { data, error } = await client
        .from("documents")
        .update(update)
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw new Error(error.message);

      // Search indexing runs separately (indexDocument), so saving is fast.
      return { ok: true, document: data as DocumentRow };
    }

    case "indexDocument": {
      // Re-index one page for search (chunks + embeddings). Called by the
      // browser right after a save; reads the saved page, so it always
      // indexes the latest version. No-op when the content is unchanged.
      const id = str(p.id);
      if (!id) throw new DataActionError("Document id is required");
      const { data, error } = await client
        .from("documents")
        .select("id, title, body")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new DataActionError("Document not found", 404);
      try {
        const result = await reindexDocument(client, data.id, data.title, data.body);
        return { ok: true, ...result };
      } catch (embedErr) {
        const message =
          embedErr instanceof Error ? embedErr.message : String(embedErr);
        console.error(
          JSON.stringify({ event: "vs_reindex_failed", documentId: id, error: message })
        );
        throw new Error(`Indexing failed: ${message}`);
      }
    }

    case "deleteDocument": {
      const id = str(p.id);
      if (!id) throw new DataActionError("Document id is required");
      // doc_chunks cascade via FK
      const { error } = await client.from("documents").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return { ok: true };
    }

    case "uploadImage": {
      const base64 = str(p.base64);
      const mimeRaw = str(p.mime).toLowerCase() || "image/png";
      if (!base64) throw new DataActionError("base64 is required");
      if (mimeRaw === "image/svg+xml") {
        return { ok: false, message: "SVG uploads are not allowed" };
      }
      const mime = mimeRaw === "image/jpg" ? "image/jpeg" : mimeRaw;
      if (!ALLOWED_IMAGE_MIMES.has(mime)) {
        return {
          ok: false,
          message: "Only PNG, JPEG, GIF and WebP images are allowed",
        };
      }
      const buffer = Buffer.from(base64, "base64");
      if (buffer.length === 0) {
        return { ok: false, message: "The image is empty or not valid base64" };
      }
      if (buffer.length > MAX_IMAGE_BYTES) {
        return {
          ok: false,
          message: `The image is too large (max ${MAX_IMAGE_BYTES / 1024 / 1024} MB)`,
        };
      }
      const ext = extensionForMime(mime);
      const day = new Date().toISOString().slice(0, 10);
      const id = crypto.randomUUID();
      const path = `${day}/${id}.${ext}`;

      const { error } = await client.storage
        .from(DOC_IMAGES_BUCKET)
        .upload(path, buffer, {
          contentType: mime,
          upsert: false,
          cacheControl: "3600",
        });
      if (error) {
        console.error(
          JSON.stringify({ event: "vs_image_upload_failed", error: error.message })
        );
        return { ok: false, message: "Image upload failed" };
      }

      const { data } = client.storage
        .from(DOC_IMAGES_BUCKET)
        .getPublicUrl(path);
      const publicUrl = data?.publicUrl?.trim();
      if (!publicUrl) {
        return {
          ok: false,
          message: "Upload succeeded but no public URL returned",
        };
      }
      return { ok: true, publicUrl, path };
    }

    case "rateAnswer": {
      // 👍/👎 on an anonymous ask_log row; vote null clears it.
      const logId = str(p.logId);
      if (!logId) throw new DataActionError("logId is required");
      const vote = p.vote === "up" || p.vote === "down" ? p.vote : null;
      if (p.vote !== null && vote === null) {
        throw new DataActionError("vote must be 'up', 'down' or null");
      }
      const comment =
        vote === "down" ? str(p.comment).trim().slice(0, 500) || null : null;
      const { error } = await client
        .from("ask_log")
        .update({
          vote,
          vote_comment: comment,
          voted_at: vote ? new Date().toISOString() : null,
        })
        .eq("id", logId);
      if (error) throw new Error(error.message);
      return { ok: true };
    }

    default:
      throw new DataActionError(`Unknown action: ${action}`);
  }
}
