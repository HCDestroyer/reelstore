import { describe, expect, it } from "vitest";
import { blockedByMixedContent, briefPreviewUrl, explainHlsError, isHlsAddress, isMaskedUrl, maskUrl, openableByScreen, previewUrl, streamProtocol, validateStreamForm, viaFor } from "./streams";
import type { Stream } from "./types";

describe("stream addresses", () => {
  it("recognises each kind from the address alone", () => {
    expect(streamProtocol("rtmp://host/live/key")).toBe("rtmp");
    expect(streamProtocol("RTMPS://host/live/key")).toBe("rtmp");
    expect(streamProtocol("srt://host:9000?mode=caller")).toBe("srt");
    expect(streamProtocol("rtsp://user:pass@cam/stream1")).toBe("rtsp");
    expect(streamProtocol("udp://239.0.0.1:5000")).toBe("udp");
    expect(streamProtocol("https://cdn.example/live/index.m3u8")).toBe("hls");
    expect(streamProtocol("http://host/a/STREAM.M3U8?token=x")).toBe("hls");
    expect(streamProtocol("http://cam.example/video.mp4")).toBe("http");
  });
  it("refuses what is not a stream address, including the schemes that would read local files", () => {
    for (const url of ["", "just text", "file:///etc/passwd", "ftp://host/x", "javascript:alert(1)", "data:text/plain,hi", "concat:a|b"]) {
      expect(streamProtocol(url), url).toBeNull();
    }
  });
});

describe("how screens get a stream", () => {
  it("automatic: HLS and http are opened by the screen, the rest go through the server", () => {
    expect(viaFor("auto", "hls")).toBe("direct");
    expect(viaFor("auto", "http")).toBe("direct");
    for (const p of ["rtmp", "srt", "rtsp", "udp"] as const) expect(viaFor("auto", p)).toBe("server");
  });
  it("the person can force the server (to hide the source or avoid CORS), or direct when possible", () => {
    expect(viaFor("server", "hls")).toBe("server");
    expect(viaFor("direct", "hls")).toBe("direct");
    expect(openableByScreen("rtmp")).toBe(false);
  });
});

describe("the stream form", () => {
  it("needs a name and a valid address", () => {
    expect(validateStreamForm({ name: " ", url: "", mode: "auto" })).toEqual({ name: true, url: "empty" });
    expect(validateStreamForm({ name: "x", url: "not a url", mode: "auto" })).toEqual({ name: false, url: "invalid" });
    expect(validateStreamForm({ name: "x", url: "rtmp://h/a b", mode: "auto" }).url).toBe("invalid");
    expect(validateStreamForm({ name: "x", url: "rtmp://h/a", mode: "auto" })).toEqual({ name: false, url: null });
  });
  it("direct delivery is only possible for HLS and http addresses", () => {
    expect(validateStreamForm({ name: "x", url: "rtmp://h/a", mode: "direct" }).url).toBe("direct-not-possible");
    expect(validateStreamForm({ name: "x", url: "https://h/a.m3u8", mode: "direct" }).url).toBeNull();
  });
});

describe("previewing a stream in the panel", () => {
  const base = { id: "s1", url: "rtmp://h/a", via: "server" } as Pick<Stream, "id" | "via" | "url">;
  it("a stream the server converts is watched through the server, with the session in the address", () => {
    expect(previewUrl(base, "tok en")).toBe("/live/s1/index.m3u8?token=tok%20en");
  });
  it("a direct stream is watched at its own address", () => {
    expect(previewUrl({ id: "s2", via: "direct", url: "https://cdn.example/a.m3u8" }, "t")).toBe("https://cdn.example/a.m3u8");
  });
  it("an address whose password was hidden cannot be previewed", () => {
    expect(isMaskedUrl("https://••••:••••@cdn.example/a.m3u8")).toBe(true);
    expect(previewUrl({ id: "s3", via: "direct", url: "https://••••:••••@cdn.example/a.m3u8" }, "t")).toBeNull();
  });
  it("inside a playlist, a direct stream needs its own entry to know the address", () => {
    const known = new Map<string, Stream>([["s2", { id: "s2", via: "direct", url: "https://cdn.example/a.m3u8" } as Stream]]);
    expect(briefPreviewUrl({ id: "s2", name: "x", protocol: "hls", via: "direct" }, known, "t")).toBe("https://cdn.example/a.m3u8");
    expect(briefPreviewUrl({ id: "s9", name: "x", protocol: "hls", via: "direct" }, known, "t")).toBeNull();
    expect(briefPreviewUrl({ id: "s9", name: "x", protocol: "rtmp", via: "server" }, known, "t")).toBe("/live/s9/index.m3u8?token=t");
  });
  it("hides credentials in a displayed address but leaves the rest alone", () => {
    expect(maskUrl("rtmp://user:secret@host:1935/live/key")).not.toContain("secret");
    expect(maskUrl("rtmp://user:secret@host:1935/live/key")).not.toContain("user:");
    expect(maskUrl("rtmp://user:secret@host:1935/live/key")).toContain("host:1935/live/key");
    expect(maskUrl("https://cdn.example/a/index.m3u8")).toBe("https://cdn.example/a/index.m3u8");
    expect(maskUrl("not a url")).toBe("not a url");
  });
  it("recognises HLS addresses", () => {
    expect(isHlsAddress("/live/s1/index.m3u8?token=t")).toBe(true);
    expect(isHlsAddress("http://x/video.mp4")).toBe(false);
  });
});

describe("blockedByMixedContent", () => {
  it("an http address on an https page is blocked by the browser", () => {
    expect(blockedByMixedContent("https:", "http://cam.local:8888/a/index.m3u8")).toBe(true);
    expect(blockedByMixedContent("https:", "HTTP://cam.local/a.m3u8")).toBe(true);
  });
  it("everything else is fine", () => {
    expect(blockedByMixedContent("http:", "http://cam.local/a.m3u8")).toBe(false);
    expect(blockedByMixedContent("https:", "https://cam.local/a.m3u8")).toBe(false);
    expect(blockedByMixedContent("https:", "/live/abc/index.m3u8?token=x")).toBe(false);
  });
});

describe("explainHlsError", () => {
  it("explains a playlist that cannot be loaded", () => {
    expect(explainHlsError("networkError", "manifestLoadError")).toContain("CORS");
  });
  it("keeps other errors as they are", () => {
    expect(explainHlsError("mediaError", "bufferStalledError")).toBe("mediaError: bufferStalledError");
  });
});
