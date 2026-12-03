import type { Stream, StreamBrief, StreamMode, StreamProtocol } from "./types";

/** The same rule as the server's `streamProtocol`: from the address alone. Null when it is not a usable stream address. */
export function streamProtocol(url: string): StreamProtocol | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  switch (parsed.protocol) {
    case "http:":
    case "https:":
      return /\.m3u8$/i.test(parsed.pathname) ? "hls" : "http";
    case "rtmp:":
    case "rtmps:":
      return "rtmp";
    case "rtsp:":
    case "rtsps:":
      return "rtsp";
    case "srt:":
      return "srt";
    case "udp:":
      return "udp";
    default:
      return null;
  }
}

/** Whether a screen can open this address by itself; everything else needs the server to convert it. */
export const openableByScreen = (protocol: StreamProtocol | null): boolean => protocol === "hls" || protocol === "http";

/** How screens will get a stream, from its mode and address (mirrors the server's `viaOf`). */
export function viaFor(mode: StreamMode, protocol: StreamProtocol | null): "direct" | "server" {
  if (mode === "server") return "server";
  if (mode === "direct") return "direct";
  return openableByScreen(protocol) ? "direct" : "server";
}

export interface StreamFormProblems {
  name: boolean;
  url: "empty" | "invalid" | "direct-not-possible" | null;
}

export function validateStreamForm(form: { name: string; url: string; mode: StreamMode }): StreamFormProblems {
  const url = form.url.trim();
  const protocol = streamProtocol(url);
  let urlProblem: StreamFormProblems["url"] = null;
  if (!url) urlProblem = "empty";
  else if (!protocol || /\s/.test(url)) urlProblem = "invalid";
  else if (form.mode === "direct" && !openableByScreen(protocol)) urlProblem = "direct-not-possible";
  return { name: form.name.trim() === "", url: urlProblem };
}

/** The address with any user name and password hidden, for lists and screenshots (the editor shows it complete). */
export function maskUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.username) parsed.username = "••••";
    if (parsed.password) parsed.password = "••••";
    return parsed.toString().replace(/%E2%80%A2/gi, "•");
  } catch {
    return url;
  }
}

/** An address whose password the server hid: it cannot be played from here. */
export const isMaskedUrl = (url: string): boolean => url.includes("••••");

/**
 * Where to play a stream in the panel: the server's converted HLS for streams delivered through it (the session goes in the
 * query because the player cannot add headers to segment requests), the source itself for direct ones. Null when it cannot
 * be previewed (the password is hidden from this person).
 */
export function previewUrl(stream: Pick<Stream, "id" | "via" | "url">, sessionToken: string): string | null {
  if (stream.via === "server") return `/live/${stream.id}/index.m3u8?token=${encodeURIComponent(sessionToken)}`;
  return isMaskedUrl(stream.url) ? null : stream.url;
}

/** The same for an item of a playlist, where only a brief of the stream is known: direct ones need the stream's own list entry. */
export function briefPreviewUrl(brief: StreamBrief, known: ReadonlyMap<string, Stream>, sessionToken: string): string | null {
  if (brief.via === "server") return `/live/${brief.id}/index.m3u8?token=${encodeURIComponent(sessionToken)}`;
  const full = known.get(brief.id);
  return full ? previewUrl(full, sessionToken) : null;
}

export const isHlsAddress = (url: string): boolean => {
  try {
    return /\.m3u8$/i.test(new URL(url, "http://placeholder.invalid").pathname);
  } catch {
    return false;
  }
};

/**
 * A browser refuses to load an http address from a page served over https ("mixed content"): the panel of a server behind
 * https cannot preview a direct http stream, and hls.js only says "manifestLoadError". True when that is the situation.
 */
export function blockedByMixedContent(pageProtocol: string, url: string): boolean {
  return pageProtocol === "https:" && /^http:\/\//i.test(url);
}

/** hls.js reports failures as a type and a detail; the ones people hit most get an explanation of the usual cause. */
export function explainHlsError(type: string, details: string): string {
  if (details === "manifestLoadError" || details === "manifestLoadTimeOut") {
    return "no se pudo leer la lista de la transmisión: el navegador no alcanza esa dirección o el origen no permite CORS (una app o VLC sí pueden abrirla). «Convertir en el servidor» lo evita";
  }
  if (details === "manifestParsingError") return "la lista de la transmisión no es HLS válida";
  return `${type}: ${details}`;
}
