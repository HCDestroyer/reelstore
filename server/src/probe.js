import { streamProtocol, viaOf } from "./model.js";

/** First bytes of a URL: enough to tell that an HLS playlist (or a video) answers. */
async function peek(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: "follow" });
  if (!response.ok) return { ok: false, error: `the source answered ${response.status}` };
  const reader = response.body?.getReader();
  let text = "";
  if (reader) {
    const { value } = await reader.read();
    text = value ? new TextDecoder().decode(value.slice(0, 2048)) : "";
    await reader.cancel().catch(() => {});
  }
  return { ok: true, contentType: response.headers.get("content-type") ?? "", text };
}

/**
 * One check of a live source, as the panel's "Probar" and the priority watcher need it: `{ ok: true }` or `{ ok: false, error }`.
 * Sources the screens open themselves (HLS, http) are fetched; the rest are read for a second with ffmpeg.
 */
export function createProbe({ live }) {
  return async function probe(stream) {
    if (viaOf(stream) === "server") return live.probe(stream);
    try {
      const seen = await peek(stream.url);
      if (!seen.ok) return seen;
      if (streamProtocol(stream.url) === "hls" && !seen.text.trimStart().startsWith("#EXTM3U")) {
        return { ok: false, error: "the address answered, but it is not an HLS playlist" };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.name === "TimeoutError" ? "the source did not answer in 8 s" : String(e?.cause?.code ?? e?.message ?? e) };
    }
  };
}
