import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reindexDocument } from "./chunkAndEmbed";
import { CHUNK_SIZE, chunkIndexHash, documentContentHash } from "./docPlainText";
import { EMBED_MAX_BATCH, embedTexts } from "./embedCore";

vi.mock("./embedCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./embedCore")>()),
  embedTexts: vi.fn(async (texts: string[]) => ({
    embeddings: texts.map(() => [0.1, 0.2]),
    model: "test",
    dimensions: 2,
    tokens: 1,
  })),
}));

type Call = { table: string; action: string; args: unknown[] };

/**
 * Minimal stand-in for the Supabase query builder: records every call and
 * resolves each query with `{ data, error: null }`. `existingHash` is what
 * the "select current chunks" query returns.
 */
function fakeClient(existingHash: string | null) {
  const calls: Call[] = [];
  const from = (table: string) => {
    let action = "";
    const builder = {
      select: (...args: unknown[]) => record("select", args),
      delete: (...args: unknown[]) => record("delete", args),
      insert: (...args: unknown[]) => record("insert", args),
      update: (...args: unknown[]) => record("update", args),
      eq: () => builder,
      or: () => builder,
      limit: () => builder,
      then: (resolve: (v: unknown) => void) => {
        const data =
          action === "select" && existingHash !== null
            ? [{ id: "c1", content_hash: existingHash }]
            : [];
        resolve({ data, error: null });
      },
    };
    function record(name: string, args: unknown[]) {
      if (!action) {
        action = name;
        calls.push({ table, action: name, args });
      }
      return builder;
    }
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, calls };
}

const embedMock = vi.mocked(embedTexts);

beforeEach(() => {
  embedMock.mockClear();
});

describe("reindexDocument", () => {
  it("skips all work when the content hash is unchanged", async () => {
    const { client, calls } = fakeClient(chunkIndexHash("כותרת", "<p>גוף</p>"));

    const result = await reindexDocument(client, "doc1", "כותרת", "<p>גוף</p>");

    expect(result).toEqual({ chunkCount: 0, skipped: true });
    expect(embedMock).not.toHaveBeenCalled();
    expect(calls.map((c) => c.action)).toEqual(["select"]);
  });

  it("replaces old chunks and stores the new hash when content changed", async () => {
    const { client, calls } = fakeClient("old-hash");

    const result = await reindexDocument(client, "doc1", "כותרת", "<p>גוף חדש</p>");

    expect(result).toEqual({ chunkCount: 1, skipped: false });
    expect(calls.map((c) => `${c.table}.${c.action}`)).toEqual([
      "doc_chunks.select",
      "doc_chunks.delete",
      "doc_chunks.insert",
      "documents.update",
    ]);
    const rows = calls.find((c) => c.action === "insert")!.args[0] as Array<{
      content: string;
      chunk_index: number;
      content_hash: string;
    }>;
    expect(rows).toHaveLength(1);
    // The title is part of the first chunk so title searches hit it.
    expect(rows[0]!.content).toBe("כותרת\n\nגוף חדש");
    expect(rows[0]!.content_hash).toBe(chunkIndexHash("כותרת", "<p>גוף חדש</p>"));
    // The page row keeps the plain content hash (the dashboard compares it).
    const update = calls.find((c) => c.action === "update")!.args[0];
    expect(update).toEqual({ content_hash: documentContentHash("כותרת", "<p>גוף חדש</p>") });
  });

  it("rebuilds chunks made by an older chunker version", async () => {
    // Before CHUNKER_VERSION, chunks stored the plain content hash.
    const { client } = fakeClient(documentContentHash("כותרת", "<p>גוף</p>"));

    const result = await reindexDocument(client, "doc1", "כותרת", "<p>גוף</p>");

    expect(result.skipped).toBe(false);
    expect(embedMock).toHaveBeenCalled();
  });

  it("indexes a page with an empty body by its title", async () => {
    const { client, calls } = fakeClient(null);

    const result = await reindexDocument(client, "doc1", "איפוס סיסמה", "");

    expect(result.chunkCount).toBe(1);
    const rows = calls.find((c) => c.action === "insert")!.args[0] as Array<{ content: string }>;
    expect(rows[0]!.content).toBe("איפוס סיסמה");
  });

  it("stores nothing for a page with no title and no text", async () => {
    const { client, calls } = fakeClient(null);

    const result = await reindexDocument(client, "doc1", "  ", "<p> </p>");

    expect(result).toEqual({ chunkCount: 0, skipped: false });
    expect(embedMock).not.toHaveBeenCalled();
    expect(calls.some((c) => c.action === "insert")).toBe(false);
  });

  it("embeds long pages in batches and numbers chunks in order", async () => {
    const { client, calls } = fakeClient(null);
    // Enough separate paragraphs for more than one embedding batch.
    const paragraphs = Array.from(
      { length: EMBED_MAX_BATCH + 5 },
      (_, i) => `<p>${String(i).padStart(3, "0")}${"א".repeat(CHUNK_SIZE - 10)}</p><div><br></div>`
    );

    const result = await reindexDocument(client, "doc1", "ארוך", paragraphs.join(""));

    expect(embedMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const [batch] of embedMock.mock.calls) {
      expect(batch.length).toBeLessThanOrEqual(EMBED_MAX_BATCH);
    }
    const rows = calls.find((c) => c.action === "insert")!.args[0] as Array<{
      chunk_index: number;
    }>;
    expect(rows).toHaveLength(result.chunkCount);
    expect(rows.map((r) => r.chunk_index)).toEqual(rows.map((_, i) => i));
  });

  it("leaves the page with no chunks when embedding fails (known gap)", async () => {
    // Old chunks are deleted before the new ones are embedded, so a failed
    // embedding call makes the page unsearchable until its next save.
    const { client, calls } = fakeClient("old-hash");
    embedMock.mockRejectedValueOnce(new Error("AI service is temporarily unavailable"));

    await expect(
      reindexDocument(client, "doc1", "כותרת", "<p>גוף</p>")
    ).rejects.toThrow("temporarily unavailable");
    expect(calls.map((c) => c.action)).toEqual(["select", "delete"]);
  });
});
