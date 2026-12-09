/**
 * Keeps the chat in this browser tab's sessionStorage, so a reload, a tab the
 * browser put to sleep, or going back to the tool does not lose it. It is
 * cleared when the tab is closed. The saved chat belongs to one user: a
 * different login in the same tab never sees it.
 */

import type { AskSource, ChatTurn, Vote } from "./types";

export const CHAT_STORAGE_KEY = "virtual-support:chat";
/** Bump when the saved shape changes; older saves are then dropped. */
export const CHAT_STORAGE_VERSION = 1;

export type StoredChat = {
  sessionId: string;
  turns: ChatTurn[];
};

type SavedChat = StoredChat & {
  version: number;
  userId: string;
};

/** The minimal part of Storage used here (lets tests pass a fake). */
export type ChatStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** sessionStorage, or null where the browser blocks it. */
export function tabStorage(): ChatStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isSource(value: unknown): value is AskSource {
  const s = value as AskSource;
  return (
    typeof s === "object" &&
    s !== null &&
    typeof s.documentId === "string" &&
    typeof s.title === "string"
  );
}

function isTurn(value: unknown): value is ChatTurn {
  const t = value as ChatTurn;
  if (typeof t !== "object" || t === null) return false;
  if (t.role !== "user" && t.role !== "assistant") return false;
  if (typeof t.content !== "string") return false;
  if (t.sources !== undefined && !(Array.isArray(t.sources) && t.sources.every(isSource))) {
    return false;
  }
  if (t.logId !== undefined && typeof t.logId !== "string") return false;
  const votes: (Vote | null | undefined)[] = ["up", "down", null, undefined];
  return votes.includes(t.vote);
}

/** Saved chat for this user, or null (none, old format, other user, damaged). */
export function loadChat(
  userId: string,
  store: ChatStore | null = tabStorage()
): StoredChat | null {
  if (!store) return null;
  try {
    const raw = store.getItem(CHAT_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedChat;
    const valid =
      saved?.version === CHAT_STORAGE_VERSION &&
      saved.userId === userId &&
      typeof saved.sessionId === "string" &&
      saved.sessionId.length > 0 &&
      Array.isArray(saved.turns) &&
      saved.turns.every(isTurn);
    if (!valid) {
      store.removeItem(CHAT_STORAGE_KEY);
      return null;
    }
    return { sessionId: saved.sessionId, turns: saved.turns };
  } catch {
    clearChat(store);
    return null;
  }
}

/**
 * Save the chat. Error answers are left out. Fails quietly (storage full or
 * blocked): the chat keeps working, it just is not kept.
 */
export function saveChat(
  userId: string,
  chat: StoredChat,
  store: ChatStore | null = tabStorage()
): void {
  if (!store) return;
  const turns = chat.turns.filter((t) => !t.failed);
  try {
    if (turns.length === 0) {
      store.removeItem(CHAT_STORAGE_KEY);
      return;
    }
    const saved: SavedChat = {
      version: CHAT_STORAGE_VERSION,
      userId,
      sessionId: chat.sessionId,
      turns,
    };
    store.setItem(CHAT_STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Quota exceeded or storage blocked: keep the chat in memory only.
  }
}

export function clearChat(store: ChatStore | null = tabStorage()): void {
  try {
    store?.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Nothing to do.
  }
}
