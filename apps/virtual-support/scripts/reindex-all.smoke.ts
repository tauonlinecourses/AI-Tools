/**
 * Re-index every page in the knowledge base (real Supabase + OpenAI).
 *
 *   pnpm --filter virtual-support reindex
 *
 * Run once after a chunker change (CHUNKER_VERSION bump). Pages whose chunks
 * are already current are skipped, so a re-run only redoes the failures.
 * Costs OpenAI embedding tokens for every page that is rebuilt.
 */
import { describe, expect, it } from "vitest";
import { createVsServiceClient } from "../server/vsSupabase";
import { reindexDocument } from "../server/chunkAndEmbed";
import { CHUNKER_VERSION } from "../server/docPlainText";

describe("reindex all pages", () => {
  it("rebuilds chunks for every page", async () => {
    const client = createVsServiceClient();
    const { data: docs, error } = await client
      .from("documents")
      .select("id, title, body")
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);

    console.log(`\nChunker v${CHUNKER_VERSION} — ${docs?.length ?? 0} pages`);
    let rebuilt = 0;
    let skipped = 0;
    let chunks = 0;
    const failed: string[] = [];

    for (const doc of docs ?? []) {
      const title = (doc.title as string) ?? "";
      try {
        const r = await reindexDocument(client, doc.id as string, title, (doc.body as string) ?? "");
        if (r.skipped) skipped += 1;
        else {
          rebuilt += 1;
          chunks += r.chunkCount;
          console.log(`  ✓ ${title} (${r.chunkCount} chunks)`);
        }
      } catch (err) {
        failed.push(title);
        console.log(`  ✗ ${title}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    console.log(
      `\nrebuilt ${rebuilt} (${chunks} chunks) · already current ${skipped} · failed ${failed.length}`
    );
    expect(failed, "some pages failed; run again to retry them").toEqual([]);
  });
});
