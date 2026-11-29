import { useState, useCallback } from "react";
import type { TaskId } from "./server/tasks";
import type { ChatUsage, Message } from "./server/types";

export type { TaskId, Message, ChatUsage };

/** Model and sampling settings come from the task on the server. */
export type AskOptions = {
  task: TaskId;
  messages: Message[];
  systemPrompt?: string;
};

export type AskResult = {
  content: string;
  /** Null when the provider omits token counts. */
  usage: ChatUsage | null;
};

type AuthClient = { authFetch: typeof fetch };

async function loadAuthClient(): Promise<AuthClient | null> {
  try {
    // Prefer a normal dynamic import so Vite rewrites `@workspace/auth/client`
    // for the browser. `new Function(import)` bypasses Vite and leaves a bare
    // specifier that fails at runtime → no auth header → /api/chat 401.
    try {
      return await import("@workspace/auth/client");
    } catch {
      const importer = new Function(
        "specifier",
        "return import(specifier)"
      ) as (specifier: string) => Promise<AuthClient>;
      return await importer("@workspace/auth/client");
    }
  } catch {
    return null;
  }
}

/** POST /api/chat with the Platform JWT. Returns content and token usage. */
export async function aiChatResult(options: AskOptions): Promise<AskResult> {
  const auth = await loadAuthClient();
  const res = await (auth?.authFetch ?? fetch)("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });

  if (!res.ok) {
    const error = await res.text().catch(() => res.statusText);
    throw new Error(`AI request failed (${res.status}): ${error}`);
  }

  const data = (await res.json()) as { content?: unknown; usage?: ChatUsage | null };
  return {
    content: typeof data.content === "string" ? data.content : "",
    usage: data.usage ?? null,
  };
}

/** Same as aiChatResult, returning only the text. */
export async function aiChat(options: AskOptions): Promise<string> {
  return (await aiChatResult(options)).content;
}

/**
 * React hook. Use this in tool components.
 *
 * const { ask, loading, error, usage } = useAI();
 * const text = await ask({ task: "tool-starter.example", messages: [{ role: "user", content }] });
 */
export function useAI() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<ChatUsage | null>(null);

  const ask = useCallback(async (options: AskOptions): Promise<string | null> => {
    setLoading(true);
    setError(null);
    try {
      const result = await aiChatResult(options);
      setUsage(result.usage);
      return result.content;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      setError(msg);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  return { ask, loading, error, usage };
}
