import { describe, expect, test } from "bun:test";
import {
  MAX_RUNTIME_SCRIPTS,
  extractWorkerUrls,
  isScriptResponse,
  selectRuntimeScriptUrls,
} from "../src/capture/runtime-scripts";

describe("isScriptResponse", () => {
  test("recognises scripts by resource type or extension", () => {
    expect(isScriptResponse("https://a.com/x", "script")).toBe(true);
    expect(isScriptResponse("https://a.com/App3D-d68cb154.js", "fetch")).toBe(true);
    expect(isScriptResponse("https://a.com/m.mjs?v=2", "other")).toBe(true);
    expect(isScriptResponse("https://a.com/app.json", "fetch")).toBe(false);
    expect(isScriptResponse("https://a.com/img.png", "image")).toBe(false);
  });
});

describe("selectRuntimeScriptUrls", () => {
  test("skips scripts already saved from the DOM and de-duplicates", () => {
    const loaded = ["https://a.com/index.js", "https://a.com/App3D.js", "https://a.com/App3D.js"];
    expect(selectRuntimeScriptUrls(loaded, ["https://a.com/index.js", null])).toEqual([
      "https://a.com/App3D.js",
    ]);
  });

  test("ignores non-http URLs", () => {
    expect(selectRuntimeScriptUrls(["data:text/javascript,1", "blob:x"], [])).toEqual([]);
  });

  test("caps the count", () => {
    const loaded = Array.from({ length: 200 }, (_, i) => `https://a.com/c${i}.js`);
    expect(selectRuntimeScriptUrls(loaded, []).length).toBe(MAX_RUNTIME_SCRIPTS);
  });
});

describe("extractWorkerUrls", () => {
  test("finds workers named in code, including new URL() form", () => {
    const js =
      'new Worker("/assets/audioworker-1.js"); new SharedWorker(new URL(`w/b.mjs`, import.meta.url)); new Worker(url)';
    expect(extractWorkerUrls(js, "https://a.com/")).toEqual([
      "https://a.com/assets/audioworker-1.js",
      "https://a.com/w/b.mjs",
    ]);
  });
});
