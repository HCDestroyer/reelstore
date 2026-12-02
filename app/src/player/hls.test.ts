import { describe, expect, it } from "vitest";
import { isHlsAddress, recoveryAction } from "./hls";

describe("HLS addresses", () => {
  it("recognises a playlist, ignoring the query and the case", () => {
    expect(isHlsAddress("https://cdn.example/live/index.m3u8")).toBe(true);
    expect(isHlsAddress("http://host:8080/a/b/STREAM.M3U8?token=abc")).toBe(true);
    expect(isHlsAddress("/live/s1/index.m3u8?token=t")).toBe(true);
  });
  it("anything else is a plain video address", () => {
    expect(isHlsAddress("http://cam.example/video.mp4")).toBe(false);
    expect(isHlsAddress("http://cam.example/m3u8")).toBe(false);
    expect(isHlsAddress("not a url")).toBe(false);
  });
});

describe("what to do when the HLS player reports a fatal error", () => {
  it("retries a lost network and recovers a decoding problem, a few times", () => {
    expect(recoveryAction("network", 0)).toBe("retry");
    expect(recoveryAction("network", 2)).toBe("retry");
    expect(recoveryAction("media", 1)).toBe("recover");
  });
  it("gives up after the limit so the loop moves on", () => {
    expect(recoveryAction("network", 3)).toBe("fail");
    expect(recoveryAction("media", 3)).toBe("fail");
    expect(recoveryAction("network", 1, 1)).toBe("fail");
  });
  it("gives up at once on anything else", () => {
    expect(recoveryAction("other", 0)).toBe("fail");
  });
});
