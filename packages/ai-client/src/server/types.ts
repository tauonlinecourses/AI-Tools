export type Message = {
  role: "user" | "assistant" | "system";
  content: string;
};

export type ChatUsage = { inputTokens: number; outputTokens: number };
