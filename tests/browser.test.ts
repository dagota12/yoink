import { describe, expect, test } from "bun:test";
import { closeBrowser } from "../src/utils/browser";

describe("closeBrowser", () => {
  test("returns after the time limit when close never resolves", async () => {
    const start = Date.now();
    await closeBrowser({ close: () => new Promise<void>(() => {}) }, 50);
    expect(Date.now() - start).toBeLessThan(2000);
  });

  test("ignores a close that rejects", async () => {
    await closeBrowser({ close: () => Promise.reject(new Error("gone")) }, 50);
  });
});
