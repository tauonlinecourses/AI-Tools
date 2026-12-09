import { describe, expect, it, vi } from "vitest";
import {
  MAX_BODY_CHARS,
  MAX_FOLDER_NAME_CHARS,
  MAX_IMAGE_BYTES,
  MAX_TITLE_CHARS,
  runDataAction,
} from "./dataHandler";
import { DataActionError } from "./dataErrors";

// Every case below fails validation before any database or storage call, so
// the client is a stand-in that fails loudly if it is ever used. (A real
// Supabase client cannot even be created on Node 20, which CI runs.)
vi.mock("./vsSupabase", () => ({
  createVsServiceClient: () =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          throw new Error(`Test reached the database client (.${String(prop)})`);
        },
      }
    ),
}));

async function expectInputError(
  action: string,
  payload: unknown,
  statusCode = 400
): Promise<void> {
  const err = await runDataAction(action, payload).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(DataActionError);
  expect((err as DataActionError).statusCode).toBe(statusCode);
}

describe("runDataAction input checks", () => {
  it("uses the stand-in client, never a real one", async () => {
    await expect(runDataAction("listFolders")).rejects.toThrow(
      /Test reached the database client/
    );
  });

  it("rejects unknown actions", async () => {
    await expectInputError("dropTable", {});
  });

  it("rejects missing and too-long folder names", async () => {
    await expectInputError("createFolder", { name: "  " });
    await expectInputError("createFolder", {
      name: "x".repeat(MAX_FOLDER_NAME_CHARS + 1),
    });
    await expectInputError("renameFolder", {
      id: "f1",
      name: "x".repeat(MAX_FOLDER_NAME_CHARS + 1),
    });
  });

  it("rejects too-long titles and bodies on create and update", async () => {
    const longTitle = "x".repeat(MAX_TITLE_CHARS + 1);
    const longBody = "x".repeat(MAX_BODY_CHARS + 1);
    await expectInputError("createDocument", { title: longTitle, body: "" });
    await expectInputError("createDocument", { title: "ok", body: longBody });
    await expectInputError("updateDocument", {
      id: "d1",
      title: longTitle,
      body: "",
    });
    await expectInputError("updateDocument", {
      id: "d1",
      title: "ok",
      body: longBody,
    });
  });

  it("uses the same title limit as the OneNote importer", async () => {
    const { MAX_IMPORT_TITLE_CHARS } = await import("../src/lib/onenoteImport");
    expect(MAX_TITLE_CHARS).toBe(MAX_IMPORT_TITLE_CHARS);
  });

  it("rejects an invalid vote", async () => {
    await expectInputError("rateAnswer", { logId: "l1", vote: "maybe" });
  });
});

describe("uploadImage checks", () => {
  const png = Buffer.from("fake png bytes").toString("base64");

  it("refuses SVG and non-allowed types", async () => {
    for (const mime of ["image/svg+xml", "image/bmp", "text/html"]) {
      const result = (await runDataAction("uploadImage", {
        base64: png,
        mime,
      })) as { ok: boolean };
      expect(result.ok).toBe(false);
    }
  });

  it("refuses images over the bucket limit", async () => {
    const big = Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64");
    const result = (await runDataAction("uploadImage", {
      base64: big,
      mime: "image/png",
    })) as { ok: boolean; message?: string };
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/too large/);
  });

  it("refuses input that decodes to nothing", async () => {
    const result = (await runDataAction("uploadImage", {
      base64: "!!!",
      mime: "image/png",
    })) as { ok: boolean };
    expect(result.ok).toBe(false);
  });
});
