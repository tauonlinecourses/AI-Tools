export type Folder = {
  id: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type Document = {
  id: string;
  folderId: string | null;
  title: string;
  body: string;
  position: number;
  contentHash: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AskSource = {
  documentId: string;
  title: string;
  folderName: string | null;
  excerpt: string;
  similarity: number;
};

export type AskResult = {
  /** `[n]` markers in the answer refer to sources[n - 1]. */
  answer: string;
  /** Only the pages cited in the answer; empty when nothing is cited. */
  sources: AskSource[];
  /** true → sources are exactly the cited pages; sources[0] opens automatically. */
  cited: boolean;
  /** ask_log row id for 👍/👎 (absent if logging failed). */
  logId?: string;
};

export type Vote = "up" | "down";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  sources?: AskSource[];
  logId?: string;
  vote?: Vote | null;
  /** Error message shown in place of an answer; not saved with the chat. */
  failed?: boolean;
};

/** Search-index state of a page after a save (absent = up to date). */
export type IndexStatus = "indexing" | "failed";
