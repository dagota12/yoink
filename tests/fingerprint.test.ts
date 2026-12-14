import { describe, expect, test } from "bun:test";
import { extractDynamicAssetPatterns, extractUrlsFromJs } from "../src/capture/assets";
import { fingerprintLibraries } from "../src/capture/fingerprint";

describe("library fingerprinting", () => {
  test("reads the three.js revision from a bundle and warns about old colour management", () => {
    const libs = fingerprintLibraries({}, ['window.__THREE__ = "145"; new ScrollTrigger()']);
    const three = libs.find((l) => l.name === "three")!;
    expect(three.version).toBe("145");
    expect(three.note).toContain("three@0.145");
    expect(three.note).toContain("r152");
    expect(libs.map((l) => l.name)).toContain("ScrollTrigger");
  });

  test("prefers the runtime version and does not duplicate", () => {
    const libs = fingerprintLibraries({ three: "160" }, ['window.__THREE__ = "145"']);
    expect(libs).toHaveLength(1);
    expect(libs[0]).toMatchObject({ version: "160", source: "runtime" });
  });
});

describe("asset paths in JS", () => {
  test("ignores bare extensions left over from concatenation", () => {
    const js = 'load("./scene/" + t + ".glb"); const e = "dir/.png"; load("./a/b.png")';
    expect(extractUrlsFromJs(js, "https://x.test/")).toEqual(["https://x.test/a/b.png"]);
  });

  test("reports runtime-built paths", () => {
    const js = 'load("./tex/baku_" + r + ".jpg"); load(`./fonts/${name}.png`); const u = "/api/" + id + "/go"';
    expect(extractDynamicAssetPatterns(js)).toEqual(["./fonts/*.png", "./tex/baku_*.jpg"]);
  });
});
