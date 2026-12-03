import { executeChat, type ChatContext, type ChatRequest, type ChatResult } from "./handler";

export class AIRequestError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AIRequestError";
    this.status = status;
  }
}

/**
 * In-process chat call for server code (tau-data BFF, virtual-support ask).
 * Same validation and limits as `/api/chat`; auth must already have run.
 */
export async function runChat(req: ChatRequest, ctx: ChatContext): Promise<ChatResult> {
  const outcome = await executeChat(req, ctx);
  if (!outcome.ok) {
    throw new AIRequestError(`AI request failed (${outcome.status}): ${outcome.error}`, outcome.status);
  }
  return outcome.result;
}
