import { describe, expect, it } from "vitest";
import { autostartStatus, type KioskState } from "./kiosk";

const state = (over: Partial<KioskState>): KioskState => ({ autostart: false, overlayRequired: true, overlayGranted: false, sdk: 34, ...over });

describe("autostart status", () => {
  it("is off while the switch is off, whatever the permission says", () => {
    expect(autostartStatus(state({ autostart: false, overlayGranted: true }))).toBe("off");
  });
  it("on Android 10+ it needs the overlay permission to really work", () => {
    expect(autostartStatus(state({ autostart: true, overlayGranted: false }))).toBe("needs-permission");
    expect(autostartStatus(state({ autostart: true, overlayGranted: true }))).toBe("ready");
  });
  it("before Android 10 no permission is needed", () => {
    expect(autostartStatus(state({ autostart: true, overlayRequired: false, overlayGranted: false, sdk: 28 }))).toBe("ready");
  });
});
