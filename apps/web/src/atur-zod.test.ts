import { z } from "zod";
import { describe, expect, it } from "vitest";

describe("atur-zod", () => {
  it("mematikan kompilasi JIT zod, supaya tidak ada new Function di bawah CSP", async () => {
    await import("./atur-zod.js");
    expect(z.config().jitless).toBe(true);
  });
});
