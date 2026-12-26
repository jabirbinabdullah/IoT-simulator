import { describe, expect, it } from "vitest";
import { platformDari } from "./platform.js";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

describe("platformDari", () => {
  it("mengenali Android", () => expect(platformDari(ANDROID)).toBe("android"));
  it("mengenali iPhone", () => expect(platformDari(IPHONE)).toBe("ios"));
  it("mengenali iPad yang mengaku Macintosh lewat layar sentuhnya", () => {
    expect(platformDari(MAC, 5)).toBe("ios");
  });
  it("menganggap Mac tanpa layar sentuh sebagai lainnya", () => {
    expect(platformDari(MAC, 0)).toBe("lainnya");
  });
  it("menganggap Windows sebagai lainnya", () => expect(platformDari(WINDOWS, 10)).toBe("lainnya"));
});
