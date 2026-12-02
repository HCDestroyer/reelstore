import { resolveUrl } from "./http";
import { manifestQuery } from "./playlists";
import type { Orientation } from "./types";

/** Reconnect delay: 1 s, 2 s, 4 s ... capped at 30 s, with up to 25 % random spread so players do not reconnect in step. */
export function reconnectDelay(attempt: number, random: number = Math.random()): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
  return Math.round(base * (1 + random * 0.25));
}

export function socketUrl(serverUrl: string, token: string, orientation: Orientation, carouselIds: readonly string[] = [], acceptPriority = false): string {
  const url = resolveUrl(serverUrl, "/ws").replace(/^http/, "ws");
  const query = manifestQuery(orientation, carouselIds, acceptPriority);
  if (token) query.set("token", token);
  return `${url}?${query}`;
}

interface UpdatesOptions {
  serverUrl: string;
  token: string;
  orientation: Orientation;
  carouselIds?: readonly string[];
  acceptPriority?: boolean;
  /** The server says the content changed (or tells the version right after connecting). */
  onUpdate: (version: string) => void;
  onConnection: (connected: boolean) => void;
}

/**
 * Keeps a WebSocket to the server open, reconnecting forever. The socket is only a hint ("something changed"):
 * the player still polls on a timer, so a dead socket delays an update but never loses one.
 * Returns the function that closes it.
 */
export function connectUpdates(options: UpdatesOptions): () => void {
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let closed = false;

  const open = () => {
    if (closed) return;
    try {
      socket = new WebSocket(socketUrl(options.serverUrl, options.token, options.orientation, options.carouselIds, options.acceptPriority));
    } catch {
      schedule();
      return;
    }
    socket.onopen = () => {
      attempt = 0;
      options.onConnection(true);
    };
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(String(event.data)) as { type?: string; version?: string };
        if ((message.type === "update" || message.type === "hello") && typeof message.version === "string") {
          options.onUpdate(message.version);
        }
      } catch {
        // Not ours; ignore.
      }
    };
    socket.onclose = () => {
      options.onConnection(false);
      socket = null;
      schedule();
    };
    socket.onerror = () => socket?.close();
  };

  const schedule = () => {
    if (closed) return;
    timer = setTimeout(open, reconnectDelay(attempt++));
  };

  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}
