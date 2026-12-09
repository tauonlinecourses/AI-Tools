import { useCallback, useEffect, useRef, useState } from "react";
import {
  getPlatformClient,
  getPlatformSession,
  isPlatformConfigured,
} from "@workspace/auth/client";
import { clearChat, loadChat, saveChat } from "./chatStorage";
import type { ChatTurn } from "./types";

const TAB_CHANNEL = "virtual-support-chat";

type TabMessage =
  | { type: "who-has"; sessionId: string }
  | { type: "mine"; sessionId: string };

async function currentUserId(): Promise<string | null> {
  try {
    return (await getPlatformSession())?.user.id ?? null;
  } catch {
    return null;
  }
}

/**
 * The chat's turns and log session id, kept in this tab's sessionStorage
 * (see chatStorage.ts). Restores the saved chat on load, saves on every
 * change, gives a duplicated tab its own session id, and deletes the save
 * when the user signs out.
 */
export function usePersistentChat() {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  // Random per chat; only groups this chat's questions in the log (anonymous).
  const [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID());
  // Saving starts only after the restore, so it never overwrites the save.
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const userIdRef = useRef<string | null>(null);
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const turnsEmptyRef = useRef(true);
  turnsEmptyRef.current = turns.length === 0;

  // Restore. No automatic document opening here: that is for new answers.
  useEffect(() => {
    let cancelled = false;
    void currentUserId().then((userId) => {
      if (cancelled) return;
      userIdRef.current = userId;
      const saved = userId ? loadChat(userId) : null;
      // A question asked before the restore finished keeps its own chat.
      if (saved && turnsEmptyRef.current) {
        setTurns(saved.turns);
        setSessionId(saved.sessionId);
        setRestored(true);
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Signing out (or a login that ended) deletes the saved chat. The chat stays
  // on screen so the user can still copy from it, but is no longer saved.
  useEffect(() => {
    if (!isPlatformConfigured()) return;
    const { data } = getPlatformClient().auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      userIdRef.current = null;
      clearChat();
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Save on every change.
  useEffect(() => {
    if (!ready || !userIdRef.current) return;
    saveChat(userIdRef.current, { sessionId, turns });
  }, [ready, sessionId, turns]);

  // A duplicated tab gets a copy of the saved chat, including its session id.
  // Ask the other open tabs; if one already uses this id, take a new one so
  // the two conversations stay apart in the log.
  useEffect(() => {
    if (!ready || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(TAB_CHANNEL);
    let asking: string | null = restored ? sessionIdRef.current : null;

    channel.onmessage = (event: MessageEvent<TabMessage>) => {
      const msg = event.data;
      if (msg?.type === "who-has" && msg.sessionId === sessionIdRef.current) {
        channel.postMessage({ type: "mine", sessionId: msg.sessionId } satisfies TabMessage);
      } else if (msg?.type === "mine" && asking && msg.sessionId === asking) {
        asking = null;
        setSessionId(crypto.randomUUID());
      }
    };
    if (asking) {
      channel.postMessage({ type: "who-has", sessionId: asking } satisfies TabMessage);
    }
    const stopAsking = window.setTimeout(() => {
      asking = null;
    }, 2000);

    return () => {
      window.clearTimeout(stopAsking);
      channel.close();
    };
  }, [ready, restored]);

  /** Clear the chat and start a new log session. */
  const startNewChat = useCallback(() => {
    clearChat();
    setTurns([]);
    setSessionId(crypto.randomUUID());
  }, []);

  return { turns, setTurns, sessionId, startNewChat };
}
