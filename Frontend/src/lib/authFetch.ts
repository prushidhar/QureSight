import { getAccessToken, initAuthSession } from "./api";

/**
 * Authenticated fetch wrapper for Next.js App Router API endpoints (/api/*).
 * Forwards bearer credentials and browser cookies so server-side route guards
 * can verify roles against the FastAPI backend.
 */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || undefined);
  const token = getAccessToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(input, {
    ...init,
    headers,
    credentials: "include",
  });

  if (response.status === 401 && typeof window !== "undefined") {
    const refreshed = await initAuthSession().catch(() => null);
    if (refreshed) {
      const nextHeaders = new Headers(init.headers || undefined);
      const nextToken = getAccessToken();
      if (nextToken) {
        nextHeaders.set("Authorization", `Bearer ${nextToken}`);
      }
      return fetch(input, {
        ...init,
        headers: nextHeaders,
        credentials: "include",
      });
    }
  }

  return response;
}
