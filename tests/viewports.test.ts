import { describe, expect, test } from "bun:test";
import { parseViewports } from "../src/utils/viewports";

describe("parseViewports", () => {
  test("parses default presets", () => {
    const vps = parseViewports("desktop,tablet,mobile");
    expect(vps).toEqual([
      { name: "desktop", width: 1440, height: 900 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "mobile", width: 390, height: 844 },
    ]);
  });

  test("parses custom WIDTHxHEIGHT and deduplicates", () => {
    const vps = parseViewports("desktop,1280x720,desktop");
    expect(vps).toEqual([
      { name: "desktop", width: 1440, height: 900 },
      { name: "1280x720", width: 1280, height: 720 },
    ]);
  });

  test("throws on invalid viewport token", () => {
    expect(() => parseViewports("ultrawide")).toThrow();
  });
});
