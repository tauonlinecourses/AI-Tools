import { describe, expect, it } from "vitest";
import {
  CHAT_STORAGE_KEY,
  CHAT_STORAGE_VERSION,
  type ChatStore,
  clearChat,
  loadChat,
  saveChat,
} from "./chatStorage";
import type { ChatTurn } from "./types";

function memoryStore(): ChatStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const turns: ChatTurn[] = [
  { role: "user", content: "איך מגישים?" },
  {
    role: "assistant",
    content: "דרך הטופס [1].",
    sources: [
      {
        documentId: "d1",
        title: "הגשה",
        folderName: null,
        excerpt: "…",
        similarity: 0.8,
      },
    ],
    logId: "log-1",
    vote: "up",
  },
];

describe("chatStorage", () => {
  it("saves and loads the chat for the same user", () => {
    const store = memoryStore();
    saveChat("u1", { sessionId: "s1", turns }, store);
    expect(loadChat("u1", store)).toEqual({ sessionId: "s1", turns });
  });

  it("does not give the chat to a different user, and deletes it", () => {
    const store = memoryStore();
    saveChat("u1", { sessionId: "s1", turns }, store);
    expect(loadChat("u2", store)).toBeNull();
    expect(store.data.has(CHAT_STORAGE_KEY)).toBe(false);
  });

  it("drops a save from an older format version", () => {
    const store = memoryStore();
    store.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({ version: CHAT_STORAGE_VERSION - 1, userId: "u1", sessionId: "s1", turns })
    );
    expect(loadChat("u1", store)).toBeNull();
    expect(store.data.has(CHAT_STORAGE_KEY)).toBe(false);
  });

  it("drops damaged data", () => {
    const store = memoryStore();
    store.setItem(CHAT_STORAGE_KEY, "{not json");
    expect(loadChat("u1", store)).toBeNull();

    store.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        version: CHAT_STORAGE_VERSION,
        userId: "u1",
        sessionId: "s1",
        turns: [{ role: "system", content: "x" }],
      })
    );
    expect(loadChat("u1", store)).toBeNull();
  });

  it("leaves error answers out and removes the save when nothing is left", () => {
    const store = memoryStore();
    saveChat(
      "u1",
      {
        sessionId: "s1",
        turns: [...turns, { role: "assistant", content: "שגיאה", failed: true }],
      },
      store
    );
    expect(loadChat("u1", store)?.turns).toEqual(turns);

    saveChat("u1", { sessionId: "s1", turns: [] }, store);
    expect(store.data.has(CHAT_STORAGE_KEY)).toBe(false);
  });

  it("fails quietly when storage is full, blocked or missing", () => {
    const throwing: ChatStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => saveChat("u1", { sessionId: "s1", turns }, throwing)).not.toThrow();
    expect(loadChat("u1", throwing)).toBeNull();
    expect(() => clearChat(throwing)).not.toThrow();
    expect(loadChat("u1", null)).toBeNull();
  });
});
