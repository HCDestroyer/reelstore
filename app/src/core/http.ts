// All network access of the app goes through this module, so a native transport can be swapped in
// later without touching the rest of the code.

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Accepts `host:8080`, `http://host:8080/` and similar; returns `http://host:8080` or "" when unusable. */
export function normalizeServerUrl(input: string): string {
  let value = input.trim();
  if (!value) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

export const isValidServerUrl = (input: string): boolean => normalizeServerUrl(input) !== "";

export function resolveUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

/** `<video src>` cannot send headers, so a direct (uncached) URL carries the token in the query. */
export function withToken(url: string, token: string): string {
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

interface RequestOptions {
  token?: string;
  signal?: AbortSignal;
  /** Time allowed until the server starts answering; the body of a download may take longer. */
  timeoutMs?: number;
}

export async function request(url: string, { token, signal, timeoutMs = 15_000 }: RequestOptions = {}): Promise<Response> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      cache: "no-store",
    });
    if (!response.ok) throw new HttpError(response.status, `${response.status} ${response.statusText}`.trim());
    return response;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function getJson(url: string, options?: RequestOptions): Promise<unknown> {
  return (await request(url, options)).json();
}
