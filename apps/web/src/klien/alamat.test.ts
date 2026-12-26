import { describe, expect, it } from "vitest";
import { alamatMqtt } from "./alamat.js";

describe("alamatMqtt", () => {
  it.each([
    ["http://localhost:3000/hp#k=ABC234", "ws://localhost:3000/mqtt"],
    ["https://x.trycloudflare.com/hp?a=1", "wss://x.trycloudflare.com/mqtt"],
  ])("%s → %s", (halaman, alamat) => {
    expect(alamatMqtt(halaman, "/mqtt")).toBe(alamat);
  });
});
