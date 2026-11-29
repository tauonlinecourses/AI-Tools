/// <reference types="node" />
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handler } from './server/handler';

type VercelHandler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

/**
 * `withPlatformAuth` from `@workspace/auth/server`. Passed in by the app so
 * this package does not compile against the auth build.
 */
export type WithAuth = (
  handler: VercelHandler,
  options: { toolId: string }
) => (req: VercelRequest, res: VercelResponse) => unknown;

function toWebRequest(req: VercelRequest): Request {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? 'https';
  const host = req.headers.host ?? 'localhost';
  const url = `${proto}://${host}${req.url ?? '/api/chat'}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }

  let body: string | undefined;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (typeof req.body === 'string') {
      body = req.body;
    } else if (Buffer.isBuffer(req.body)) {
      body = req.body.toString('utf8');
    } else if (req.body !== undefined && req.body !== null) {
      body = JSON.stringify(req.body);
      if (!headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
    }
  }

  return new Request(url, {
    method: req.method ?? 'POST',
    headers,
    body,
  });
}

async function sendWebResponse(webRes: Response, res: VercelResponse): Promise<void> {
  res.status(webRes.status);
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.end(await webRes.text());
}

/** Bridges Vercel req/res to the Web `handler` for one tool (no auth). */
export function createChatBridge(toolId: string): VercelHandler {
  return async (req, res) => {
    try {
      const webRes = await handler(toWebRequest(req), { toolId });
      await sendWebResponse(webRes, res);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'ai_chat_bridge_failed',
          toolId,
          name: err instanceof Error ? err.name : typeof err,
        })
      );
      res.status(500).json({ error: 'Server error' });
    }
  };
}

/**
 * An app's whole `api/chat.ts`:
 *   export default createChatRoute({ toolId: "video-curator", withAuth: withPlatformAuth });
 * Auth checks the user has access to `toolId`; the handler then only runs
 * tasks registered for that tool.
 */
export function createChatRoute(options: { toolId: string; withAuth: WithAuth }) {
  return options.withAuth(createChatBridge(options.toolId), { toolId: options.toolId });
}
