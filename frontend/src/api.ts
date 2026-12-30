import {
  groqCooldown,
  GroqCooldown,
  retrySeconds,
  usesGroq,
} from "./rate-limit.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfter?: number;

  constructor(message: string, status: number, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function createApi(
  fetcher: typeof fetch = (...args) => fetch(...args),
  cooldown: GroqCooldown = groqCooldown,
  authTimeoutMs = 90_000,
) {
  return async function api<T>(route: string, body?: unknown): Promise<T> {
    const ai = usesGroq(route, body);
    const remaining = cooldown.remaining();
    if (ai && remaining)
      throw new ApiError(
        `Groq is paused for ${remaining} seconds. You can use a quick draft.`,
        429,
        remaining,
      );
    const signal = ["me", "login", "register", "logout"].includes(route)
      ? AbortSignal.timeout(authTimeoutMs)
      : undefined;
    const timeoutMessage =
      route === "register"
        ? "Creating your account took too long. Try signing in before submitting again."
        : "The connection took too long. The server may be starting. Please try again.";
    const response = await fetcher(
      "/api/" + route,
      body === undefined
        ? { signal }
        : {
            signal,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
    ).catch(() => {
      if (signal?.aborted) throw Error(timeoutMessage);
      throw Error(
        "MarketMitra is unreachable. Check your connection and try again.",
      );
    });
    const data = await response.json().catch(() => {
      if (signal?.aborted) throw Error(timeoutMessage);
      if (response.status === 429) {
        const retry = retrySeconds(
          undefined,
          response.headers.get("Retry-After"),
        );
        if (ai) cooldown.block(retry);
        throw new ApiError(
          "The service is busy. Wait before retrying or use a quick draft.",
          429,
          retry,
        );
      }
      throw Error(
        "The server returned an unreadable response. Please try again.",
      );
    });
    const retry =
      response.status === 429
        ? retrySeconds(data?.retryAfter, response.headers.get("Retry-After"))
        : undefined;
    if (ai && retry) cooldown.block(retry);
    if (!response.ok)
      throw new ApiError(
        data?.error || "The request failed. Please retry.",
        response.status,
        retry,
      );
    return data;
  };
}

export const api = createApi();
